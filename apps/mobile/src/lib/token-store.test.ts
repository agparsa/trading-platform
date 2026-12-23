import { describe, expect, it, vi } from 'vitest';
import {
  REFRESH_MARGIN_MS,
  SessionOver,
  TokenStore,
  saysSessionIsOver,
  toTokens,
  type SecureStorePort,
  type Tokens,
} from './token-store';

class MemoryStore implements SecureStorePort {
  readonly values = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async remove(key: string): Promise<void> {
    this.values.delete(key);
  }
}

const tokens = (expiresAt: number, suffix = '1'): Tokens => ({
  accessToken: `access-${suffix}`,
  refreshToken: `refresh-${suffix}`,
  accessTokenExpiresAt: expiresAt,
});

const NOW = 1_800_000_000_000;

describe('holding the session', () => {
  it('returns nothing when signed out', async () => {
    const store = new TokenStore(new MemoryStore(), async () => tokens(NOW));
    expect(await store.current()).toBeNull();
  });

  it('returns a token that is still good without refreshing', async () => {
    const refresh = vi.fn(async () => tokens(NOW + 900_000, '2'));
    const store = new TokenStore(new MemoryStore(), refresh, () => NOW);
    await store.save(tokens(NOW + 900_000));

    expect((await store.current())?.accessToken).toBe('access-1');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes before the token actually expires', async () => {
    const refresh = vi.fn(async () => tokens(NOW + 900_000, '2'));
    const store = new TokenStore(new MemoryStore(), refresh, () => NOW);
    // Still valid, but inside the margin. Waiting for real expiry means a 401
    // on whatever the trader was doing — most likely closing a position.
    await store.save(tokens(NOW + REFRESH_MARGIN_MS - 1_000));

    expect((await store.current())?.accessToken).toBe('access-2');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes exactly once when five screens ask at the same moment', async () => {
    /**
     * The deferred is created up front, not inside the executor.
     *
     * `current()` awaits before it ever calls `refresh`, so a resolver captured
     * from inside the promise body is still undefined when the test tries to
     * use it — which hangs rather than fails, and takes twenty seconds to say
     * so. Learned the slow way.
     */
    let resolveRefresh!: (value: Tokens) => void;
    const pending = new Promise<Tokens>((resolve) => {
      resolveRefresh = resolve;
    });
    const refresh = vi.fn(() => pending);
    const store = new TokenStore(new MemoryStore(), refresh, () => NOW);
    await store.save(tokens(NOW - 1));

    const all = Promise.all([
      store.current(),
      store.current(),
      store.current(),
      store.current(),
      store.current(),
    ]);
    resolveRefresh(tokens(NOW + 900_000, '2'));
    const results = await all;

    /**
     * The most important assertion in this file.
     *
     * Refresh tokens rotate. Five concurrent refreshes means four of them
     * present a token the server has already invalidated, which reads as replay
     * and logs the trader out — during the one moment they most wanted to be
     * signed in.
     */
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(results.every((result) => result?.accessToken === 'access-2')).toBe(true);
  });

  it('signs out when the server says the session is over, and says so once', async () => {
    const storage = new MemoryStore();
    const over = vi.fn();
    const store = new TokenStore(
      storage,
      async () => {
        throw new SessionOver();
      },
      () => NOW,
      over,
    );
    await store.save(tokens(NOW - 1));

    expect(await Promise.all([store.current(), store.current()])).toEqual([null, null]);
    // Cleared, not merely reported. Leaving the tokens in place means the app
    // retries forever against a session that is over.
    expect(storage.values.size).toBe(0);
    expect(over).toHaveBeenCalledTimes(1);
  });

  it('keeps the session when there was no answer, and renews it at the next chance', async () => {
    const storage = new MemoryStore();
    const over = vi.fn();
    let signal = false;
    const store = new TokenStore(
      storage,
      async () => {
        if (!signal) throw new TypeError('Network request failed');
        return tokens(NOW + 900_000, '2');
      },
      () => NOW,
      over,
    );
    await store.save(tokens(NOW - 1));

    // Out of date and not renewed: nothing to send, and nothing lost.
    expect(await store.current()).toBeNull();
    expect((await store.load())?.refreshToken).toBe('refresh-1');
    expect(storage.values.size).toBe(3);
    expect(over).not.toHaveBeenCalled();

    signal = true;
    expect((await store.current())?.accessToken).toBe('access-2');
  });

  it('uses what is left of a token it could not renew', async () => {
    const store = new TokenStore(
      new MemoryStore(),
      async () => {
        throw new TypeError('Network request failed');
      },
      () => NOW,
    );
    // Inside the margin that asks for a new one, and still good for ten seconds.
    await store.save(tokens(NOW + 10_000));
    expect((await store.current())?.accessToken).toBe('access-1');
  });

  it('treats a corrupt expiry as expired rather than as forever', async () => {
    const storage = new MemoryStore();
    await storage.set('tp.access', 'access-1');
    await storage.set('tp.refresh', 'refresh-1');
    await storage.set('tp.access.expiry', 'not-a-number');

    const refresh = vi.fn(async () => tokens(NOW + 900_000, '2'));
    const store = new TokenStore(storage, refresh, () => NOW);

    expect((await store.current())?.accessToken).toBe('access-2');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('forgets everything on sign-out', async () => {
    const storage = new MemoryStore();
    const store = new TokenStore(
      storage,
      async () => tokens(NOW),
      () => NOW,
    );
    await store.save(tokens(NOW + 900_000));
    await store.clear();

    expect(storage.values.size).toBe(0);
    expect(await store.current()).toBeNull();
  });

  it('does not bring back a session signed out of while it was being renewed', async () => {
    const storage = new MemoryStore();
    let answer: (value: Tokens) => void = () => undefined;
    const store = new TokenStore(
      storage,
      () =>
        new Promise<Tokens>((resolve) => {
          answer = resolve;
        }),
      () => NOW,
    );
    await store.save(tokens(NOW - 1));
    const renewing = store.current();
    await vi.waitFor(() => expect(answer.length).toBe(1));

    await store.clear();
    answer(tokens(NOW + 900_000, '2'));
    expect(await renewing).toBeNull();
    expect(storage.values.size).toBe(0);
  });

  it('does not end the next person’s session with an answer about the last one’s', async () => {
    const storage = new MemoryStore();
    const over = vi.fn();
    let refuse: () => void = () => undefined;
    const store = new TokenStore(
      storage,
      () =>
        new Promise<Tokens>((_resolve, reject) => {
          refuse = () => reject(new SessionOver());
        }),
      () => NOW,
      over,
    );
    await store.save(tokens(NOW - 1));
    const renewing = store.current();
    await new Promise((resolve) => setTimeout(resolve, 0));

    await store.save(tokens(NOW + 900_000, 'next'));
    refuse();
    // The session held now is the one answered with.
    expect((await renewing)?.accessToken).toBe('access-next');
    expect(over).not.toHaveBeenCalled();
    expect(storage.values.get('tp.refresh')).toBe('refresh-next');
  });

  it('can refresh again after an earlier refresh finished', async () => {
    let issued = 1;
    const refresh = vi.fn(async () => tokens(NOW + 1_000, String(++issued)));
    let current = NOW;
    const store = new TokenStore(new MemoryStore(), refresh, () => current);
    await store.save(tokens(NOW - 1));

    expect((await store.current())?.accessToken).toBe('access-2');
    current = NOW + 2_000;
    // The in-flight guard must clear itself, or the session freezes on the
    // first token it ever refreshed.
    expect((await store.current())?.accessToken).toBe('access-3');
  });
});

describe('whether a refused refresh ends the session', () => {
  it('is what the platform says in its own envelope', () => {
    for (const code of ['UNAUTHENTICATED', 'TOKEN_EXPIRED', 'FORBIDDEN']) {
      expect(saysSessionIsOver({ ok: false, error: { code, message: 'x' } }), code).toBe(true);
    }
  });

  it('is not a server that is busy, down, or somebody else’s page', () => {
    for (const code of ['RATE_LIMITED', 'INTERNAL_ERROR', 'SERVICE_UNAVAILABLE']) {
      expect(saysSessionIsOver({ ok: false, error: { code, message: 'x' } }), code).toBe(false);
    }
    // A content network's own 403 is a page, not an envelope.
    for (const other of [null, undefined, '<html>', {}, { error: 'forbidden' }, { error: null }]) {
      expect(saysSessionIsOver(other)).toBe(false);
    }
  });
});

/**
 * The parser is typed by the API's own contract now. It was typed by a guess —
 * `refreshToken` in every body and `expiresInSeconds` — so every sign-in on
 * the phone stored `undefined` in the keychain and the app could not sign in.
 */
describe('toTokens, against what the API actually sends', () => {
  it('reads a native sign-in: expiresIn in seconds, the refresh token in the body', () => {
    const tokens = toTokens({ accessToken: 'a', expiresIn: 900, refreshToken: 'r' }, 1_000);
    expect(tokens).toEqual({ accessToken: 'a', refreshToken: 'r', accessTokenExpiresAt: 901_000 });
  });

  it('refuses a response with no refresh token instead of storing undefined', () => {
    expect(() => toTokens({ accessToken: 'a', expiresIn: 900 }, 1_000)).toThrow(/refresh token/);
  });

  it('hands out the saved access token at once, expired or not', async () => {
    const store = new TokenStore(
      new MemoryStore(),
      async () => {
        throw new Error('no refresh');
      },
      () => 10_000,
    );
    expect(store.peek()).toBeNull();
    await store.save({ accessToken: 'a1', refreshToken: 'r1', accessTokenExpiresAt: 1 });
    // Expired, and still sent: the server's TOKEN_EXPIRED is what triggers a refresh.
    expect(store.peek()).toBe('a1');
    await store.clear();
    expect(store.peek()).toBeNull();
  });
});
