import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DomainError,
  TradingErrorCode,
  type ExternalProvider,
  type UserRole,
} from '@tp/shared-types';
import { IdentityProvider, type User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../accounts/accounts.service';
import { AuditService } from '../common/audit/audit.service';
import { PasswordService } from './password.service';
import { TokenService, type IssueContext } from './token.service';
import { TotpService } from './totp.service';
import { SessionsService } from './sessions.service';
import { EmailPort } from './email/email.port';
import { InvitesService } from './invites.service';
import type { Env } from '../config/env.schema';
import type { TokenPair } from './token.types';
import { requireTenantId } from '@tp/tenancy';

export interface RegisterInput {
  email: string;
  password: string;
  displayName: string;
  /** Required when REGISTRATION_MODE=invite; ignored otherwise. */
  inviteCode?: string | undefined;
}

export interface AuthContext extends IssueContext {
  requestId?: string;
}

/** How somebody was recognised, for the audit trail: their password, or who vouched for them. */
export type SignInMethod = 'password' | ExternalProvider;

/** Somebody who is about to have an account here. */
export interface NewPerson {
  readonly email: string;
  /** Of the password they chose; `null` for somebody who came through a provider and chose none. */
  readonly passwordHash: string | null;
  readonly displayName: string;
  /** Whether the address is already known to be theirs; if not, they are sent a link. */
  readonly emailVerified: boolean;
  readonly inviteCode?: string | undefined;
  /** The provider account that will open it. */
  readonly identity?: {
    readonly provider: IdentityProvider;
    readonly subject: string;
    /** As the provider gave it, which need not be the address above, or be there at all. */
    readonly email: string | null;
  };
}

/**
 * What a correct password buys.
 *
 * A discriminated union rather than a `TokenPair | null`, because the caller has
 * to render two different screens and a nullable pair does not say which. The
 * challenge case is not a failure — the password *was* right — and typing it as
 * one leads to clients that show "sign-in failed" to every user with 2FA on.
 */
export type LoginResult =
  | { kind: 'authenticated'; pair: TokenPair }
  | { kind: 'twoFactorRequired'; challengeToken: string; expiresIn: number };

/**
 * A hash of a password that does not exist, used to keep the login timing of an
 * unknown email indistinguishable from a wrong password. Computed once at
 * startup rather than per request.
 */
const DUMMY_PASSWORD = randomBytes(32).toString('base64');

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private dummyHash: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly totp: TotpService,
    private readonly sessions: SessionsService,
    private readonly accounts: AccountsService,
    private readonly audit: AuditService,
    private readonly email: EmailPort,
    private readonly invites: InvitesService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {
    this.dummyHash = this.passwords.hash(DUMMY_PASSWORD);
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /**
   * Registration.
   *
   * The user, their first demo account and its opening ledger entry are created
   * in one transaction. A user with no account, or an account with no opening
   * entry, is a state the rest of the system would have to defend against
   * forever; it is cheaper to make it impossible.
   */
  /**
   * Open an account.
   *
   * The mode check comes first, before any work and before the
   * already-registered branch, so a closed platform does not spend an Argon2
   * hash on every attempt — and, more importantly, so it does not answer
   * differently depending on whether the address exists. A refusal that leaks
   * "that email is taken" is the enumeration hole this method spends the rest
   * of its body avoiding.
   */
  async register(input: RegisterInput, context: AuthContext = {}): Promise<{ userId: string }> {
    if (this.registrationNeeds(input.inviteCode) === 'inviteCode') {
      throw new DomainError(
        TradingErrorCode.VALIDATION_FAILED,
        'Registration is by invitation. Enter the code you were given.',
      );
    }
    // Before the lookup, whatever it finds: a hash takes tens of milliseconds,
    // and answering sooner for an address that exists would say that it does.
    const passwordHash = await this.passwords.hash(input.password);

    const existing = await this.prisma.user.findUnique({
      where: { tenantId_email: { tenantId: requireTenantId(), email: input.email } },
    });
    if (existing !== null) {
      // Deliberately the same shape of response as a successful registration
      // would produce for the caller: see the controller. Enumerating registered
      // email addresses is a real attack, and this endpoint is unauthenticated.
      this.logger.warn({ email: input.email }, 'Registration attempted for an existing email');
      await this.sendPasswordResetHint(input.email);
      return { userId: existing.id };
    }

    const user = await this.openPerson(
      {
        email: input.email,
        passwordHash,
        displayName: input.displayName,
        emailVerified: false,
        inviteCode: input.inviteCode,
      },
      context,
    );
    return { userId: user.id };
  }

  /**
   * Whether a stranger may open an account here at all, before any work and
   * before anything is looked up. See docs/registration.md.
   */
  registrationNeeds(inviteCode: string | undefined): 'nothing' | 'inviteCode' {
    const mode = this.config.get('REGISTRATION_MODE', { infer: true });
    if (mode === 'closed') {
      throw new DomainError(
        TradingErrorCode.FORBIDDEN,
        'This platform is not open for registration.',
      );
    }
    return mode === 'invite' && (inviteCode ?? '').trim().length === 0 ? 'inviteCode' : 'nothing';
  }

  /**
   * Creates a person with everything a person has: the row, their first demo
   * account with its opening ledger entry, the invitation they came with and,
   * through a provider, the account of theirs that opens it.
   *
   * One transaction, and one implementation for the registration form and for
   * the providers: the invariant that nobody exists without an account, and
   * that an invitation is spent exactly once, is the same for both.
   */
  async openPerson(person: NewPerson, context: AuthContext = {}): Promise<User> {
    const mode = this.config.get('REGISTRATION_MODE', { infer: true });
    /**
     * Somebody without a password gets the hash of 32 random bytes nobody has
     * seen, so there is no second kind of row for the password check to know
     * about: whatever is presented is simply wrong. `passwordSet` is what says
     * that it was never theirs.
     */
    const passwordHash =
      person.passwordHash ?? (await this.passwords.hash(randomBytes(32).toString('base64url')));
    const verificationToken = person.emailVerified ? null : randomBytes(32).toString('base64url');

    /**
     * The invitation is claimed inside the same transaction that creates the
     * user, so the two commit together. Claiming first and creating after would
     * spend an invitation on a registration that then failed; creating first
     * and claiming after would let a spent code open a second account.
     */
    const { user, inviteFingerprint } = await this.prisma.$transaction(async (tx) => {
      /**
       * A code offered on an open tenant is claimed too, not ignored: an
       * invitation is the only way a registration can arrive in a role other
       * than USER, and a firm's first owner is created this way whatever the
       * tenant's registration mode. A wrong code is refused even here — someone
       * who typed one expects it to have counted.
       */
      const offered = (person.inviteCode ?? '').trim();
      const invite =
        mode === 'invite' || offered.length > 0 ? await this.invites.claim(tx, offered) : null;
      const inviteCodeId = invite?.id ?? null;

      const created = await tx.user.create({
        data: {
          tenantId: requireTenantId(),
          email: person.email,
          passwordHash,
          passwordSet: person.passwordHash !== null,
          displayName: person.displayName,
          ...(invite?.grantsRole ? { role: invite.grantsRole } : {}),
          emailVerified: person.emailVerified,
          ...(verificationToken === null
            ? {}
            : {
                emailVerificationTokenHash: this.hashToken(verificationToken),
                emailVerificationExpiresAt: new Date(
                  Date.now() +
                    this.config.get('EMAIL_VERIFICATION_TTL_HOURS', { infer: true }) * 3_600_000,
                ),
              }),
        },
      });
      await this.accounts.openAccount(tx, created.id, { type: 'DEMO' });
      if (person.identity !== undefined) {
        await tx.externalIdentity.create({
          data: {
            tenantId: requireTenantId(),
            userId: created.id,
            provider: person.identity.provider,
            subject: person.identity.subject,
            email: person.identity.email,
            lastUsedAt: new Date(),
          },
        });
      }

      if (inviteCodeId !== null) {
        await this.invites.recordRedemption(tx, inviteCodeId, created.id);
        return {
          user: created,
          inviteFingerprint: await this.invites.fingerprintOf(tx, inviteCodeId),
        };
      }
      return { user: created, inviteFingerprint: null };
    });

    if (verificationToken !== null) {
      await this.sendVerificationLink(person.email, verificationToken);
    }

    await this.audit.record({
      actorId: user.id,
      actorType: 'USER',
      action: 'USER_REGISTERED',
      resourceType: 'User',
      resourceId: user.id,
      after: {
        email: user.email,
        displayName: user.displayName,
        registrationMode: mode,
        role: user.role,
        ...(person.identity === undefined ? {} : { through: person.identity.provider }),
        // The fingerprint identifies the invitation. The code itself is not
        // stored here or anywhere else.
        ...(inviteFingerprint === null ? {} : { inviteFingerprint }),
      },
      requestId: context.requestId ?? null,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return user;
  }

  /**
   * Login.
   *
   * Every failure returns the same error, and an unknown email still costs a
   * full Argon2 verification against a dummy hash. Without that, response time
   * alone tells an attacker which addresses are registered.
   */
  async login(email: string, password: string, context: AuthContext = {}): Promise<LoginResult> {
    const user = await this.prisma.user.findUnique({
      where: { tenantId_email: { tenantId: requireTenantId(), email } },
    });

    if (user === null) {
      await this.passwords.verify(await this.dummyHash, password);
      throw this.invalidCredentials();
    }

    if (user.lockedUntil !== null && user.lockedUntil.getTime() > Date.now()) {
      throw new DomainError(
        TradingErrorCode.RATE_LIMITED,
        'Too many failed sign-in attempts. Try again later.',
        { retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000) },
      );
    }

    const valid = await this.passwords.verify(user.passwordHash, password);
    if (!valid) {
      await this.registerFailedAttempt(user.id, user.failedLoginAttempts + 1);
      await this.audit.record({
        actorId: user.id,
        actorType: 'USER',
        action: 'LOGIN_FAILED',
        resourceType: 'User',
        resourceId: user.id,
        requestId: context.requestId ?? null,
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });
      throw this.invalidCredentials();
    }

    return this.admit(user, 'password', context);
  }

  /**
   * What follows once somebody has been recognised, by their password or by a
   * provider that vouched for them. One path for both: a provider's word gets a
   * person exactly as far as their password would, and no further.
   */
  async admit(
    user: Pick<User, 'id' | 'email' | 'role' | 'isActive' | 'totpEnabledAt'>,
    method: SignInMethod,
    context: AuthContext = {},
  ): Promise<LoginResult> {
    if (!user.isActive) {
      throw new DomainError(TradingErrorCode.FORBIDDEN, 'This account is disabled');
    }

    /**
     * Recognised. If a second factor is on, the attempt stops here.
     *
     * Note what does *not* happen yet: no tokens are issued, the failure counter
     * is not cleared, and `lastLoginAt` is not touched. Nobody has signed in.
     * Clearing the counter here would let an attacker who knows the password
     * hold the lockout open indefinitely while grinding at the six digits.
     */
    if (user.totpEnabledAt !== null) {
      const challenge = await this.tokens.issueTwoFactorChallenge(user.id);
      await this.audit.record({
        actorId: user.id,
        actorType: 'USER',
        action: 'LOGIN_SECOND_FACTOR_REQUIRED',
        resourceType: 'User',
        resourceId: user.id,
        after: { method },
        requestId: context.requestId ?? null,
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });
      return { kind: 'twoFactorRequired', ...challenge };
    }

    return { kind: 'authenticated', pair: await this.completeLogin(user, context, method) };
  }

  /**
   * Second half of a two-factor sign-in.
   *
   * The challenge proves the password; the code proves the device. Both are
   * checked here rather than trusting the challenge alone, and a wrong code
   * counts against the same lockout the password does — otherwise the second
   * factor would be the one credential in the system an attacker may guess at
   * without limit.
   */
  async completeTwoFactor(
    challengeToken: string,
    code: string,
    context: AuthContext = {},
  ): Promise<TokenPair> {
    const claims = await this.tokens.verifyTwoFactorChallenge(challengeToken);
    const user = await this.prisma.user.findUnique({ where: { id: claims.sub } });
    if (user === null || !user.isActive) {
      throw new DomainError(TradingErrorCode.UNAUTHENTICATED, 'Sign-in could not be completed');
    }
    if (user.lockedUntil !== null && user.lockedUntil.getTime() > Date.now()) {
      throw new DomainError(
        TradingErrorCode.RATE_LIMITED,
        'Too many failed sign-in attempts. Try again later.',
        { retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000) },
      );
    }

    try {
      await this.totp.consume(user.id, code);
    } catch (error) {
      await this.registerFailedAttempt(user.id, user.failedLoginAttempts + 1);
      await this.audit.record({
        actorId: user.id,
        actorType: 'USER',
        action: 'LOGIN_SECOND_FACTOR_FAILED',
        resourceType: 'User',
        resourceId: user.id,
        requestId: context.requestId ?? null,
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      });
      throw error;
    }

    return this.completeLogin(user, context, null);
  }

  /** Everything that happens once, and only once, a sign-in has actually succeeded. */
  private async completeLogin(
    user: { id: string; email: string; role: UserRole },
    context: AuthContext,
    /** `null` after a second factor: how it began is on the row that asked for one. */
    method: SignInMethod | null,
  ): Promise<TokenPair> {
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    const pair = await this.tokens.issuePair(
      { id: user.id, email: user.email, role: user.role },
      context,
    );

    await this.audit.record({
      actorId: user.id,
      actorType: user.role === 'ADMIN' ? 'ADMIN' : 'USER',
      action: 'LOGIN',
      resourceType: 'User',
      resourceId: user.id,
      ...(method === null ? {} : { after: { method } }),
      requestId: context.requestId ?? null,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    // After the session exists, and unable to prevent it: a mail server being
    // down must not stop a trader reaching their positions.
    await this.sessions.noticeSignIn(user, context, this.tokens.familyOf(pair.accessToken));

    return pair;
  }

  async refresh(refreshToken: string, context: AuthContext = {}): Promise<TokenPair> {
    return this.tokens.rotate(refreshToken, context);
  }

  async logout(refreshToken: string, context: AuthContext = {}): Promise<void> {
    await this.tokens.revokeToken(refreshToken);
    await this.audit.record({
      actorType: 'USER',
      action: 'LOGOUT',
      resourceType: 'Session',
      requestId: context.requestId ?? null,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });
  }

  /**
   * A fresh confirmation link for someone signed in whose address is not
   * confirmed yet: the first email was lost, filtered, or has expired.
   *
   * A new token replaces the old one, so only the newest link works. Nothing
   * happens for an address already confirmed — and the caller is told the same
   * either way, so this says nothing an attacker holding a session could not
   * already read from the profile.
   */
  async resendVerification(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user === null || user.emailVerified) return;
    const token = randomBytes(32).toString('base64url');
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerificationTokenHash: this.hashToken(token),
        emailVerificationExpiresAt: new Date(
          Date.now() + this.config.get('EMAIL_VERIFICATION_TTL_HOURS', { infer: true }) * 3_600_000,
        ),
      },
    });
    await this.sendVerificationLink(user.email, token);
  }

  private async sendVerificationLink(to: string, token: string): Promise<void> {
    await this.email.send({
      to,
      subject: 'Verify your trading account',
      text: `Confirm your email address:\n\n${this.config.get('APP_PUBLIC_URL', { infer: true })}/verify-email?token=${token}`,
    });
  }

  async verifyEmail(token: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { emailVerificationTokenHash: this.hashToken(token) },
    });
    if (
      user === null ||
      user.emailVerificationExpiresAt === null ||
      user.emailVerificationExpiresAt.getTime() <= Date.now()
    ) {
      throw new DomainError(
        TradingErrorCode.VALIDATION_FAILED,
        'This verification link is invalid or has expired',
      );
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: true,
        emailVerificationTokenHash: null,
        emailVerificationExpiresAt: null,
      },
    });
    await this.audit.record({
      actorId: user.id,
      actorType: 'USER',
      action: 'EMAIL_VERIFIED',
      resourceType: 'User',
      resourceId: user.id,
    });
  }

  /**
   * Password reset request.
   *
   * Always succeeds from the caller's point of view, whether or not the address
   * is registered. This endpoint is unauthenticated; a truthful "no such user"
   * turns it into an account-enumeration oracle.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { tenantId_email: { tenantId: requireTenantId(), email } },
    });
    if (user === null) return;

    const token = randomBytes(32).toString('base64url');
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetTokenHash: this.hashToken(token),
        passwordResetExpiresAt: new Date(
          Date.now() + this.config.get('PASSWORD_RESET_TTL_MINUTES', { infer: true }) * 60_000,
        ),
      },
    });

    await this.email.send({
      to: email,
      subject: 'Reset your password',
      text: `Reset your password:\n\n${this.config.get('APP_PUBLIC_URL', { infer: true })}/reset-password?token=${token}\n\nIf you did not request this, ignore this message.`,
    });
  }

  /**
   * Completes a reset and revokes every existing session.
   *
   * If the reset was triggered because an account was compromised, leaving the
   * attacker's refresh tokens valid would defeat the entire exercise.
   */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { passwordResetTokenHash: this.hashToken(token) },
    });
    if (
      user === null ||
      user.passwordResetExpiresAt === null ||
      user.passwordResetExpiresAt.getTime() <= Date.now()
    ) {
      throw new DomainError(
        TradingErrorCode.VALIDATION_FAILED,
        'This reset link is invalid or has expired',
      );
    }

    const passwordHash = await this.passwords.hash(newPassword);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        passwordSet: true,
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    const revoked = await this.tokens.revokeAllForUser(user.id);

    await this.audit.record({
      actorId: user.id,
      actorType: 'USER',
      action: 'PASSWORD_RESET',
      resourceType: 'User',
      resourceId: user.id,
      after: { sessionsRevoked: revoked },
    });
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.passwords.verify(user.passwordHash, currentPassword))) {
      throw new DomainError(TradingErrorCode.UNAUTHENTICATED, 'Current password is incorrect');
    }
    const passwordHash = await this.passwords.hash(newPassword);
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash } });
    const revoked = await this.tokens.revokeAllForUser(userId);
    await this.audit.record({
      actorId: userId,
      actorType: 'USER',
      action: 'PASSWORD_CHANGED',
      resourceType: 'User',
      resourceId: userId,
      after: { sessionsRevoked: revoked },
    });
  }

  /**
   * A password for somebody who has never had one: they opened their account
   * through a provider. There is no old one to ask for, so the proof is a
   * sign-in made a moment ago.
   *
   * Nothing else changes. Sessions are kept — nobody had a password that this
   * takes away — and the provider still opens the account.
   */
  async chooseFirstPassword(
    user: { readonly id: string; readonly sessionId: string },
    newPassword: string,
    context: AuthContext = {},
  ): Promise<void> {
    this.passwords.assertAcceptable(newPassword);
    await this.sessions.assertRecent(user.id, user.sessionId);
    const passwordHash = await this.passwords.hash(newPassword);
    // Conditional on there being none: a second press, or another tab, must not
    // replace a password somebody has just chosen without asking for it.
    const { count } = await this.prisma.user.updateMany({
      where: { id: user.id, passwordSet: false },
      data: { passwordHash, passwordSet: true },
    });
    if (count === 0) {
      throw new DomainError(
        TradingErrorCode.VALIDATION_FAILED,
        'You already have a password. Change it instead.',
      );
    }
    await this.audit.record({
      actorId: user.id,
      actorType: 'USER',
      action: 'PASSWORD_CHANGED',
      resourceType: 'User',
      resourceId: user.id,
      after: { first: true },
      requestId: context.requestId ?? null,
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });
  }

  private invalidCredentials(): DomainError {
    // One message for "no such user" and "wrong password". Distinguishing them
    // is the most common account-enumeration bug in login endpoints.
    return new DomainError(TradingErrorCode.UNAUTHENTICATED, 'Invalid email or password');
  }

  private async registerFailedAttempt(userId: string, attempts: number): Promise<void> {
    const max = this.config.get('LOGIN_MAX_FAILED_ATTEMPTS', { infer: true });
    const lockMinutes = this.config.get('LOGIN_LOCKOUT_MINUTES', { infer: true });
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        failedLoginAttempts: attempts,
        lockedUntil: attempts >= max ? new Date(Date.now() + lockMinutes * 60_000) : null,
      },
    });
  }

  private async sendPasswordResetHint(email: string): Promise<void> {
    await this.email.send({
      to: email,
      subject: 'You already have an account',
      text: 'Someone tried to register with this address. If that was you, sign in or reset your password instead.',
    });
  }
}

/** Constant-time comparison helper for opaque tokens. */
export function safeEquals(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}
