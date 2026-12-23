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

const ISSUER = 'https://appleid.apple.com';
const AUTHORIZE = `${ISSUER}/auth/authorize`;
const TOKEN = `${ISSUER}/auth/token`;
const KEYS = `${ISSUER}/auth/keys`;

/**
 * Sign in with Apple, through the web flow that works on every device.
 *
 * Three things set it apart. Asking for the name or the address makes Apple
 * answer with a form **posted** to the callback rather than a redirect. The
 * client secret is not a string but a token signed with the developer's key,
 * made here for each exchange and good for minutes. And the person's name comes
 * once, the first time they sign in, beside the code rather than inside the
 * signed token.
 *
 * https://developer.apple.com/documentation/signinwithapple/incorporating-sign-in-with-apple-into-other-platforms
 */
export class AppleAdapter implements IdentityProviderAdapter {
  readonly id = 'apple';
  private readonly keys: SigningKeys;

  constructor(
    private readonly client: {
      /** The Services ID, not the app's bundle id. */
      readonly servicesId: string;
      readonly teamId: string;
      readonly keyId: string;
      /** The `.p8` key, as PEM. */
      readonly privateKey: string;
    },
    private readonly http: IdentityHttp,
    private readonly jwt: JwtService,
  ) {
    this.keys = new SigningKeys(http, KEYS);
  }

  authorizeUrl(request: AuthorizationRequest): string {
    return `${AUTHORIZE}?${new URLSearchParams({
      client_id: this.client.servicesId,
      redirect_uri: request.redirectUri,
      response_type: 'code',
      response_mode: 'form_post',
      scope: 'name email',
      state: request.state,
      nonce: request.nonce,
    }).toString()}`;
  }

  async identify(grant: CallbackGrant): Promise<ExternalClaims> {
    const answer = await this.http.postForm(TOKEN, {
      grant_type: 'authorization_code',
      code: grant.code,
      client_id: this.client.servicesId,
      client_secret: await this.clientSecret(),
      redirect_uri: grant.redirectUri,
    });
    if (answer.status !== 200) throw new IdentityRefused(this.id, refusalOf(answer));

    const claims = await verifiedClaims(this.jwt, this.keys, fieldsOf(answer.body)['id_token'], {
      provider: this.id,
      issuers: [ISSUER],
      audience: this.client.servicesId,
      nonce: grant.nonce,
      // Apple's own rule: a missing nonce is a failure unless the token says
      // the platform it was issued on cannot carry one.
      mayOmitNonce: (token) => !isTrue(token['nonce_supported']),
    });
    const email = addressOf(claims['email']);
    return {
      provider: this.id,
      subject: claims.sub,
      email,
      emailVerified: email !== null && isTrue(claims['email_verified']),
      // Apple relays mail and checks addresses; it does not run the mailboxes.
      emailAuthoritative: false,
      name: this.nameFrom(grant.user),
    };
  }

  private async clientSecret(): Promise<string> {
    return this.jwt.signAsync(
      {},
      {
        algorithm: 'ES256',
        privateKey: this.client.privateKey,
        keyid: this.client.keyId,
        issuer: this.client.teamId,
        subject: this.client.servicesId,
        audience: ISSUER,
        expiresIn: 300,
      },
    );
  }

  private nameFrom(user: string | null): string | null {
    if (user === null) return null;
    try {
      const name = fieldsOf(fieldsOf(JSON.parse(user))['name']);
      return nameOf(name['firstName'], name['lastName']);
    } catch {
      return null;
    }
  }
}
