import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { PrismaClient, UserRole } from '@prisma/client';
import { generateEncryptionKey, parseEncryptionKeys, SecretBox } from '@tp/crypto-core';
import { TradingErrorCode, type ExternalProvider } from '@tp/shared-types';
import { withTenant } from '@tp/tenancy';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccountAccessService } from '../../src/accounts/account-access.service';
import { AccountsService } from '../../src/accounts/accounts.service';
import { LedgerService } from '../../src/accounts/ledger.service';
import { AuthService } from '../../src/auth/auth.service';
import { EmailPort, type EmailMessage } from '../../src/auth/email/email.port';
import { APP_RETURN_URL, ExternalAuthService } from '../../src/auth/external/external-auth.service';
import { digestOf, ExternalFlowStore } from '../../src/auth/external/external-flow.store';
import { ExternalProviders } from '../../src/auth/external/external-providers.service';
import { InvitesService } from '../../src/auth/invites.service';
import { RECENT_SIGN_IN_MS, SessionsService } from '../../src/auth/sessions.service';
import { TokenService } from '../../src/auth/token.service';
import { TotpService } from '../../src/auth/totp.service';
import { base32Decode, codeForStep, stepFor } from '../../src/auth/totp';
import { AuditService } from '../../src/common/audit/audit.service';
import { RolesService } from '../../src/permissions/roles.service';
import type { PrismaService } from '../../src/prisma/prisma.service';
import type { RedisService } from '../../src/redis/redis.service';
import { createTestClient, hasTestDatabase, resetDatabase, testPasswordService } from './harness';
import { StubProviders, type StubPerson } from './identity-stub';
import { redisStub } from './redis-stub';

const suite = hasTestDatabase ? describe : describe.skip;
const PASSWORD = 'a-sufficiently-long-passphrase';

class Mailbox extends EmailPort {
  readonly sent: EmailMessage[] = [];
  constructor() {
    super('no-reply@test.local');
  }
  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }
}

/** Redis as far as the flow store uses it: a value for a while, taken once. */
function memoryRedis() {
  const held = new Map<string, { value: string; until: number }>();
  const client = {
    set: async (key: string, value: string, _ex: 'EX', seconds: number) => {
      held.set(key, { value, until: Date.now() + seconds * 1000 });
      return 'OK';
    },
    getdel: async (key: string) => {
      const found = held.get(key);
      held.delete(key);
      return found === undefined || found.until <= Date.now() ? null : found.value;
    },
  };
  return { held, service: { client } as unknown as RedisService };
}

suite('Signing in with Google, Apple or Facebook (integration)', () => {
  let prisma: PrismaClient;
  let stub: StubProviders;
  let mail: Mailbox;
  let redis: ReturnType<typeof memoryRedis>;
  let auth: AuthService;
  let totp: TotpService;
  let sessions: SessionsService;
  let external: ExternalAuthService;
  let invites: InvitesService;

  function wire(overrides: Record<string, unknown> = {}): void {
    const config = new ConfigService<Record<string, unknown>, true>({
      JWT_ACCESS_SECRET: 'test_access_secret_at_least_32_characters_long',
      JWT_REFRESH_SECRET: 'test_refresh_secret_at_least_32_characters_long',
      JWT_ACCESS_TTL: '15m',
      JWT_REFRESH_TTL: '30d',
      API_GLOBAL_PREFIX: 'api',
      APP_PUBLIC_URL: 'https://trade.example',
      EMAIL_VERIFICATION_TTL_HOURS: 24,
      LOGIN_MAX_FAILED_ATTEMPTS: 3,
      LOGIN_LOCKOUT_MINUTES: 15,
      DEFAULT_ACCOUNT_CURRENCY: 'USD',
      DEFAULT_ACCOUNT_LEVERAGE: 100,
      DEMO_ACCOUNT_INITIAL_BALANCE: '100000',
      SECRET_ENCRYPTION_KEYS: generateEncryptionKey('test'),
      TOTP_ISSUER: 'Trading Platform',
      TWO_FACTOR_CHALLENGE_TTL: '5m',
      REGISTRATION_MODE: 'open',
      INVITE_CODE_TTL_HOURS: 168,
      GOOGLE_CLIENT_ID: 'g-app',
      GOOGLE_CLIENT_SECRET: 'g-secret',
      FACEBOOK_APP_ID: 'fb-app-1',
      FACEBOOK_APP_SECRET: 'fb-secret',
      ...overrides,
    } as never) as never;
    const db = prisma as unknown as PrismaService;
    const passwords = testPasswordService();
    const audit = new AuditService(db);
    const jwt = new JwtService({});
    sessions = new SessionsService(db, audit, mail);
    totp = new TotpService(
      db,
      new SecretBox(
        parseEncryptionKeys(
          (config as ConfigService<Record<string, unknown>, true>).get(
            'SECRET_ENCRYPTION_KEYS',
          ) as string,
        ),
      ) as never,
      passwords,
      audit,
      config,
      sessions,
    );
    invites = new InvitesService(
      db,
      audit,
      new RolesService(db, redisStub().service, audit),
      config,
    );
    auth = new AuthService(
      db,
      passwords,
      new TokenService(jwt, config, db),
      totp,
      sessions,
      new AccountsService(db, new AccountAccessService(db), new LedgerService(), config),
      audit,
      mail,
      invites,
      config,
    );
    external = new ExternalAuthService(
      db,
      auth,
      new ExternalProviders(config, stub, jwt),
      new ExternalFlowStore(redis.service),
      sessions,
      passwords,
      audit,
      mail,
      config,
    );
  }

  beforeAll(async () => {
    prisma = createTestClient();
    await prisma.$connect();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDatabase(prisma);
    stub = new StubProviders();
    mail = new Mailbox();
    redis = memoryRedis();
    wire();
  });

  // --- a browser, a phone, a person ------------------------------------------

  const secret = () => randomBytes(32).toString('base64url');
  const outcomeOf = (address: string) =>
    new URLSearchParams(address.split(/[#?]/).slice(1).join('&'));

  /** Goes to the provider and back; the ticket, with the secret only this browser has. */
  async function trip(
    person: StubPerson,
    provider: ExternalProvider = 'google',
    client: 'web' | 'app' = 'web',
  ) {
    const verifier = secret();
    const { url } = await external.start({
      provider,
      client,
      challenge: digestOf(verifier),
      origin: null,
    });
    const back = await external.callback(provider, {
      ...stub.consent(url, person),
      error: null,
      user: null,
    });
    return { back, verifier, ticket: outcomeOf(back).get('ticket') ?? '' };
  }

  async function signIn(
    person: StubPerson,
    provider: ExternalProvider = 'google',
    more: { email?: string; inviteCode?: string } = {},
  ) {
    const { ticket, verifier } = await trip(person, provider);
    return external.complete({ ticket, verifier, ...more }, {});
  }

  /** The person behind a session, from the token itself. */
  const personOf = (result: Awaited<ReturnType<typeof signIn>>): string => {
    if (result.kind !== 'authenticated') throw new Error(`not signed in: ${result.kind}`);
    const [, claims] = result.pair.accessToken.split('.');
    return (JSON.parse(Buffer.from(claims!, 'base64url').toString()) as { sub: string }).sub;
  };
  const sessionOf = (result: Awaited<ReturnType<typeof signIn>>): string => {
    if (result.kind !== 'authenticated') throw new Error(`not signed in: ${result.kind}`);
    const [, claims] = result.pair.accessToken.split('.');
    return (JSON.parse(Buffer.from(claims!, 'base64url').toString()) as { fam: string }).fam;
  };

  async function registered(
    email: string,
    given: { verified?: boolean; role?: UserRole; active?: boolean } = {},
  ): Promise<string> {
    const { userId } = await auth.register({ email, password: PASSWORD, displayName: 'Ana' });
    await prisma.user.update({
      where: { id: userId },
      data: {
        emailVerified: given.verified ?? true,
        role: given.role ?? 'USER',
        isActive: given.active ?? true,
      },
    });
    return userId;
  }

  const ana: StubPerson = {
    sub: 'g-1',
    email: 'ana@gmail.com',
    emailVerified: true,
    name: 'Ana Costa',
  };

  // --- a stranger ---------------------------------------------------------------

  describe('somebody new', () => {
    it('has an account, a funded demo and a session after one trip', async () => {
      const userId = personOf(await signIn(ana));

      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        include: { accounts: true, externalIdentities: true },
      });
      expect(user).toMatchObject({
        email: 'ana@gmail.com',
        displayName: 'Ana Costa',
        role: 'USER',
        emailVerified: true,
        passwordSet: false,
      });
      expect(user.accounts).toHaveLength(1);
      expect(user.accounts[0]!.balance.toString()).toBe('100000');
      expect(user.externalIdentities).toMatchObject([{ provider: 'GOOGLE', subject: 'g-1' }]);
      // Nobody is asked to confirm an address Google has just confirmed.
      expect(mail.sent).toEqual([]);

      const trail = await prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } });
      expect(trail.map((row) => row.action)).toEqual(['USER_REGISTERED', 'LOGIN']);
      expect(trail[0]!.after).toMatchObject({ through: 'GOOGLE' });
      expect(trail[1]!.after).toMatchObject({ method: 'google' });
    });

    it('is the same person the next time, whatever became of the address', async () => {
      const first = personOf(await signIn(ana));
      const again = personOf(await signIn({ ...ana, email: 'ana.costa@gmail.com' }));
      expect(again).toBe(first);
      expect(await prisma.user.count()).toBe(1);
      // Shown as it is now; their address here is theirs to change.
      expect((await external.methods(first)).connected).toMatchObject([
        { provider: 'google', email: 'ana.costa@gmail.com' },
      ]);
    });

    it('is not somebody else who has their old address', async () => {
      const first = personOf(await signIn({ sub: 'fb-1', email: 'shared@x.example' }, 'facebook'));
      // The same address, a different Facebook account: found by neither.
      await expect(
        signIn({ sub: 'fb-2', email: 'shared@x.example' }, 'facebook'),
      ).rejects.toMatchObject({ code: TradingErrorCode.EXTERNAL_ACCOUNT_EXISTS });
      expect(await prisma.externalIdentity.findMany({ select: { userId: true } })).toEqual([
        { userId: first },
      ]);
    });

    it('is asked for an address when the provider has none, and sent a link to confirm it', async () => {
      const { ticket, verifier } = await trip({ sub: 'fb-1', name: 'Ana' }, 'facebook');
      await expect(external.complete({ ticket, verifier }, {})).resolves.toEqual({
        kind: 'needs',
        needs: 'email',
        provider: 'facebook',
      });
      expect(await prisma.user.count()).toBe(0);

      // The same ticket, with what was missing.
      const userId = personOf(
        await external.complete({ ticket, verifier, email: 'ana@x.example' }, {}),
      );
      expect(await prisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({
        email: 'ana@x.example',
        emailVerified: false,
      });
      expect(mail.sent.map((message) => message.subject)).toEqual(['Verify your trading account']);
      // What Facebook gave, which was nothing: not the address typed here.
      expect((await external.methods(userId)).connected).toMatchObject([
        { provider: 'facebook', email: null },
      ]);
    });

    it('cannot take an address that has an account by typing it', async () => {
      const holder = await registered('ana@x.example');
      const { ticket, verifier } = await trip({ sub: 'fb-1' }, 'facebook');
      await external.complete({ ticket, verifier }, {});
      await expect(
        external.complete({ ticket, verifier, email: 'ana@x.example' }, {}),
      ).rejects.toMatchObject({ code: TradingErrorCode.EXTERNAL_ACCOUNT_EXISTS });
      expect((await external.methods(holder)).connected).toEqual([]);
      // And the answer cost the ticket: a list of addresses is not checked with one trip.
      await expect(
        external.complete({ ticket, verifier, email: 'other@x.example' }, {}),
      ).rejects.toMatchObject({ code: TradingErrorCode.EXTERNAL_SIGN_IN_FAILED });
    });

    it('arriving twice at once is one person', async () => {
      const trips = await Promise.all([trip(ana), trip(ana), trip(ana)]);
      const people = await Promise.all(
        trips.map(({ ticket, verifier }) => external.complete({ ticket, verifier }, {})),
      );
      expect(new Set(people.map(personOf)).size).toBe(1);
      expect(await prisma.user.count()).toBe(1);
      expect(await prisma.account.count()).toBe(1);
    });
  });

  // --- the platform's own rules for registering ------------------------------------

  describe('registration', () => {
    it('closed: refuses a stranger and still lets in whoever is known', async () => {
      const known = personOf(await signIn(ana));
      wire({ REGISTRATION_MODE: 'closed' });
      expect(personOf(await signIn(ana))).toBe(known);
      await expect(
        signIn({ sub: 'g-2', email: 'new@gmail.com', emailVerified: true }),
      ).rejects.toMatchObject({ code: TradingErrorCode.FORBIDDEN });
      expect(await prisma.user.count()).toBe(1);
    });

    it('by invitation: asks for the code, takes a mistyped one back, and spends it once', async () => {
      const adminId = await registered('admin@x.example', { role: 'ADMIN' });
      wire({ REGISTRATION_MODE: 'invite' });
      const { code } = await invites.mint({ id: adminId, role: 'ADMIN' }, { label: 'one' });

      const { ticket, verifier } = await trip(ana);
      await expect(external.complete({ ticket, verifier }, {})).resolves.toMatchObject({
        needs: 'inviteCode',
      });
      await expect(
        external.complete({ ticket, verifier, inviteCode: 'A'.repeat(24) }, {}),
      ).rejects.toMatchObject({ code: TradingErrorCode.VALIDATION_FAILED });
      personOf(await external.complete({ ticket, verifier, inviteCode: code }, {}));

      const other = await trip({ sub: 'g-2', email: 'b@gmail.com', emailVerified: true });
      await expect(external.complete({ ...other, inviteCode: code }, {})).rejects.toMatchObject({
        code: TradingErrorCode.VALIDATION_FAILED,
      });
    });
  });

  // --- somebody who already has an account with a password ----------------------------

  describe('an address that already has an account', () => {
    it('is joined when Google runs the mailbox and the account had confirmed it', async () => {
      const userId = await registered('ana@gmail.com');
      expect(personOf(await signIn(ana))).toBe(userId);
      expect(await external.methods(userId)).toMatchObject({
        passwordSet: true,
        connected: [{ provider: 'google', email: 'ana@gmail.com' }],
      });
      // They hear of it, where somebody holding only their session would not.
      expect(mail.sent.at(-1)).toMatchObject({
        to: 'ana@gmail.com',
        subject: 'Google can now open your trading account',
      });
      expect(await prisma.securityEvent.findMany({ where: { userId } })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'SIGN_IN_METHOD_ADDED', severity: 'WARNING' }),
        ]),
      );
      // And their password still opens it.
      await expect(auth.login('ana@gmail.com', PASSWORD)).resolves.toMatchObject({
        kind: 'authenticated',
      });
    });

    it.each([
      [
        'the account never confirmed the address: whoever opened it may not be them',
        { verified: false },
        ana,
      ],
      ['the account belongs to staff', { role: 'SUPPORT' as UserRole }, ana],
      ['the account is disabled', { active: false }, ana],
      ['Google does not vouch for the address', {}, { ...ana, emailVerified: false }],
    ])('is not joined when %s', async (_why, given, person) => {
      const userId = await registered('ana@gmail.com', given);
      await expect(signIn(person)).rejects.toMatchObject({
        code: TradingErrorCode.EXTERNAL_ACCOUNT_EXISTS,
      });
      expect(await prisma.externalIdentity.count({ where: { userId } })).toBe(0);
      expect(await prisma.refreshToken.count({ where: { userId } })).toBe(0);
    });

    it('is not joined when Google only once checked an address somebody else runs', async () => {
      await registered('ana@costa.example');
      const person = { ...ana, email: 'ana@costa.example' };
      await expect(signIn(person)).rejects.toMatchObject({
        code: TradingErrorCode.EXTERNAL_ACCOUNT_EXISTS,
      });
      // In an organisation Google hosts, it runs the mailbox.
      await expect(signIn({ ...person, hd: 'costa.example' })).resolves.toMatchObject({
        kind: 'authenticated',
      });
    });

    it('is not joined by a second Google account that says the same address', async () => {
      const userId = await registered('ana@gmail.com');
      await signIn(ana);
      await expect(signIn({ ...ana, sub: 'g-other' })).rejects.toMatchObject({
        code: TradingErrorCode.EXTERNAL_ACCOUNT_EXISTS,
      });
      expect(await prisma.externalIdentity.count({ where: { userId } })).toBe(1);
    });

    it('is never joined by Facebook, which does not check addresses', async () => {
      await registered('ana@x.example');
      await expect(
        signIn({ sub: 'fb-1', email: 'ana@x.example' }, 'facebook'),
      ).rejects.toMatchObject({ code: TradingErrorCode.EXTERNAL_ACCOUNT_EXISTS });
    });
  });

  // --- no further than a password would get them ------------------------------------

  describe('the platform’s own door', () => {
    it('still asks for the second factor', async () => {
      const userId = personOf(await signIn(ana));
      const { secret: seed } = await totp.beginEnrolment(userId);
      const codeAt = (step: number) => codeForStep(base32Decode(seed), step);
      await totp.activate(userId, codeAt(stepFor(Date.now())));
      const before = await prisma.refreshToken.count({ where: { userId } });

      const result = await signIn(ana);
      expect(result).toMatchObject({ kind: 'twoFactorRequired' });
      expect(await prisma.refreshToken.count({ where: { userId } })).toBe(before);
      if (result.kind !== 'twoFactorRequired') throw new Error('unreachable');
      await expect(
        auth.completeTwoFactor(result.challengeToken, codeAt(stepFor(Date.now()) + 1)),
      ).resolves.toMatchObject({ accessToken: expect.any(String) });
    });

    it('stays shut for a disabled account', async () => {
      const userId = personOf(await signIn(ana));
      await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
      await expect(signIn(ana)).rejects.toMatchObject({ code: TradingErrorCode.FORBIDDEN });
    });

    it('has no password that opens an account whose owner never chose one', async () => {
      personOf(await signIn(ana));
      for (const guess of ['', 'g-1', PASSWORD]) {
        await expect(auth.login('ana@gmail.com', guess)).rejects.toMatchObject({
          code: TradingErrorCode.UNAUTHENTICATED,
        });
      }
    });
  });

  // --- the trip itself --------------------------------------------------------------

  describe('what comes back from a provider', () => {
    it('is no use to anybody but the browser that asked', async () => {
      const { ticket } = await trip(ana);
      await expect(external.complete({ ticket, verifier: secret() }, {})).rejects.toMatchObject({
        code: TradingErrorCode.EXTERNAL_SIGN_IN_FAILED,
      });
      expect(await prisma.user.count()).toBe(0);
    });

    it('is good once', async () => {
      const { ticket, verifier } = await trip(ana);
      const both = await Promise.allSettled([
        external.complete({ ticket, verifier }, {}),
        external.complete({ ticket, verifier }, {}),
      ]);
      expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    });

    it('is good only at the firm it was begun at', async () => {
      const other = await prisma.tenant.create({
        data: { slug: 'other', name: 'Other', kind: 'BROKER' },
      });
      const { ticket, verifier } = await trip(ana);
      await withTenant({ tenantId: other.id, slug: 'other', kind: 'BROKER' }, async () => {
        await expect(external.complete({ ticket, verifier }, {})).rejects.toMatchObject({
          code: TradingErrorCode.EXTERNAL_SIGN_IN_FAILED,
        });
      });
    });

    it('opens a separate account at each firm, and neither sees the other’s', async () => {
      const here = personOf(await signIn(ana));
      const other = await prisma.tenant.create({
        data: { slug: 'other', name: 'Other', kind: 'BROKER' },
      });
      await withTenant({ tenantId: other.id, slug: 'other', kind: 'BROKER' }, async () => {
        const there = personOf(await signIn(ana));
        expect(there).not.toBe(here);
        expect(await prisma.externalIdentity.count()).toBe(1);
      });
      expect(await prisma.externalIdentity.count()).toBe(1);
      expect(personOf(await signIn(ana))).toBe(here);
    });

    it('returns a page’s ticket in the fragment and the app’s in the query', async () => {
      const web = await trip(ana);
      expect(web.back.startsWith('https://trade.example/login/external#ticket=')).toBe(true);
      const app = await trip(ana, 'google', 'app');
      expect(app.back.startsWith(`${APP_RETURN_URL}?ticket=`)).toBe(true);
    });

    it('names nobody in Redis by the value that opens it', async () => {
      const { ticket } = await trip(ana);
      expect([...redis.held.keys()].join()).not.toContain(ticket);
      expect(JSON.stringify([...redis.held.values()])).not.toContain(ticket);
    });

    it('that was cancelled, refused or late goes back to the page with a word for it', async () => {
      const begin = async () =>
        new URL(
          (
            await external.start({
              provider: 'google',
              client: 'web',
              challenge: digestOf(secret()),
              origin: 'https://other.trade.example',
            })
          ).url,
        ).searchParams.get('state');
      const nothing = { code: null, user: null };

      expect(
        await external.callback('google', {
          ...nothing,
          state: await begin(),
          error: 'access_denied',
        }),
      ).toBe('https://other.trade.example/login/external#error=cancelled');
      expect(
        await external.callback('google', {
          ...nothing,
          state: await begin(),
          error: 'server_error',
        }),
      ).toBe('https://other.trade.example/login/external#error=failed');
      expect(
        await external.callback('google', { state: 'made-up', code: 'x', error: null, user: null }),
      ).toBe('https://trade.example/login/external#error=expired');

      // One provider's answer cannot finish another's sign-in.
      expect(
        await external.callback('facebook', {
          state: await begin(),
          code: 'x',
          error: null,
          user: null,
        }),
      ).toBe('https://trade.example/login/external#error=expired');

      stub.down = true;
      expect(
        await external.callback('google', {
          state: await begin(),
          code: 'x',
          error: null,
          user: null,
        }),
      ).toBe('https://other.trade.example/login/external#error=failed');
    });

    it('is only offered by a provider this deployment has keys for', async () => {
      expect(external.available()).toEqual(['google', 'facebook']);
      await expect(
        external.start({
          provider: 'apple',
          client: 'web',
          challenge: digestOf(secret()),
          origin: null,
        }),
      ).rejects.toMatchObject({ code: TradingErrorCode.RESOURCE_NOT_FOUND });
      wire({ GOOGLE_CLIENT_ID: undefined, FACEBOOK_APP_ID: undefined });
      expect(external.available()).toEqual([]);
    });
  });

  // --- connecting, disconnecting, and always a way in ----------------------------------

  describe('from the profile', () => {
    async function connect(
      person: { id: string; sessionId: string },
      as: StubPerson,
      provider: ExternalProvider = 'google',
      password?: string,
    ) {
      const verifier = secret();
      const { url } = await external.startConnecting(
        person,
        { provider, client: 'web', challenge: digestOf(verifier), origin: null },
        password,
      );
      const back = await external.callback(provider, {
        ...stub.consent(url, as),
        error: null,
        user: null,
      });
      return { ticket: outcomeOf(back).get('ticket')!, verifier };
    }
    async function signedIn(email: string) {
      const result = await auth.login(email, PASSWORD);
      return { id: personOf(result), sessionId: sessionOf(result) };
    }
    /** As if the session had begun an hour ago and been in use since. */
    async function grownOld(sessionId: string) {
      await prisma.refreshToken.updateMany({
        where: { familyId: sessionId },
        data: { createdAt: new Date(Date.now() - RECENT_SIGN_IN_MS - 60_000) },
      });
    }

    it('connects an account whatever its address, and it opens this one from then on', async () => {
      await registered('ana@x.example', { role: 'SUPPORT' });
      const me = await signedIn('ana@x.example');
      const done = await external.connect(me.id, await connect(me, ana), {});
      expect(done.connected).toMatchObject([{ provider: 'google', email: 'ana@gmail.com' }]);
      expect(personOf(await signIn(ana))).toBe(me.id);
    });

    it('asks for the password when the session is not a fresh one', async () => {
      await registered('ana@x.example');
      const me = await signedIn('ana@x.example');
      await grownOld(me.sessionId);
      await expect(connect(me, ana)).rejects.toMatchObject({
        code: TradingErrorCode.RECENT_SIGN_IN_REQUIRED,
      });
      await expect(connect(me, ana, 'google', 'not-the-password')).rejects.toMatchObject({
        code: TradingErrorCode.VALIDATION_FAILED,
      });
      await expect(connect(me, ana, 'google', PASSWORD)).resolves.toMatchObject({
        ticket: expect.any(String),
      });
    });

    it('does not take an account from somebody else', async () => {
      const theirs = personOf(await signIn(ana));
      await registered('bob@x.example');
      const bob = await signedIn('bob@x.example');
      await expect(external.connect(bob.id, await connect(bob, ana), {})).rejects.toMatchObject({
        code: TradingErrorCode.EXTERNAL_IDENTITY_TAKEN,
      });
      expect(personOf(await signIn(ana))).toBe(theirs);
    });

    it('is finished only by the person who began it, and never as a sign-in', async () => {
      await registered('ana@x.example');
      await registered('bob@x.example');
      const me = await signedIn('ana@x.example');
      const bob = await signedIn('bob@x.example');
      await expect(external.connect(bob.id, await connect(me, ana), {})).rejects.toMatchObject({
        code: TradingErrorCode.EXTERNAL_SIGN_IN_FAILED,
      });
      await expect(external.complete(await connect(me, ana), {})).rejects.toMatchObject({
        code: TradingErrorCode.EXTERNAL_SIGN_IN_FAILED,
      });
      // Nor does a sign-in's ticket connect anything.
      await expect(external.connect(me.id, await trip(ana), {})).rejects.toMatchObject({
        code: TradingErrorCode.EXTERNAL_SIGN_IN_FAILED,
      });
      expect(await prisma.externalIdentity.count()).toBe(0);
    });

    it('holds one account of each provider', async () => {
      await registered('ana@x.example');
      const me = await signedIn('ana@x.example');
      await external.connect(me.id, await connect(me, ana), {});
      await expect(
        external.connect(me.id, await connect(me, { ...ana, sub: 'g-2' }), {}),
      ).rejects.toMatchObject({ code: TradingErrorCode.EXTERNAL_IDENTITY_TAKEN });
      // The same one again is not a mistake.
      await expect(external.connect(me.id, await connect(me, ana), {})).resolves.toMatchObject({
        connected: [{ provider: 'google' }],
      });
    });

    it('disconnects, but never the last way in', async () => {
      const first = await signIn(ana);
      const me = { id: personOf(first), sessionId: sessionOf(first) };
      await expect(external.disconnect(me.id, 'google', {})).rejects.toMatchObject({
        code: TradingErrorCode.LAST_SIGN_IN_METHOD,
      });

      await external.connect(
        me.id,
        await connect(me, { sub: 'fb-1', email: 'a@x.example' }, 'facebook'),
        {},
      );
      // Two tabs, each removing the other's.
      const both = await Promise.allSettled([
        external.disconnect(me.id, 'google', {}),
        external.disconnect(me.id, 'facebook', {}),
      ]);
      expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await external.methods(me.id)).connected).toHaveLength(1);
    });

    it('says so when there is nothing to disconnect', async () => {
      const userId = await registered('ana@x.example');
      await expect(external.disconnect(userId, 'google', {})).rejects.toMatchObject({
        code: TradingErrorCode.RESOURCE_NOT_FOUND,
      });
    });

    it('chooses a first password: after a fresh sign-in, and once', async () => {
      const first = await signIn(ana);
      const me = { id: personOf(first), sessionId: sessionOf(first) };
      await grownOld(me.sessionId);
      await expect(auth.chooseFirstPassword(me, PASSWORD)).rejects.toMatchObject({
        code: TradingErrorCode.RECENT_SIGN_IN_REQUIRED,
      });

      const fresh = await signIn(ana);
      const now = { id: me.id, sessionId: sessionOf(fresh) };
      await auth.chooseFirstPassword(now, PASSWORD);
      expect((await external.methods(me.id)).passwordSet).toBe(true);
      await expect(auth.login('ana@gmail.com', PASSWORD)).resolves.toMatchObject({
        kind: 'authenticated',
      });
      // From here on it is changed by somebody who knows it, not chosen again.
      await expect(auth.chooseFirstPassword(now, 'another-long-passphrase')).rejects.toMatchObject({
        code: TradingErrorCode.VALIDATION_FAILED,
      });
      await expect(external.disconnect(me.id, 'google', {})).resolves.toMatchObject({
        connected: [],
      });
    });

    it('turns two-factor off without a password only from a fresh session, and with a code', async () => {
      const first = await signIn(ana);
      const me = { id: personOf(first), sessionId: sessionOf(first) };
      const { secret: seed } = await totp.beginEnrolment(me.id);
      const codeAt = (step: number) => codeForStep(base32Decode(seed), step);
      const step = stepFor(Date.now());
      await totp.activate(me.id, codeAt(step));

      await grownOld(me.sessionId);
      await expect(totp.disable(me, undefined, codeAt(step + 1))).rejects.toMatchObject({
        code: TradingErrorCode.RECENT_SIGN_IN_REQUIRED,
      });
      await prisma.refreshToken.updateMany({
        where: { familyId: me.sessionId },
        data: { createdAt: new Date() },
      });
      await expect(totp.disable(me, undefined, '000000')).rejects.toMatchObject({
        code: TradingErrorCode.TWO_FACTOR_INVALID,
      });
      await totp.disable(me, undefined, codeAt(step + 1));
      expect((await totp.status(me.id)).enabled).toBe(false);
    });
  });

  it('a session nobody has is not a recent one', async () => {
    const userId = await registered('ana@x.example');
    await expect(sessions.assertRecent(userId, randomUUID())).rejects.toMatchObject({
      code: TradingErrorCode.RECENT_SIGN_IN_REQUIRED,
    });
  });
});
