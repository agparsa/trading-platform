import type { JwtService } from '@nestjs/jwt';
import { fieldsOf, refusalOf, type IdentityHttp } from './identity-http';
import {
  addressOf,
  IdentityRefused,
  isTrue,
  nameOf,
  type AuthorizationRequest,
  type CallbackGrant,
  type ExternalClaims,
  type IdentityProviderAdapter,
} from './identity-provider';
import { SigningKeys, verifiedClaims } from './id-token';

const AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const KEYS = 'https://www.googleapis.com/oauth2/v3/certs';

/**
 * Sign in with Google: OpenID Connect, server side, with PKCE.
 *
 * https://developers.google.com/identity/openid-connect/openid-connect
 */
export class GoogleAdapter implements IdentityProviderAdapter {
  readonly id = 'google';
  private readonly keys: SigningKeys;

  constructor(
    private readonly client: { readonly id: string; readonly secret: string },
    private readonly http: IdentityHttp,
    private readonly jwt: JwtService,
  ) {
    this.keys = new SigningKeys(http, KEYS);
  }

  authorizeUrl(request: AuthorizationRequest): string {
    return `${AUTHORIZE}?${new URLSearchParams({
      client_id: this.client.id,
      redirect_uri: request.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: request.state,
      nonce: request.nonce,
      code_challenge: request.codeChallenge,
      code_challenge_method: 'S256',
      // Somebody signed in to Google with two accounts chooses which, rather
      // than being let in as whichever they used last.
      prompt: 'select_account',
    }).toString()}`;
  }

  async identify(grant: CallbackGrant): Promise<ExternalClaims> {
    const answer = await this.http.postForm(TOKEN, {
      grant_type: 'authorization_code',
      code: grant.code,
      client_id: this.client.id,
      client_secret: this.client.secret,
      redirect_uri: grant.redirectUri,
      code_verifier: grant.codeVerifier,
    });
    if (answer.status !== 200) throw new IdentityRefused(this.id, refusalOf(answer));

    const claims = await verifiedClaims(this.jwt, this.keys, fieldsOf(answer.body)['id_token'], {
      provider: this.id,
      issuers: ['https://accounts.google.com', 'accounts.google.com'],
      audience: this.client.id,
      nonce: grant.nonce,
    });
    const email = addressOf(claims['email']);
    const emailVerified = email !== null && isTrue(claims['email_verified']);
    /**
     * Google's own rule for when its word on an address is final: a Gmail
     * address, or a verified one in an organisation it hosts (`hd`). Anything
     * else is an address somewhere else that Google once sent a code to, and
     * its ownership may have changed since.
     */
    const hosted = typeof claims['hd'] === 'string' && claims['hd'] !== '';
    return {
      provider: this.id,
      subject: claims.sub,
      email,
      emailVerified,
      emailAuthoritative: emailVerified && (email.endsWith('@gmail.com') || hosted),
      name: nameOf(claims['name']),
    };
  }
}
