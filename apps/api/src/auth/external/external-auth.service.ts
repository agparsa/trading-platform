import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IdentityProvider, Prisma, type User } from '@prisma/client';
import {
  DomainError,
  TradingErrorCode,
  type ExternalNeed,
  type ExternalProvider,
  type SignInMethodsResponse,
} from '@tp/shared-types';
import { requireTenantId } from '@tp/tenancy';
import { AuditService } from '../../common/audit/audit.service';
import type { Env } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthService, type AuthContext, type LoginResult } from '../auth.service';
import { EmailPort } from '../email/email.port';
import { PasswordService } from '../password.service';
import { SessionsService } from '../sessions.service';
import {
  answers,
  digestOf,
  ExternalFlowStore,
  newSecret,
  type PendingFlow,
  type Ticket,
} from './external-flow.store';
import { ExternalProviders } from './external-providers.service';
import { addressOf, IdentityRefused, type ExternalClaims } from './identity-provider';

/** The page of ours that collects what a provider's answer became. */
export const RETURN_PATH = '/login/external';
/** The same, in the app. Its scheme is `expo.scheme` in `apps/mobile/app.json`. */
export const APP_RETURN_URL = 'tradingplatform://auth/external';

const PROVIDER_ROW: Readonly<Record<ExternalProvider, IdentityProvider>> = {
  google: IdentityProvider.GOOGLE,
  apple: IdentityProvider.APPLE,
  facebook: IdentityProvider.FACEBOOK,
};
const PROVIDER_NAME: Readonly<Record<ExternalProvider, string>> = {
  google: 'Google',
  apple: 'Apple',
  facebook: 'Facebook',
};
const providerOf = (row: IdentityProvider): ExternalProvider =>
  row.toLowerCase() as ExternalProvider;

export interface StartRequest {
  readonly provider: ExternalProvider;
  readonly client: 'web' | 'app';
  /** SHA-256 (base64url) of a secret the client keeps to itself. */
  readonly challenge: string;
  /** The page that asked, when it is one of ours. */
  readonly origin: string | null;
}

/** What a provider sent the person back with. */
export interface CallbackRequest {
  readonly state: string | null;
  readonly code: string | null;
  readonly error: string | null;
  /** Apple's one-time, unsigned `user` field. */
  readonly user: string | null;
}

export interface CompleteRequest {
  readonly ticket: string;
  readonly verifier: string;
  readonly email?: string | undefined;
  readonly inviteCode?: string | undefined;
}

export type ExternalResult =
  LoginResult | { kind: 'needs'; needs: ExternalNeed; provider: ExternalProvider };

/**
 * Signing in with an account somebody already has elsewhere.
 *
 * ```
 *  client                     here                         provider
 *    │  start (challenge) ────►│ remember the flow            │
 *    │◄──────────────── url ───│                              │
 *    │ ─────────────── the person goes there ────────────────►│
 *    │                         │◄──── callback: code, state ──│
 *    │                         │ ──── exchange, verify ──────►│
 *    │◄── our page, #ticket ───│                              │
 *    │  complete (ticket,      │                              │
 *    │            verifier) ──►│ who is this, here?           │
 *    │◄── session, as sign-in ─│                              │
 * ```
 *
 * The provider's answer never signs anybody in by itself. It becomes a ticket,
 * good once and for minutes, that only the browser or phone that began the
 * sign-in can use, because only it holds the secret the challenge was made
 * from. That one rule answers two attacks: a link that would sign a victim in
 * to the attacker's account, and another app on the phone catching the return
 * address.
 *
 * ## Who the person is
 *
 * They are found by the provider's identifier for them, never by address. An
 * address joins a stranger to an existing account in exactly one case, spelled
 * out in `joinable`; everywhere else the person signs in as they always have
 * and connects the provider from their profile, where they have proved both
 * ends.
 */
@Injectable()
export class ExternalAuthService {
  private readonly logger = new Logger(ExternalAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly providers: ExternalProviders,
    private readonly flows: ExternalFlowStore,
    private readonly sessions: SessionsService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly email: EmailPort,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  available(): readonly ExternalProvider[] {
    return this.providers.available();
  }

  /** Begins a sign-in, and says where to send the person. */
  async start(request: StartRequest): Promise<{ url: string }> {
    return this.begin(request, null);
  }

  /**
   * Begins connecting a provider to the account of somebody signed in.
   *
   * A connected provider is a way in that outlives a password change, which is
   * exactly what somebody holding a stolen session would like to leave behind.
   * So it takes the password, or a sign-in made a moment ago.
   */
  async startConnecting(
    user: { readonly id: string; readonly sessionId: string },
    request: StartRequest,
    password: string | undefined,
  ): Promise<{ url: string }> {
    await this.assertReallyThem(user, password);
    return this.begin(request, user.id);
  }

  private async begin(
    request: StartRequest,
    connectUserId: string | null,
  ): Promise<{ url: string }> {
    const provider = this.providers.require(request.provider);
    const nonce = newSecret();
    const codeVerifier = newSecret();
    const state = await this.flows.begin({
      tenantId: requireTenantId(),
      provider: request.provider,
      returnTo: this.returnTo(request),
      challenge: request.challenge,
      nonce,
      codeVerifier,
      connectUserId,
    });
    return {
      url: provider.authorizeUrl({
        redirectUri: this.providers.redirectUri(request.provider),
        state,
        nonce,
        codeChallenge: digestOf(codeVerifier),
      }),
    };
  }

  /**
   * Where the person is returned to. The app has one address; a page's is its
   * own origin, which the controller has already checked is one we serve.
   */
  private returnTo(request: StartRequest): string {
    return request.client === 'app'
      ? APP_RETURN_URL
      : `${request.origin ?? this.webAddress()}${RETURN_PATH}`;
  }

  private webAddress(): string {
    return this.config.get('APP_PUBLIC_URL', { infer: true }).replace(/\/+$/, '');
  }

  /**
   * The provider sent somebody back. Answers with the address to return them
   * to, always: this is a page a person is looking at, and there is nothing
   * they could do with an error body.
   *
   * A ticket goes in the fragment for the web, where neither a server log nor a
   * `Referer` ever sees it, and in the query for the app, whose router reads
   * nothing else.
   */
  async callback(provider: ExternalProvider, request: CallbackRequest): Promise<string> {
    const flow = request.state === null ? null : await this.flows.takeFlow(request.state);
    if (flow === null || flow.provider !== provider) {
      // Too late, used already, or never ours: there is no record of who asked.
      return returning(`${this.webAddress()}${RETURN_PATH}`, { error: 'expired' });
    }
    if (request.code === null) {
      const cancelled = /^(access_denied|user_cancelled_\w+)$/.test(request.error ?? '');
      if (!cancelled) {
        this.logger.warn(
          { provider, error: (request.error ?? 'no code').slice(0, 100) },
          'An identity provider refused a sign-in',
        );
      }
      return returning(flow.returnTo, { error: cancelled ? 'cancelled' : 'failed' });
    }

    let claims: ExternalClaims;
    try {
      claims = await this.providers.require(provider).identify({
        code: request.code,
        redirectUri: this.providers.redirectUri(provider),
        nonce: flow.nonce,
        codeVerifier: flow.codeVerifier,
        user: request.user,
      });
    } catch (error) {
      this.logger.warn(
        {
          provider,
          // A refusal's reason, or that the provider could not be reached.
          // Never the error itself, which may quote the request.
          reason:
            error instanceof IdentityRefused
              ? error.reason
              : `unreachable (${error instanceof Error ? error.name : 'unknown'})`,
        },
        'A sign-in through an identity provider could not be verified',
      );
      return returning(flow.returnTo, { error: 'failed' });
    }
    const ticket = await this.flows.issueTicket(ticketFor(flow, claims));
    return returning(flow.returnTo, { ticket });
  }

  /** The client that began a sign-in collects it. */
  async complete(request: CompleteRequest, context: AuthContext): Promise<ExternalResult> {
    const held = await this.collect(request, null);
    const { claims } = held;

    const known = await this.personFor(claims);
    if (known !== null) return this.admitKnown(known, claims, context);

    // The address is theirs — the provider checked — so whether somebody here
    // has it is theirs to know, whatever this platform's registration mode.
    const vouched = claims.email !== null && claims.emailVerified;
    if (vouched) {
      const holder = await this.holderOf(claims.email);
      if (holder !== null) return this.meetHolder(holder, claims, context);
    }

    // From here on this is a stranger opening an account, and the platform's
    // own rules for that come first, as they do on the registration form.
    if (this.auth.registrationNeeds(request.inviteCode) === 'inviteCode') {
      return this.ask(request.ticket, held, 'inviteCode');
    }
    const email = claims.email ?? addressOf(request.email);
    if (email === null) return this.ask(request.ticket, held, 'email');
    if (!vouched && (await this.holderOf(email)) !== null) throw accountExists(claims.provider);

    try {
      const user = await this.auth.openPerson(
        {
          email,
          passwordHash: null,
          displayName: claims.name ?? email.split('@')[0]!.slice(0, 120),
          // An address typed here, or one the provider does not vouch for, is
          // confirmed by a link like any other.
          emailVerified: vouched,
          inviteCode: request.inviteCode,
          identity: {
            provider: PROVIDER_ROW[claims.provider],
            subject: claims.subject,
            email: claims.email,
          },
        },
        context,
      );
      return await this.auth.admit(user, claims.provider, context);
    } catch (error) {
      if (isTaken(error)) {
        // Two of the same at once: the other one has just created them.
        const theirs = await this.personFor(claims);
        if (theirs !== null) return this.admitKnown(theirs, claims, context);
        if ((await this.holderOf(email)) !== null) throw accountExists(claims.provider);
      }
      // A mistyped invitation is retyped, not a reason to start over.
      if (error instanceof DomainError && error.code === TradingErrorCode.VALIDATION_FAILED) {
        await this.flows.returnTicket(request.ticket, held);
      }
      throw error;
    }
  }

  /** The client that began connecting a provider finishes it, still signed in as the same person. */
  async connect(
    userId: string,
    request: Pick<CompleteRequest, 'ticket' | 'verifier'>,
    context: AuthContext,
  ): Promise<SignInMethodsResponse> {
    const { claims } = await this.collect(request, userId);
    const holder = await this.personFor(claims);
    if (holder !== null && holder.id !== userId) {
      throw new DomainError(
        TradingErrorCode.EXTERNAL_IDENTITY_TAKEN,
        `That ${PROVIDER_NAME[claims.provider]} account already opens another account here`,
        { provider: claims.provider },
      );
    }
    if (holder === null) {
      const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      await this.join(user, claims, context);
    }
    return this.methods(userId);
  }

  /** Every way into this person's account. */
  async methods(userId: string): Promise<SignInMethodsResponse> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        passwordSet: true,
        externalIdentities: { orderBy: { createdAt: 'asc' } },
      },
    });
    return {
      passwordSet: user.passwordSet,
      connected: user.externalIdentities.map((row) => ({
        provider: providerOf(row.provider),
        email: row.email,
        connectedAt: row.createdAt.toISOString(),
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      })),
      available: this.providers.available(),
    };
  }

  /**
   * Disconnects a provider, unless that would leave no way in.
   *
   * One statement decides and deletes: two tabs each removing "the other one"
   * cannot both find that something is left.
   */
  async disconnect(
    userId: string,
    provider: ExternalProvider,
    context: AuthContext,
  ): Promise<SignInMethodsResponse> {
    const row = PROVIDER_ROW[provider];
    const removed = await this.prisma.$transaction(async (tx) => {
      // The person's row is the lock both would have to hold.
      const [person] = await tx.$queryRaw<Array<{ password_set: boolean }>>`
        SELECT password_set FROM users
         WHERE id = ${userId}::uuid AND tenant_id = ${requireTenantId()}::uuid
           FOR UPDATE`;
      const connected = await tx.externalIdentity.findMany({ where: { userId } });
      const target = connected.find((one) => one.provider === row);
      if (person === undefined || target === undefined) return null;
      if (!person.password_set && connected.length === 1) {
        throw new DomainError(
          TradingErrorCode.LAST_SIGN_IN_METHOD,
          `${PROVIDER_NAME[provider]} is the only way into your account. Choose a password first.`,
          { provider },
        );
      }
      await tx.externalIdentity.delete({ where: { id: target.id } });
      return target;
    });
    if (removed === null) {
      throw new DomainError(
        TradingErrorCode.RESOURCE_NOT_FOUND,
        `No ${PROVIDER_NAME[provider]} account is connected`,
        { provider },
      );
    }
    await this.tell(userId, provider, 'removed', context);
    return this.methods(userId);
  }

  // --- deciding who somebody is ------------------------------------------------

  private async personFor(claims: ExternalClaims): Promise<User | null> {
    const identity = await this.prisma.externalIdentity.findUnique({
      where: {
        tenantId_provider_subject: {
          tenantId: requireTenantId(),
          provider: PROVIDER_ROW[claims.provider],
          subject: claims.subject,
        },
      },
      include: { user: true },
    });
    return identity?.user ?? null;
  }

  private holderOf(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({
      where: { tenantId_email: { tenantId: requireTenantId(), email } },
    });
  }

  private async admitKnown(
    user: User,
    claims: ExternalClaims,
    context: AuthContext,
  ): Promise<LoginResult> {
    const result = await this.auth.admit(user, claims.provider, context);
    await this.prisma.externalIdentity.updateMany({
      where: { userId: user.id, provider: PROVIDER_ROW[claims.provider] },
      data: {
        lastUsedAt: new Date(),
        // Theirs may have changed it over there; what is shown should follow.
        ...(claims.email === null ? {} : { email: claims.email }),
      },
    });
    return result;
  }

  /**
   * Somebody here already has the address the provider gave.
   *
   * Usually the same person, who registered with a password last month. But
   * "usually" is not enough to hand over an account with money in it, so they
   * are joined only when both ends are certain, and otherwise asked to sign in
   * the way they always have.
   */
  private async meetHolder(
    holder: User,
    claims: ExternalClaims,
    context: AuthContext,
  ): Promise<LoginResult> {
    if (!(await this.joinable(holder, claims))) throw accountExists(claims.provider);
    await this.join(holder, claims, context);
    return this.auth.admit(holder, claims.provider, context);
  }

  /**
   * The one case in which an address joins somebody to an existing account.
   *
   *  - The provider *runs* the mailbox, so the person in front of us owns the
   *    address today. That is Google, for Gmail and for the organisations it
   *    hosts. Facebook does not check addresses, and Apple checks them without
   *    running them.
   *  - The account's own address was confirmed here. If it never was, whoever
   *    opened the account may have typed somebody else's: joining them would
   *    either give a stranger their account, or leave a stranger's password on
   *    the owner's.
   *  - It is a trader's. Somebody with a role connects a provider on purpose.
   *  - It has no other account of that provider already.
   */
  private async joinable(holder: User, claims: ExternalClaims): Promise<boolean> {
    if (!claims.emailVerified || !claims.emailAuthoritative) return false;
    if (claims.email !== holder.email) return false;
    if (!holder.emailVerified || !holder.isActive || holder.role !== 'USER') return false;
    const already = await this.prisma.externalIdentity.count({
      where: { userId: holder.id, provider: PROVIDER_ROW[claims.provider] },
    });
    return already === 0;
  }

  private async join(user: User, claims: ExternalClaims, context: AuthContext): Promise<void> {
    try {
      await this.prisma.externalIdentity.create({
        data: {
          tenantId: requireTenantId(),
          userId: user.id,
          provider: PROVIDER_ROW[claims.provider],
          subject: claims.subject,
          email: claims.email,
          lastUsedAt: new Date(),
        },
      });
    } catch (error) {
      if (!isTaken(error)) throw error;
      throw new DomainError(
        TradingErrorCode.EXTERNAL_IDENTITY_TAKEN,
        `A ${PROVIDER_NAME[claims.provider]} account is already connected. Disconnect it first.`,
        { provider: claims.provider },
      );
    }
    await this.tell(user.id, claims.provider, 'added', context);
  }

  // --- the small things ----------------------------------------------------------

  /**
   * Takes a ticket for the client that began it: the same firm, the secret the
   * challenge was made from, and — for a connection — the same person. A ticket
   * presented wrongly is spent.
   */
  private async collect(
    request: Pick<CompleteRequest, 'ticket' | 'verifier'>,
    connectUserId: string | null,
  ): Promise<Ticket> {
    const held = await this.flows.takeTicket(request.ticket);
    if (
      held === null ||
      held.tenantId !== requireTenantId() ||
      held.connectUserId !== connectUserId ||
      !answers(held.challenge, request.verifier)
    ) {
      throw new DomainError(
        TradingErrorCode.EXTERNAL_SIGN_IN_FAILED,
        'This sign-in has expired or was already used. Please try again.',
      );
    }
    return held;
  }

  /** The same ticket, kept for the rest of its time while the person types. */
  private async ask(name: string, held: Ticket, needs: ExternalNeed): Promise<ExternalResult> {
    await this.flows.returnTicket(name, held);
    return { kind: 'needs', needs, provider: held.claims.provider };
  }

  private async assertReallyThem(
    user: { readonly id: string; readonly sessionId: string },
    password: string | undefined,
  ): Promise<void> {
    if (password !== undefined) {
      const row = await this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { passwordHash: true },
      });
      if (await this.passwords.verify(row.passwordHash, password)) return;
      throw new DomainError(TradingErrorCode.VALIDATION_FAILED, 'That password is not correct');
    }
    await this.sessions.assertRecent(user.id, user.sessionId);
  }

  /**
   * The person hears of it twice: in their security feed, which the audit row
   * feeds, and by email, which reaches them when the session that did it was
   * not theirs. A mail server that is down does not undo the change.
   */
  private async tell(
    userId: string,
    provider: ExternalProvider,
    what: 'added' | 'removed',
    context: AuthContext,
  ): Promise<void> {
    await this.audit.record({
      actorId: userId,
      actorType: 'USER',
      action: what === 'added' ? 'SIGN_IN_METHOD_ADDED' : 'SIGN_IN_METHOD_REMOVED',
      resourceType: 'User',
      resourceId: userId,
      after: { provider },
      requestId: context.requestId ?? null,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });
    const name = PROVIDER_NAME[provider];
    try {
      const { email } = await this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { email: true },
      });
      await this.email.send({
        to: email,
        subject:
          what === 'added'
            ? `${name} can now open your trading account`
            : `${name} no longer opens your trading account`,
        text: [
          what === 'added'
            ? `Your account can now be opened by signing in with ${name}.`
            : `Signing in with ${name} no longer opens your account.`,
          '',
          'If this was you, nothing needs doing.',
          '',
          'If it was not, change your password now, then look at the sign-in',
          'methods and the sessions on your profile and remove what is not yours.',
        ].join('\n'),
      });
    } catch (error) {
      this.logger.error(
        { userId, error: error instanceof Error ? error.message : 'unknown' },
        'Could not tell somebody that a sign-in method changed',
      );
    }
  }
}

const ticketFor = (flow: PendingFlow, claims: ExternalClaims): Omit<Ticket, 'expiresAt'> => ({
  tenantId: flow.tenantId,
  challenge: flow.challenge,
  connectUserId: flow.connectUserId,
  claims,
});

/** `address` with the outcome on it: in the fragment of a page, in the query of the app's address. */
function returning(address: string, outcome: Readonly<Record<string, string>>): string {
  const mark = address === APP_RETURN_URL ? '?' : '#';
  return `${address}${mark}${new URLSearchParams(outcome).toString()}`;
}

const isTaken = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/**
 * Says that an account exists, which the registration form is careful never to
 * say. Here the person has just proved who they are to the provider, and one
 * answer costs one whole trip there: the ticket is spent. A list of addresses
 * cannot be checked with this at any useful speed, and somebody told only "that
 * did not work" would open a second account.
 */
function accountExists(provider: ExternalProvider): DomainError {
  return new DomainError(
    TradingErrorCode.EXTERNAL_ACCOUNT_EXISTS,
    `You already have an account with this email address. Sign in with your password, then connect ${PROVIDER_NAME[provider]} from your profile.`,
    { provider },
  );
}
