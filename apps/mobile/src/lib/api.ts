import { ApiClient } from '@tp/api-client';
import Constants from 'expo-constants';
import { TokenStore, type Tokens } from './token-store';
import { secureStore } from './secure-store';
import { apiRoot } from './api-root';

/**
 * Where this build talks to.
 *
 * From the Expo config rather than a constant, so a development build can point
 * at a laptop and a store build cannot. A missing value throws at startup:
 * a client that silently falls back to localhost looks like a network problem
 * to everyone who has to debug it.
 */
export function apiBaseUrl(): string {
  const configured = (Constants.expoConfig?.extra as { apiBaseUrl?: unknown } | undefined)
    ?.apiBaseUrl;
  if (typeof configured !== 'string' || configured.length === 0) {
    throw new Error(
      'expo.extra.apiBaseUrl is not set. Add it to app.json or pass EXPO_PUBLIC_API_URL.',
    );
  }
  return configured;
}

/** Re-exported: the parser lives beside the store, where it can be tested without a device. */
export { toTokens } from './token-store';

/**
 * The one client the app uses.
 *
 * Built once and shared, because `TokenStore` deduplicates concurrent refreshes
 * and a second store would defeat that — two stores means two refreshes, and
 * refresh tokens rotate.
 */
export function createApi(tokens: TokenStore): ApiClient {
  let cached: string | null = null;

  return new ApiClient({
    // The REST root, not the origin: see api-root.ts.
    baseUrl: apiRoot(apiBaseUrl()),
    // The store's token first: it is set the moment a sign-in or refresh
    // saves one. `cached` alone started empty and stayed so until a refresh.
    getAccessToken: () => tokens.peek() ?? cached,
    onTokenExpired: async () => {
      const renewed = await tokens.current();
      cached = renewed?.accessToken ?? null;
      return cached;
    },
    /**
     * No cookies.
     *
     * The web client sends `include` so its httpOnly refresh cookie reaches the
     * auth routes. A native app has no cookie jar worth trusting and holds its
     * refresh token in the keychain instead, so sending credentials here would
     * be noise at best.
     */
    credentials: 'omit',
  });
}

export const tokenStore = (
  refresh: (refreshToken: string) => Promise<Tokens>,
  onOver: () => void,
): TokenStore => new TokenStore(secureStore, refresh, undefined, onOver);

/** Longer than the server ever takes, and short of a phone holding every screen up. */
const ASK_MS = 15_000;

/**
 * One request outside the client, for the two that are about the session
 * itself: renewing it and ending it. The client renews a session that has run
 * out, and asking it to do either would have it call itself.
 */
export async function ask(
  path: string,
  body: unknown,
): Promise<{ readonly ok: boolean; readonly status: number; readonly answer: unknown }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ASK_MS);
  try {
    const response = await fetch(`${apiRoot(apiBaseUrl())}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    const answer: unknown = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, answer };
  } finally {
    clearTimeout(timer);
  }
}
