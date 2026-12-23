// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '@tp/api-client';
import { leaveFor, newVerifier, returnedWith, takeTrip } from './external-sign-in';

const digest = (secret: string) => createHash('sha256').update(secret).digest('base64url');

beforeEach(() => window.sessionStorage.clear());

describe('the secret a trip is made with', () => {
  it('is 32 random bytes, and the server is given its digest', async () => {
    const one = await newVerifier();
    const two = await newVerifier();
    expect(one.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(one.verifier).not.toBe(two.verifier);
    expect(one.challenge).toBe(digest(one.verifier));
  });
});

describe('leaving for a provider', () => {
  const assign = vi.fn();
  beforeEach(() => {
    assign.mockReset();
    vi.stubGlobal('location', { ...window.location, assign });
  });
  const apiAnswering = (url: string) => {
    const post = vi.fn().mockResolvedValue({ url });
    return { api: { post } as unknown as ApiClient, post };
  };

  it('sends the digest and never the secret, and keeps the secret in the tab', async () => {
    const { api, post } = apiAnswering('https://accounts.google.com/x');
    await leaveFor(api, 'google', 'sign-in');
    const [path, body] = post.mock.calls[0] as [string, Record<string, unknown>];
    expect(path).toBe('/auth/external/start');
    expect(Object.keys(body).sort()).toEqual(['challenge', 'client', 'provider']);
    expect(assign).toHaveBeenCalledWith('https://accounts.google.com/x');

    const trip = takeTrip();
    expect(trip).toMatchObject({ provider: 'google', purpose: 'sign-in' });
    expect(digest(trip!.verifier)).toBe(body['challenge']);
    expect(JSON.stringify(body)).not.toContain(trip!.verifier);
    // Used once.
    expect(takeTrip()).toBeNull();
  });

  it('sends the password with a connection only when there is one to send', async () => {
    const { api, post } = apiAnswering('https://x.example');
    await leaveFor(api, 'apple', 'connect');
    await leaveFor(api, 'apple', 'connect', 'the-password');
    expect(post.mock.calls.map(([path]) => path as string)).toEqual([
      '/auth/external/connect/start',
      '/auth/external/connect/start',
    ]);
    expect(post.mock.calls[0]![1]).not.toHaveProperty('password');
    expect(post.mock.calls[1]![1]).toMatchObject({ password: 'the-password' });
  });

  it('goes nowhere when the platform refuses', async () => {
    const api = { post: vi.fn().mockRejectedValue(new Error('no')) } as unknown as ApiClient;
    await expect(leaveFor(api, 'google', 'sign-in')).rejects.toThrow('no');
    expect(assign).not.toHaveBeenCalled();
    expect(takeTrip()).toBeNull();
  });
});

describe('coming back', () => {
  it('reads the ticket or the reason from the fragment', () => {
    expect(returnedWith('#ticket=abc')).toEqual({ kind: 'ticket', ticket: 'abc' });
    expect(returnedWith('#error=cancelled')).toEqual({ kind: 'error', reason: 'cancelled' });
    expect(returnedWith('#error=expired')).toEqual({ kind: 'error', reason: 'expired' });
    expect(returnedWith('#error=something-new')).toEqual({ kind: 'error', reason: 'failed' });
    expect(returnedWith('')).toBeNull();
    expect(returnedWith('#ticket=')).toBeNull();
  });

  it.each(['not json', '{}', '{"verifier":"v","provider":"myspace","purpose":"sign-in"}', '7'])(
    'is not in the middle of anything it did not write: %s',
    (raw) => {
      window.sessionStorage.setItem('tp.external', raw);
      expect(takeTrip()).toBeNull();
    },
  );
});
