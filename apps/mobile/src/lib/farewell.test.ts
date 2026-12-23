import { describe, expect, it, vi } from 'vitest';
import { Farewell } from './farewell';
import type { SecureStorePort } from './token-store';

function keychain(): SecureStorePort & { held: Map<string, string> } {
  const held = new Map<string, string>();
  return {
    held,
    get: async (key) => held.get(key) ?? null,
    set: async (key, value) => void held.set(key, value),
    remove: async (key) => void held.delete(key),
  };
}

describe('telling the server somebody signed out', () => {
  it('says it once, and keeps nothing', async () => {
    const storage = keychain();
    const end = vi.fn(async () => undefined);
    const farewell = new Farewell(storage, end);
    await farewell.say('refresh-1');
    await farewell.settle();
    expect(end.mock.calls).toEqual([['refresh-1']]);
    expect(storage.held.size).toBe(0);
  });

  it('writes it down when there is no signal, and says it at the next chance', async () => {
    const storage = keychain();
    let reachable = false;
    const said: string[] = [];
    const end = async (token: string) => {
      if (!reachable) throw new Error('offline');
      said.push(token);
    };
    // Does not throw: signing out cannot fail because of this.
    await new Farewell(storage, end).say('refresh-1');
    expect(said).toEqual([]);

    // The next launch is a new process with the same keychain. Somebody else
    // signed in and out on this phone meanwhile, still without a signal.
    await new Farewell(storage, end).say('refresh-2');
    reachable = true;
    await new Farewell(storage, end).settle();
    expect(said).toEqual(['refresh-1', 'refresh-2']);
    expect(storage.held.size).toBe(0);
  });

  it('keeps only what was not said', async () => {
    const storage = keychain();
    const offline = new Farewell(storage, async () => Promise.reject(new Error('offline')));
    await offline.say('refresh-1');
    await offline.say('refresh-2');
    await new Farewell(storage, async (token) => {
      if (token === 'refresh-1') throw new Error('the server is down for this one');
    }).settle();
    const later: string[] = [];
    await new Farewell(storage, async (token) => void later.push(token)).settle();
    expect(later).toEqual(['refresh-1']);
  });

  it('does not lose a sign-out that happens while another is being said', async () => {
    const storage = keychain();
    const said: string[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const farewell = new Farewell(storage, async (token) => {
      if (token === 'refresh-1') await held;
      said.push(token);
    });
    const first = farewell.say('refresh-1');
    await vi.waitFor(() => expect(storage.held.size).toBe(1));
    const second = farewell.say('refresh-2');
    await new Promise((resolve) => setTimeout(resolve, 5));
    release();
    await Promise.all([first, second]);
    await farewell.settle();
    expect(said).toEqual(['refresh-1', 'refresh-2']);
    expect(storage.held.size).toBe(0);
  });

  it('starts again from a keychain that holds something unreadable', async () => {
    const storage = keychain();
    storage.held.set('tp.farewell', '{"not":"a list"}');
    const said: string[] = [];
    await new Farewell(storage, async (token) => void said.push(token)).say('refresh-1');
    expect(said).toEqual(['refresh-1']);
  });
});
