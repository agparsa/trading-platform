import { Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import type { ApiClient } from '@tp/api-client';
import type { ExternalProvider, ExternalStartResponse } from '@tp/shared-types';
import {
  RETURN_URL,
  rememberTrip,
  returnedFrom,
  urlSafe,
  verifierFrom,
  type PendingTrip,
} from './external-trip';
import { secureStore } from './secure-store';

/** The names are the companies' own and are not translated. */
export const PROVIDER_NAMES: Readonly<Record<ExternalProvider, string>> = {
  google: 'Google',
  apple: 'Apple',
  facebook: 'Facebook',
};

/**
 * Begins a trip to a provider and waits for the browser to close.
 *
 * On Android the address it comes back to is opened like any link into the app,
 * so the router shows `/auth/external` by itself and this answers `null`. An
 * iPhone hands the address to whoever opened the browser and to nobody else, so
 * there this answers what came back, for the caller to take to the same page.
 */
export async function leaveFor(
  api: ApiClient,
  provider: ExternalProvider,
  purpose: PendingTrip['purpose'],
  password?: string,
): Promise<{ ticket?: string; error?: string } | null> {
  const verifier = verifierFrom(Crypto.getRandomBytes(32));
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  });
  const asked = { provider, client: 'app' as const, challenge: urlSafe(digest) };
  const options = { idempotencyKey: Crypto.randomUUID() };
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
  await rememberTrip(secureStore, { verifier, provider, purpose });
  const closed = await WebBrowser.openAuthSessionAsync(url, RETURN_URL);
  return Platform.OS !== 'android' && closed.type === 'success' ? returnedFrom(closed.url) : null;
}
