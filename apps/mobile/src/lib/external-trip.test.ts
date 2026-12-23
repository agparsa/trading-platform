import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  rememberTrip,
  returnedFrom,
  returnedWith,
  takeTrip,
  urlSafe,
  verifierFrom,
  type PendingTrip,
} from './external-trip';
import type { SecureStorePort } from './token-store';

function keychain(
  initial: Record<string, string> = {},
): SecureStorePort & { held: Map<string, string> } {
  const held = new Map(Object.entries(initial));
  return {
    held,
    get: async (key) => held.get(key) ?? null,
    set: async (key, value) => void held.set(key, value),
    remove: async (key) => void held.delete(key),
  };
}

const trip: PendingTrip = { verifier: 'ab'.repeat(32), provider: 'google', purpose: 'sign-in' };

describe('a trip to a provider and back', () => {
  it('is remembered across the app being put away, and used once', async () => {
    const storage = keychain();
    await rememberTrip(storage, trip);
    expect(await takeTrip(storage)).toEqual(trip);
    expect(await takeTrip(storage)).toBeNull();
    expect(storage.held.size).toBe(0);
  });

  it.each([
    ['nothing', undefined],
    ['something that is not a trip', '{"verifier":7}'],
    ['a provider that does not exist', JSON.stringify({ ...trip, provider: 'myspace' })],
    ['a purpose that does not exist', JSON.stringify({ ...trip, purpose: 'transfer' })],
    ['something unreadable', 'not json'],
    ['a bare null', 'null'],
  ])('is not there when the keychain holds %s', async (_what, raw) => {
    const storage = keychain(raw === undefined ? {} : { 'tp.external': raw });
    expect(await takeTrip(storage)).toBeNull();
  });

  it('is not there when the keychain cannot be read', async () => {
    const storage: SecureStorePort = {
      get: async () => Promise.reject(new Error('locked')),
      set: async () => undefined,
      remove: async () => Promise.reject(new Error('locked')),
    };
    expect(await takeTrip(storage)).toBeNull();
  });

  it('reads what came back, however the phone hands it over', () => {
    expect(returnedWith({ ticket: 'abc' })).toEqual({ kind: 'ticket', ticket: 'abc' });
    expect(returnedWith({ ticket: ['abc', 'def'] })).toEqual({ kind: 'ticket', ticket: 'abc' });
    expect(returnedWith({ error: 'cancelled' })).toEqual({ kind: 'error', reason: 'cancelled' });
    expect(returnedWith({ error: 'expired' })).toEqual({ kind: 'error', reason: 'expired' });
    // Whatever a stranger put there is not repeated.
    expect(returnedWith({ error: 'your account was stolen' })).toEqual({
      kind: 'error',
      reason: 'failed',
    });
    expect(returnedWith({})).toBeNull();
    expect(returnedWith({ ticket: '' })).toBeNull();

    const back = 'tradingplatform://auth/external';
    expect(returnedFrom(`${back}?ticket=a-b_c`)).toEqual({ ticket: 'a-b_c' });
    expect(returnedFrom(`${back}?error=cancelled#`)).toEqual({ error: 'cancelled' });
    expect(returnedFrom(back)).toEqual({});
  });

  it('makes a verifier and a challenge the server will take', () => {
    const verifier = verifierFrom(Uint8Array.from({ length: 32 }, (_, index) => index * 8));
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    const digest = createHash('sha256').update(verifier).digest();
    expect(urlSafe(digest.toString('base64'))).toBe(digest.toString('base64url'));
  });
});
