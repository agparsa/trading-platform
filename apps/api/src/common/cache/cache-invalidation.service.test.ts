import { describe, expect, it } from 'vitest';
import { CACHE_INVALIDATION_CHANNEL, CacheInvalidationService } from './cache-invalidation.service';

/** Two instances on one fake Redis: what one publishes, the other hears. */
function bus() {
  const listeners: Array<(channel: string, raw: string) => void> = [];
  const make = () =>
    ({
      publisher: {
        publish: async (channel: string, raw: string) => {
          for (const listen of listeners) listen(channel, raw);
          return 1;
        },
      },
      subscriber: {
        subscribe: async () => undefined,
        on: (event: string, handler: (channel: string, raw: string) => void) => {
          if (event === 'message') listeners.push(handler);
        },
      },
    }) as never;
  return { make };
}

describe('CacheInvalidationService', () => {
  it('drops the entry here and on every other instance', async () => {
    const { make } = bus();
    const a = new CacheInvalidationService(make());
    const b = new CacheInvalidationService(make());
    await a.onModuleInit();
    await b.onModuleInit();

    let reads = 0;
    const load = async () => ++reads;
    await a.cache<number>('auth.user', 60_000).get('t:u', load);
    await b.cache<number>('auth.user', 60_000).get('t:u', load);
    expect(reads).toBe(2);

    await a.invalidate('auth.user', 't:u');
    expect(await a.cache<number>('auth.user', 60_000).get('t:u', load)).toBe(3);
    expect(await b.cache<number>('auth.user', 60_000).get('t:u', load)).toBe(4);
  });

  it('keeps the write when the broadcast fails', async () => {
    const service = new CacheInvalidationService({
      publisher: { publish: () => Promise.reject(new Error('redis down')) },
      subscriber: { subscribe: async () => undefined, on: () => undefined },
    } as never);
    await service.cache<number>('x', 60_000).get('k', async () => 1);
    await expect(service.invalidate('x', 'k')).resolves.toBeUndefined();
    expect(await service.cache<number>('x', 60_000).get('k', async () => 2)).toBe(2);
    expect(CACHE_INVALIDATION_CHANNEL).toBe('cache:invalidate');
  });
});
