import { describe, expect, it } from 'vitest';
import { ExpiringCache } from './expiring-cache';

describe('ExpiringCache', () => {
  it('serves a value until its time is up, then reads again', async () => {
    let now = 0;
    let reads = 0;
    const cache = new ExpiringCache<number>('t', 1_000, () => now);
    const load = async () => ++reads;
    expect(await cache.get('k', load)).toBe(1);
    now = 999;
    expect(await cache.get('k', load)).toBe(1);
    now = 1_000;
    expect(await cache.get('k', load)).toBe(2);
  });

  it('drops an entry the moment it is invalidated', async () => {
    let reads = 0;
    const cache = new ExpiringCache<number>('t', 60_000);
    await cache.get('k', async () => ++reads);
    cache.delete('k');
    expect(await cache.get('k', async () => ++reads)).toBe(2);
    cache.clear();
    expect(await cache.get('k', async () => ++reads)).toBe(3);
  });

  it('shares one load between concurrent misses', async () => {
    let reads = 0;
    const cache = new ExpiringCache<number>('t', 60_000);
    const load = async () => {
      reads += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return reads;
    };
    const values = await Promise.all([cache.get('k', load), cache.get('k', load)]);
    expect(values).toEqual([1, 1]);
    expect(reads).toBe(1);
  });

  it('does not keep a value loaded across an invalidation', async () => {
    let release: (value: number) => void = () => undefined;
    const cache = new ExpiringCache<number>('t', 60_000);
    const first = cache.get('k', () => new Promise<number>((resolve) => (release = resolve)));
    cache.delete('k');
    release(1);
    expect(await first).toBe(1);
    expect(await cache.get('k', async () => 2)).toBe(2);
  });

  it('does not keep a failed load', async () => {
    const cache = new ExpiringCache<number>('t', 60_000);
    await expect(cache.get('k', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await cache.get('k', async () => 7)).toBe(7);
  });
});
