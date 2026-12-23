import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JwtService } from '@nestjs/jwt';
import { TradingErrorCode } from '@tp/shared-types';
import { beforeEach, describe, expect, it } from 'vitest';
import { StubProviders, type StubPerson } from '../../../test/integration/identity-stub';
import { AppleAdapter } from './apple.adapter';
import { APP_RETURN_URL } from './external-auth.service';
import { digestOf } from './external-flow.store';
import { FacebookAdapter } from './facebook.adapter';
import { GoogleAdapter } from './google.adapter';
import { SigningKeys } from './id-token';
import { addressOf, nameOf, type IdentityProviderAdapter } from './identity-provider';

/**
 * What each provider's answer has to survive before it says who somebody is.
 *
 * The provider is in memory (`identity-stub.ts`) and keeps its own side of the
 * bargain; each case bends one thing. What must never happen is a token meant
 * for somebody else, for another application or for another sign-in being taken
 * for this one.
 */
const REDIRECT = 'https://trade.example/api/v1/auth/external/x/callback';
const NONCE = 'the-nonce-this-sign-in-began-with';
const VERIFIER = 'v'.repeat(43);
const jwt = new JwtService({});

let stub: StubProviders;
beforeEach(() => {
  stub = new StubProviders();
});

const google = () => new GoogleAdapter({ id: 'g-app', secret: 'g-secret' }, stub, jwt);
const facebook = () => new FacebookAdapter({ id: 'fb-app-1', secret: 'fb-secret' }, stub);
const appleKey = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const apple = () =>
  new AppleAdapter(
    {
      servicesId: 'ir.example.signin',
      teamId: 'TEAM123456',
      keyId: 'KEY1234567',
      privateKey: appleKey.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    },
    stub,
    jwt,
  );

/** The whole trip: sent there, agreed, came back, and what the answer says. */
async function trip(
  adapter: IdentityProviderAdapter,
  person: StubPerson,
  bend: { nonce?: string; verifier?: string; redirect?: string; user?: string } = {},
) {
  const url = adapter.authorizeUrl({
    redirectUri: REDIRECT,
    state: 'the-state',
    nonce: NONCE,
    codeChallenge: digestOf(VERIFIER),
  });
  const { code } = stub.consent(url, person);
  return adapter.identify({
    code,
    redirectUri: bend.redirect ?? REDIRECT,
    nonce: bend.nonce ?? NONCE,
    codeVerifier: bend.verifier ?? VERIFIER,
    user: bend.user ?? null,
  });
}

const refusal = { code: TradingErrorCode.EXTERNAL_SIGN_IN_FAILED };
const ana: StubPerson = {
  sub: '1087',
  email: 'Ana@Gmail.com',
  emailVerified: true,
  name: 'Ana Costa',
};

describe('Google', () => {
  it('sends the person to its own page, with nothing secret in the address', () => {
    const url = new URL(
      google().authorizeUrl({
        redirectUri: REDIRECT,
        state: 's',
        nonce: 'n',
        codeChallenge: digestOf(VERIFIER),
      }),
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'g-app',
      redirect_uri: REDIRECT,
      response_type: 'code',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
    });
    expect(url.href).not.toContain('g-secret');
    expect(url.href).not.toContain(VERIFIER);
  });

  it('says who they are: the identifier, and the address as we write addresses', async () => {
    await expect(trip(google(), ana)).resolves.toEqual({
      provider: 'google',
      subject: '1087',
      email: 'ana@gmail.com',
      emailVerified: true,
      emailAuthoritative: true,
      name: 'Ana Costa',
    });
  });

  it('is the last word only on mailboxes it runs', async () => {
    const elsewhere = { ...ana, email: 'ana@costa.example' };
    await expect(trip(google(), elsewhere)).resolves.toMatchObject({
      emailVerified: true,
      emailAuthoritative: false,
    });
    await expect(trip(google(), { ...elsewhere, hd: 'costa.example' })).resolves.toMatchObject({
      emailAuthoritative: true,
    });
    // Not even a Gmail address, when Google itself does not vouch for it.
    await expect(trip(google(), { ...ana, emailVerified: false })).resolves.toMatchObject({
      emailVerified: false,
      emailAuthoritative: false,
    });
    await expect(
      trip(google(), { ...ana, email: 'ana@gmail.com.evil.example' }),
    ).resolves.toMatchObject({ emailAuthoritative: false });
  });

  it.each([
    ['issued to another application', { aud: 'somebody-else' }],
    ['issued by somebody else', { iss: 'https://accounts.evil.example' }],
    ['expired', { exp: Math.floor(Date.now() / 1000) - 3_600 }],
    ['without an expiry', { exp: undefined }],
    ['of another sign-in', { nonce: 'another' }],
    ['without a nonce', { nonce: undefined }],
    ['that names nobody', { sub: ' ' }],
    ['that names nobody at all', { sub: undefined }],
  ])('refuses a token %s', async (_what, claims) => {
    stub.tamper = { claims };
    await expect(trip(google(), ana)).rejects.toMatchObject(refusal);
  });

  it('refuses a token signed by anybody but Google', async () => {
    stub.tamper = { sign: (claims) => stub.forged(claims) };
    await expect(trip(google(), ana)).rejects.toMatchObject(refusal);
    stub.tamper = { kid: 'k-unknown' };
    await expect(trip(google(), ana)).rejects.toMatchObject(refusal);
    // "Signed" with no signature, and with the published key used as a password.
    stub.tamper = {
      sign: (claims) => jwt.sign(claims, { algorithm: 'none' as never, secret: '' }),
    };
    await expect(trip(google(), ana)).rejects.toMatchObject(refusal);
    stub.tamper = { sign: (claims) => jwt.sign(claims, { secret: 'public', keyid: 'k1' }) };
    await expect(trip(google(), ana)).rejects.toMatchObject(refusal);
  });

  it('refuses a code that was intercepted: without the verifier it buys nothing', async () => {
    await expect(trip(google(), ana, { verifier: 'x'.repeat(43) })).rejects.toMatchObject({
      ...refusal,
      reason: expect.stringContaining('invalid_grant'),
    });
  });

  it('asks for the keys once for many sign-ins', async () => {
    const adapter = google();
    await Promise.all([1, 2, 3].map((n) => trip(adapter, { ...ana, sub: `${n}` })));
    expect(stub.asked.filter((url) => url.endsWith('/certs'))).toHaveLength(1);
  });
});

describe('Apple', () => {
  const person: StubPerson = {
    sub: '000123.abc',
    email: 'q7@privaterelay.appleid.com',
    emailVerified: 'true',
  };

  it('is asked to post its answer, which asking for the name requires', () => {
    const query = new URL(
      apple().authorizeUrl({ redirectUri: REDIRECT, state: 's', nonce: 'n', codeChallenge: 'c' }),
    ).searchParams;
    expect(query.get('response_mode')).toBe('form_post');
    expect(query.get('scope')).toBe('name email');
    expect(query.get('client_id')).toBe('ir.example.signin');
  });

  it('proves who is asking with a short-lived token signed by the developer’s key', async () => {
    const sent: Record<string, string>[] = [];
    const post = stub.postForm.bind(stub);
    stub.postForm = (url, form) => {
      sent.push({ ...form });
      return post(url, form);
    };
    await trip(apple(), person);
    const secret = sent[0]!['client_secret']!;
    const claims = jwt.verify<Record<string, unknown>>(secret, {
      publicKey: appleKey.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      algorithms: ['ES256'],
    });
    expect(claims).toMatchObject({
      iss: 'TEAM123456',
      sub: 'ir.example.signin',
      aud: 'https://appleid.apple.com',
    });
    expect(Number(claims['exp']) - Number(claims['iat'])).toBe(300);
    expect(JSON.parse(Buffer.from(secret.split('.')[0]!, 'base64url').toString())).toMatchObject({
      alg: 'ES256',
      kid: 'KEY1234567',
    });
  });

  it('takes the word "true" for true, and the name from beside the code', async () => {
    const user = JSON.stringify({
      name: { firstName: ' Ana ', lastName: 'Costa' },
      // Not signed, and so not believed.
      email: 'somebody@else.example',
    });
    await expect(trip(apple(), person, { user })).resolves.toEqual({
      provider: 'apple',
      subject: '000123.abc',
      email: 'q7@privaterelay.appleid.com',
      emailVerified: true,
      emailAuthoritative: false,
      name: 'Ana Costa',
    });
  });

  it.each([null, 'not json', '[]', '{"name":7}'])('has no name when it posts %s', async (user) => {
    await expect(trip(apple(), person, user === null ? {} : { user })).resolves.toMatchObject({
      name: null,
    });
  });

  it('accepts a missing nonce only from a platform that cannot carry one', async () => {
    stub.tamper = { claims: { nonce: undefined, nonce_supported: true } };
    await expect(trip(apple(), person)).rejects.toMatchObject(refusal);
    stub.tamper = { claims: { nonce: undefined, nonce_supported: false } };
    await expect(trip(apple(), person)).resolves.toMatchObject({ subject: '000123.abc' });
    // Present and wrong is wrong everywhere.
    stub.tamper = { claims: { nonce: 'another', nonce_supported: false } };
    await expect(trip(apple(), person)).rejects.toMatchObject(refusal);
  });

  it('refuses a token Google issued', async () => {
    stub.tamper = { claims: { iss: 'https://accounts.google.com' } };
    await expect(trip(apple(), person)).rejects.toMatchObject(refusal);
  });
});

describe('Facebook', () => {
  const person: StubPerson = { sub: '555', email: 'ana@costa.example', name: 'Ana Costa' };

  it('never vouches for the address', async () => {
    await expect(trip(facebook(), person)).resolves.toEqual({
      provider: 'facebook',
      subject: '555',
      email: 'ana@costa.example',
      emailVerified: false,
      emailAuthoritative: false,
      name: 'Ana Costa',
    });
  });

  it('works for somebody who shared no address', async () => {
    await expect(trip(facebook(), { sub: '555', name: 'Ana' })).resolves.toMatchObject({
      subject: '555',
      email: null,
    });
  });

  it('refuses a token that was issued to another application', async () => {
    stub.tamper = { facebookApp: '666' };
    await expect(trip(facebook(), person)).rejects.toMatchObject(refusal);
  });

  it('refuses a token that is not live, and a profile that is not the holder’s', async () => {
    stub.tamper = { facebookLive: false };
    await expect(trip(facebook(), person)).rejects.toMatchObject(refusal);
    stub.tamper = { facebookMe: '777' };
    await expect(trip(facebook(), person)).rejects.toMatchObject(refusal);
  });

  it('says why in words for the log, and never quotes the address it asked', async () => {
    stub.tamper = {};
    const refused = await trip(facebook(), person, { redirect: 'https://other.example' }).catch(
      (error: unknown) => error as Error & { reason: string },
    );
    expect(refused).toMatchObject({ reason: 'HTTP 400: OAuthException' });
    expect(JSON.stringify(refused)).not.toContain('fb-secret');
  });
});

describe('the provider’s signing keys', () => {
  it('are asked for again when a new one appears, but not for every made-up name', async () => {
    let now = 0;
    const keys = new SigningKeys(stub, 'https://www.googleapis.com/oauth2/v3/certs', () => now);
    expect(await keys.find('k1')).toContain('PUBLIC KEY');
    for (let n = 0; n < 20; n += 1) expect(await keys.find(`made-up-${n}`)).toBeNull();
    expect(stub.asked).toHaveLength(1);
    now += 61_000;
    expect(await keys.find('made-up')).toBeNull();
    expect(stub.asked).toHaveLength(2);
  });

  it('are still used when the provider cannot be asked again', async () => {
    let now = 0;
    const keys = new SigningKeys(stub, 'https://www.googleapis.com/oauth2/v3/certs', () => now);
    await keys.find('k1');
    now += 2 * 60 * 60_000;
    stub.down = true;
    expect(await keys.find('k1')).toContain('PUBLIC KEY');
  });
});

it('returns the phone to the address the app is registered for', () => {
  const app = JSON.parse(
    readFileSync(resolve(__dirname, '../../../../mobile/app.json'), 'utf8'),
  ) as { expo: { scheme: string } };
  expect(new URL(APP_RETURN_URL).protocol).toBe(`${app.expo.scheme}:`);
});

describe('what a provider writes', () => {
  it.each([
    ['  Ana@Example.COM ', 'ana@example.com'],
    ['no-at-sign', null],
    ['two@@example.com', null],
    ['a b@example.com', null],
    ['ana@localhost', null],
    [`${'a'.repeat(250)}@example.com`, null],
    [undefined, null],
    [7, null],
  ])('address %s', (given, address) => {
    expect(addressOf(given)).toBe(address);
  });

  it('is a name without control characters, tidied and bounded', () => {
    expect(nameOf(' Ana\u0000\n ', undefined, 'Costa\u202e')).toBe('Ana Costa');
    expect(nameOf('', ' ')).toBeNull();
    expect(nameOf('x'.repeat(400))).toHaveLength(120);
  });
});
