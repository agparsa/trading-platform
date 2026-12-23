import type { ApiClient } from '@tp/api-client';
import {
  isExternalProvider,
  type ExternalProvider,
  type ExternalStartResponse,
} from '@tp/shared-types';

/**
 * This tab's half of signing in with Google, Apple or Facebook.
 *
 * The trip leaves the page: the browser goes to the provider and comes back to
 * `/login/external` with a ticket. What makes that ticket worth something is a
 * secret this tab kept — the server was given only its digest — so a link
 * somebody is sent, carrying a ticket of the sender's own, opens nothing here.
 * See docs/external-sign-in.md.
 *
 * Kept in `sessionStorage`: it has to outlive the navigation, and to die with
 * the tab. It is not a credential. Without the ticket, which only the provider's
 * answer produces, it proves nothing.
 */
export interface PendingTrip {
  readonly verifier: string;
  readonly provider: ExternalProvider;
  /** Signing in, or connecting a provider to the account already signed in. */
  readonly purpose: 'sign-in' | 'connect';
}

const KEY = 'tp.external';

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

/** A secret for one trip, and the digest of it the server is given. */
export async function newVerifier(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

/**
 * Begins a trip and leaves. Returns only if it could not: the page is on its
 * way to the provider otherwise.
 */
export async function leaveFor(
  api: ApiClient,
  provider: ExternalProvider,
  purpose: PendingTrip['purpose'],
  password?: string,
): Promise<void> {
  const { verifier, challenge } = await newVerifier();
  const asked = { provider, client: 'web' as const, challenge };
  const options = { idempotencyKey: crypto.randomUUID() };
  const { url } =
    purpose === 'sign-in'
      ? await api.post<ExternalStartResponse>('/auth/external/start', asked, options)
      : await api.post<ExternalStartResponse>(
          '/auth/external/connect/start',
          { ...asked, ...(password === undefined ? {} : { password }) },
          options,
        );
  // Before leaving, and allowed to fail: coming back without it would be a
  // sign-in that cannot be finished, found out only after the whole trip.
  window.sessionStorage.setItem(
    KEY,
    JSON.stringify({ verifier, provider, purpose } satisfies PendingTrip),
  );
  window.location.assign(url);
}

/** What this tab was in the middle of, taken so that it is used once. */
export function takeTrip(): PendingTrip | null {
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
  } catch {
    return null;
  }
  try {
    const held = JSON.parse(raw ?? 'null') as Partial<PendingTrip> | null;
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

/** What the platform put on the end of the address, or `null` for a page opened by hand. */
export type Returned =
  | { readonly kind: 'ticket'; readonly ticket: string }
  | { readonly kind: 'error'; readonly reason: 'cancelled' | 'failed' | 'expired' };

export function returnedWith(fragment: string): Returned | null {
  const given = new URLSearchParams(fragment.replace(/^#/, ''));
  const ticket = given.get('ticket');
  if (ticket !== null && ticket !== '') return { kind: 'ticket', ticket };
  const reason = given.get('error');
  if (reason === null) return null;
  return {
    kind: 'error',
    reason: reason === 'cancelled' || reason === 'expired' ? reason : 'failed',
  };
}
