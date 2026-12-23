import { describe, expect, it, vi } from 'vitest';
import { FAVOURITES_KEY, Favourites } from './favourites';

function memory(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  return {
    kept,
    get: async (key: string) => kept.get(key) ?? null,
    set: async (key: string, value: string) => void kept.set(key, value),
    remove: async (key: string) => void kept.delete(key),
  };
}

describe('the instruments marked with a star', () => {
  it('keeps them in the order they were marked, across launches', async () => {
    const store = memory();
    const one = new Favourites(store);
    one.toggle('XAUUSD');
    one.toggle('EURUSD');
    one.toggle('BTCUSD');
    one.toggle('EURUSD');
    expect(one.list()).toEqual(['XAUUSD', 'BTCUSD']);

    const next = new Favourites(store);
    expect(next.list()).toEqual([]);
    await next.load();
    expect(next.list()).toEqual(['XAUUSD', 'BTCUSD']);
  });

  it('hands out the same list until it changes, and says when it does', () => {
    const one = new Favourites(memory());
    const heard = vi.fn();
    const stop = one.subscribe(heard);
    expect(one.list()).toBe(one.list());
    one.toggle('XAUUSD');
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    one.toggle('XAUUSD');
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('reads anything that is not a list of codes as none', async () => {
    for (const stored of ['', '{}', 'null', '[1,2]', '["a b", ""]', 'XAUUSD']) {
      const one = new Favourites(memory({ [FAVOURITES_KEY]: stored }));
      await one.load();
      expect(one.list(), stored).toEqual([]);
    }
    const mixed = new Favourites(memory({ [FAVOURITES_KEY]: '["XAUUSD",7,"XAUUSD","EURUSD"]' }));
    await mixed.load();
    expect(mixed.list()).toEqual(['XAUUSD', 'EURUSD']);
  });

  it('still marks when the store will not have it', async () => {
    const one = new Favourites({
      get: () => Promise.reject(new Error('locked')),
      set: () => Promise.reject(new Error('locked')),
      remove: () => Promise.reject(new Error('locked')),
    });
    await one.load();
    one.toggle('XAUUSD');
    expect(one.list()).toEqual(['XAUUSD']);
    await one.forget();
    expect(one.list()).toEqual([]);
  });

  it('forgets them at sign-out', async () => {
    const store = memory();
    const one = new Favourites(store);
    one.toggle('XAUUSD');
    await one.forget();
    expect(store.kept.size).toBe(0);
  });
});
