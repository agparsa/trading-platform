import { createHash, createHmac, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import type { IdentityAnswer, IdentityHttp } from '../../src/auth/external/identity-http';

/**
 * Google, Apple and Facebook as far as a sign-in reaches them, in memory.
 *
 * For tests only: nothing in the application imports it. It keeps the
 * providers' side of the bargain — a code is good once, for the redirect
 * address and the PKCE challenge it was issued under — and lets a test bend
 * one thing at a time to see it refused.
 */
export class StubProviders implements IdentityHttp {
  readonly asked: string[] = [];
  private readonly key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  private readonly jwt = new JwtService({});
  private readonly codes = new Map<string, Grant>();
  private readonly tokens = new Map<string, { person: StubPerson; appId: string; live: boolean }>();

  /** Bends what the next exchange answers with. */
  tamper: {
    claims?: Record<string, unknown>;
    sign?: (claims: object) => string;
    kid?: string;
    facebookApp?: string;
    facebookLive?: boolean;
    facebookMe?: string;
  } = {};
  /** The provider cannot be reached. */
  down = false;

  /** What the person's browser does over there: they agree, and come back with a code. */
  consent(url: string, person: StubPerson): { code: string; state: string } {
    const asked = new URL(url).searchParams;
    const code = createHash('sha256').update(`${url}${this.codes.size}`).digest('hex');
    this.codes.set(code, {
      person,
      clientId: asked.get('client_id')!,
      redirectUri: asked.get('redirect_uri')!,
      nonce: asked.get('nonce'),
      challenge: asked.get('code_challenge'),
    });
    return { code, state: asked.get('state')! };
  }

  async get(url: string): Promise<IdentityAnswer> {
    const at = this.reach(url);
    const query = at.searchParams;
    if (at.pathname.endsWith('/certs') || at.pathname.endsWith('/auth/keys')) {
      return ok({
        keys: [{ ...this.key.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }],
      });
    }
    if (at.pathname.endsWith('/oauth/access_token')) {
      const grant = this.spend(
        query.get('code'),
        query.get('client_id'),
        query.get('redirect_uri'),
      );
      if (grant === null) return refused('OAuthException');
      const token = `fb-${this.tokens.size}`;
      this.tokens.set(token, {
        person: grant.person,
        appId: this.tamper.facebookApp ?? grant.clientId,
        live: this.tamper.facebookLive ?? true,
      });
      return ok({ access_token: token, token_type: 'bearer', expires_in: 5_000 });
    }
    if (at.pathname.endsWith('/debug_token')) {
      const held = this.tokens.get(query.get('input_token') ?? '');
      if (held === undefined || query.get('access_token') !== 'fb-app-1|fb-secret') {
        return refused('OAuthException');
      }
      return ok({
        data: { app_id: held.appId, is_valid: held.live, user_id: held.person.sub },
      });
    }
    if (at.pathname.endsWith('/me')) {
      const token = query.get('access_token') ?? '';
      const held = this.tokens.get(token);
      const proof = createHmac('sha256', 'fb-secret').update(token).digest('hex');
      if (held === undefined || query.get('appsecret_proof') !== proof) {
        return refused('GraphMethodException');
      }
      return ok({
        id: this.tamper.facebookMe ?? held.person.sub,
        name: held.person.name,
        ...(held.person.email === undefined ? {} : { email: held.person.email }),
      });
    }
    return { status: 404, body: null };
  }

  async postForm(url: string, form: Readonly<Record<string, string>>): Promise<IdentityAnswer> {
    const at = this.reach(url);
    const grant = this.spend(
      form['code'] ?? null,
      form['client_id'] ?? null,
      form['redirect_uri'] ?? null,
    );
    if (grant === null) return refused('invalid_grant');
    if (grant.challenge !== null) {
      const proof = createHash('sha256')
        .update(form['code_verifier'] ?? '')
        .digest('base64url');
      if (proof !== grant.challenge) return refused('invalid_grant');
    }
    const apple = at.hostname === 'appleid.apple.com';
    const now = Math.floor(Date.now() / 1000);
    const { person } = grant;
    const claims: Record<string, unknown> = {
      iss: apple ? 'https://appleid.apple.com' : 'https://accounts.google.com',
      aud: grant.clientId,
      sub: person.sub,
      iat: now,
      exp: now + 600,
      ...(grant.nonce === null ? {} : { nonce: grant.nonce }),
      ...(person.email === undefined ? {} : { email: person.email }),
      ...(person.emailVerified === undefined ? {} : { email_verified: person.emailVerified }),
      ...(person.hd === undefined ? {} : { hd: person.hd }),
      ...(apple ? { nonce_supported: true } : { name: person.name }),
      ...this.tamper.claims,
    };
    for (const [name, value] of Object.entries(claims)) {
      if (value === undefined) delete claims[name];
    }
    return ok({ id_token: this.tamper.sign?.(claims) ?? this.signed(claims) });
  }

  private signed(claims: object, key: KeyObject = this.key.privateKey): string {
    return this.jwt.sign(claims, {
      algorithm: 'RS256',
      privateKey: key.export({ type: 'pkcs8', format: 'pem' }).toString(),
      keyid: this.tamper.kid ?? 'k1',
    });
  }

  /** A token with the right claims and the right key id, signed by somebody else. */
  forged(claims: object): string {
    return this.signed(claims, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey);
  }

  private reach(url: string): URL {
    this.asked.push(url);
    if (this.down) throw new TypeError('fetch failed');
    return new URL(url);
  }

  private spend(
    code: string | null,
    clientId: string | null,
    redirectUri: string | null,
  ): Grant | null {
    const grant = this.codes.get(code ?? '');
    this.codes.delete(code ?? '');
    return grant !== undefined && grant.clientId === clientId && grant.redirectUri === redirectUri
      ? grant
      : null;
  }
}

export interface StubPerson {
  readonly sub: string;
  readonly email?: string;
  readonly emailVerified?: boolean | string;
  readonly hd?: string;
  readonly name?: string;
}

interface Grant {
  readonly person: StubPerson;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly nonce: string | null;
  readonly challenge: string | null;
}

const ok = (body: unknown): IdentityAnswer => ({ status: 200, body });
const refused = (error: string): IdentityAnswer => ({ status: 400, body: { error } });
