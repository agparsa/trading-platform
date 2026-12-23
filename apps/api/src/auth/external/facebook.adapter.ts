import { createHmac } from 'node:crypto';
import { fieldsOf, refusalOf, type IdentityHttp } from './identity-http';
import {
  addressOf,
  IdentityRefused,
  nameOf,
  type AuthorizationRequest,
  type CallbackGrant,
  type ExternalClaims,
  type IdentityProviderAdapter,
} from './identity-provider';

/** Meta keeps a version for about two years after the next one; see docs/external-sign-in.md. */
const VERSION = 'v26.0';
const DIALOG = `https://www.facebook.com/${VERSION}/dialog/oauth`;
const GRAPH = `https://graph.facebook.com/${VERSION}`;

/**
 * Facebook Login, by the manual flow.
 *
 * Not OpenID Connect: there is no signed token to check, so the access token
 * the code buys is itself inspected — that it is live, and that it was issued
 * **to this application** — before anything is read with it. A token somebody
 * got through their own app would otherwise sign them in here as whoever
 * granted it.
 *
 * https://developers.facebook.com/documentation/facebook-login/guides/advanced/manual-flow
 */
export class FacebookAdapter implements IdentityProviderAdapter {
  readonly id = 'facebook';

  constructor(
    private readonly app: { readonly id: string; readonly secret: string },
    private readonly http: IdentityHttp,
  ) {}

  authorizeUrl(request: AuthorizationRequest): string {
    return `${DIALOG}?${new URLSearchParams({
      client_id: this.app.id,
      redirect_uri: request.redirectUri,
      response_type: 'code',
      scope: 'email,public_profile',
      state: request.state,
    }).toString()}`;
  }

  async identify(grant: CallbackGrant): Promise<ExternalClaims> {
    const exchanged = await this.ask('/oauth/access_token', {
      client_id: this.app.id,
      client_secret: this.app.secret,
      redirect_uri: grant.redirectUri,
      code: grant.code,
    });
    const token = exchanged['access_token'];
    if (typeof token !== 'string' || token === '') {
      throw new IdentityRefused(this.id, 'no access token in the answer');
    }

    const inspected = fieldsOf(
      (
        await this.ask('/debug_token', {
          input_token: token,
          access_token: `${this.app.id}|${this.app.secret}`,
        })
      )['data'],
    );
    if (inspected['is_valid'] !== true) {
      throw new IdentityRefused(this.id, 'the access token is not live');
    }
    if (String(inspected['app_id']) !== this.app.id) {
      throw new IdentityRefused(this.id, 'the access token was issued to another application');
    }
    const subject = inspected['user_id'];
    if (typeof subject !== 'string' || subject.trim() === '') {
      throw new IdentityRefused(this.id, 'the access token names nobody');
    }

    const person = await this.ask('/me', {
      fields: 'id,name,email',
      access_token: token,
      // Proof that the caller holds the app's secret, which Meta can be told
      // to require of every server call.
      appsecret_proof: createHmac('sha256', this.app.secret).update(token).digest('hex'),
    });
    if (person['id'] !== subject) {
      throw new IdentityRefused(this.id, 'the profile is not the token holder’s');
    }
    return {
      provider: this.id,
      subject,
      // Absent for somebody registered by phone, or who declined to share it.
      // Meta does not say it was checked, so it is treated as typed by hand.
      email: addressOf(person['email']),
      emailVerified: false,
      emailAuthoritative: false,
      name: nameOf(person['name']),
    };
  }

  private async ask(
    path: string,
    query: Readonly<Record<string, string>>,
  ): Promise<Readonly<Record<string, unknown>>> {
    const answer = await this.http.get(`${GRAPH}${path}?${new URLSearchParams(query).toString()}`);
    if (answer.status !== 200) throw new IdentityRefused(this.id, refusalOf(answer));
    return fieldsOf(answer.body);
  }
}
