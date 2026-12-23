import { isExternalProvider, type ExternalProvider } from '@tp/shared-types';
import type { SecureStorePort } from './token-store';

/**
 * This phone's half of signing in with Google, Apple or Facebook.
 *
 * The provider's page is a page in a browser, never one inside the app: that is
 * what lets somebody see whose address they are typing a password into, and use
 * the sign-in their phone already has. It comes back to the app with a ticket,
 * and what makes that ticket worth something is a secret this phone kept — the
 * server was given only its digest. Another app that claimed the same return
 * address would hold a ticket it cannot use. See docs/external-sign-in.md.
 *
 * Kept in the keychain rather than in memory: Android may put the app away
 * while the browser is in front, and the person comes back to a new process.
 */
export interface PendingTrip {
  readonly verifier: string;
  readonly provider: ExternalProvider;
  /** Signing in, or connecting a provider to the account already signed in. */
  readonly purpose: 'sign-in' | 'connect';
}

/** What the platform puts on the end of this, and where the route for it lives. */
export const RETURN_URL = 'tradingplatform://auth/external';

const KEY = 'tp.external';

export function rememberTrip(storage: SecureStorePort, trip: PendingTrip): Promise<void> {
  return storage.set(KEY, JSON.stringify(trip));
}

/** What this phone was in the middle of, taken so that it is used once. */
export async function takeTrip(storage: SecureStorePort): Promise<PendingTrip | null> {
  const raw = await storage.get(KEY).catch(() => null);
  await storage.remove(KEY).catch(() => undefined);
  if (raw === null) return null;
  try {
    const held = JSON.parse(raw) as Partial<PendingTrip> | null;
    return held !== null &&
      typeof held.verifier === 'string' &&
      isExternalProvider(held.provider) &&
      (held.purpose === 'sign-in' || held.purpose === 'connect')
      ? { verifier: held.verifier, provider: held.provider, purpose: held.purpose }
      : null;
  } catch {
    return null;
  }
}

/** What came back on the end of the address, or `null` for one opened by hand. */
export type Returned =
  | { readonly kind: 'ticket'; readonly ticket: string }
  | { readonly kind: 'error'; readonly reason: 'cancelled' | 'failed' | 'expired' };

/** As the router hands them over: a repeated name arrives as a list. */
export function returnedWith(given: {
  readonly ticket?: string | readonly string[];
  readonly error?: string | readonly string[];
}): Returned | null {
  const one = (value: string | readonly string[] | undefined) =>
    typeof value === 'string' ? value : value?.[0];
  const ticket = one(given.ticket);
  if (ticket !== undefined && ticket !== '') return { kind: 'ticket', ticket };
  const reason = one(given.error);
  if (reason === undefined) return null;
  return {
    kind: 'error',
    reason: reason === 'cancelled' || reason === 'expired' ? reason : 'failed',
  };
}

/** The same, from the whole address: what an iPhone's browser hands straight to the app. */
export function returnedFrom(url: string): { ticket?: string; error?: string } {
  const query = url.slice(url.indexOf('?') + 1);
  const found: { ticket?: string; error?: string } = {};
  if (query === url) return found;
  for (const pair of (query.split('#')[0] ?? '').split('&')) {
    const [name, value = ''] = pair.split('=');
    if (name === 'ticket' || name === 'error') found[name] = decodeURIComponent(value);
  }
  return found;
}

/** Base64 as an address can carry it. */
export function urlSafe(base64: string): string {
  return base64.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** Thirty-two random bytes, written in letters a verifier may have. */
export function verifierFrom(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
