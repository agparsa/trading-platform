/**
 * What sign-in, the second-factor step and a refresh answer with — one shape
 * for every client, in the one package every client and the API share.
 *
 * It was three shapes. The API answered `{ accessToken, expiresIn }` and set
 * the refresh token as a cookie; the web read that; the phone was written
 * against `{ accessToken, refreshToken, expiresInSeconds }` and a challenge
 * called `challengeId`, posted it to `/auth/2fa/verify` — a route that has
 * never existed — and stored `refreshToken: undefined` in the keychain, which
 * `expo-secure-store` refuses. No build of the mobile app could sign anybody
 * in; nothing caught it because the app had never been opened. With the type
 * here, a client reading a field the API does not send fails to compile.
 */
export interface AuthTokenResponse {
  readonly accessToken: string;
  /** Seconds until the access token expires. */
  readonly expiresIn: number;
  /**
   * Present only for a client that holds its own refresh token — a native app,
   * identified by sending no `Origin` (a browser cannot omit it) together with
   * its installation. A browser gets the token as an httpOnly cookie and never
   * in a body, where an injected script could read it. See
   * `issuesBodyRefreshToken` in the API.
   */
  readonly refreshToken?: string;
}

export interface TwoFactorChallengeResponse {
  readonly twoFactorRequired: true;
  /** Single-use; presented to `POST /auth/login/2fa` with the code. */
  readonly challengeToken: string;
  /** Seconds the challenge stays valid. */
  readonly expiresIn: number;
}

export type SignInResponse = AuthTokenResponse | TwoFactorChallengeResponse;

export function isTwoFactorChallenge(
  response: SignInResponse,
): response is TwoFactorChallengeResponse {
  return (response as { twoFactorRequired?: unknown }).twoFactorRequired === true;
}

/**
 * Signing in with an account somebody already has elsewhere.
 *
 * The provider vouches for *who the person is over there*; the platform keeps
 * its own user, its own second factor and its own session. See
 * docs/external-sign-in.md for the whole route and why it goes the way it does.
 */
export const EXTERNAL_PROVIDERS = ['google', 'apple', 'facebook'] as const;
export type ExternalProvider = (typeof EXTERNAL_PROVIDERS)[number];

export function isExternalProvider(value: unknown): value is ExternalProvider {
  return EXTERNAL_PROVIDERS.includes(value as ExternalProvider);
}

/** `GET /auth/external/providers`: what this deployment has keys for. */
export interface ExternalProvidersResponse {
  readonly providers: readonly ExternalProvider[];
}

/** `POST /auth/external/start`: where to send the person. */
export interface ExternalStartResponse {
  readonly url: string;
}

/**
 * The provider's answer was good and there is no account here yet, and one
 * cannot be opened without something only the person can give.
 *
 * The same ticket is presented again with what is asked for.
 */
export interface ExternalNeedsResponse {
  readonly needs: ExternalNeed;
  readonly provider: ExternalProvider;
}

/**
 * `email` — the provider gave no address, and an account here has one.
 * `inviteCode` — this platform registers by invitation.
 */
export type ExternalNeed = 'email' | 'inviteCode';

export type ExternalSignInResponse = SignInResponse | ExternalNeedsResponse;

export function isExternalNeeds(
  response: ExternalSignInResponse,
): response is ExternalNeedsResponse {
  return typeof (response as { needs?: unknown }).needs === 'string';
}

/** One provider account connected to the signed-in person's. */
export interface ConnectedSignIn {
  readonly provider: ExternalProvider;
  /** The address the provider gave, to recognise it by. */
  readonly email: string | null;
  readonly connectedAt: string;
  readonly lastUsedAt: string | null;
}

/** `GET /auth/external`: every way into the signed-in person's account. */
export interface SignInMethodsResponse {
  /** False for an account opened through a provider that never chose a password. */
  readonly passwordSet: boolean;
  readonly connected: readonly ConnectedSignIn[];
  /** Providers this deployment offers, connected or not. */
  readonly available: readonly ExternalProvider[];
}
