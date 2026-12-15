import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';
import { ExpiringCache } from './expiring-cache';

/** Every instance drops the named entry when it sees it here. */
export const CACHE_INVALIDATION_CHANNEL = 'cache:invalidate';

/**
 * Where the per-request caches are registered, and how a write reaches all of
 * them.
 *
 * A writer that changes something a cache holds calls `invalidate(name, key)`
 * after its write: the entry is dropped on this instance at once and on every
 * other one through Redis. A broadcast that fails is logged, not thrown — the
 * write already happened — and the cache's own time limit bounds how long
 * another instance can serve the old value.
 *
 * When the subscriber reconnects, messages sent while it was away are lost, so
 * every registered cache is cleared.
 */
@Injectable()
export class CacheInvalidationService implements OnModuleInit {
  private readonly logger = new Logger(CacheInvalidationService.name);
  private readonly caches = new Map<string, ExpiringCache<unknown>>();
  /** This instance, so it can skip its own echo. */
  private readonly origin = randomUUID();

  constructor(@Inject(RedisService) private readonly redis: RedisService) {}

  /** The cache called `name`, created on first use. */
  cache<V>(name: string, ttlMs: number): ExpiringCache<V> {
    let cache = this.caches.get(name);
    if (cache === undefined) {
      cache = new ExpiringCache<unknown>(name, ttlMs);
      this.caches.set(name, cache);
    }
    return cache as ExpiringCache<V>;
  }

  async onModuleInit(): Promise<void> {
    await this.redis.subscriber.subscribe(CACHE_INVALIDATION_CHANNEL);
    this.redis.subscriber.on('message', (channel: string, raw: string) => {
      if (channel !== CACHE_INVALIDATION_CHANNEL) return;
      try {
        const message = JSON.parse(raw) as { name?: string; key?: string; origin?: string };
        if (message.origin === this.origin || typeof message.name !== 'string') return;
        const cache = this.caches.get(message.name);
        if (cache === undefined) return;
        if (typeof message.key === 'string') cache.delete(message.key);
        else cache.clear();
      } catch {
        this.logger.warn('Ignored an unreadable cache-invalidation message');
      }
    });
    this.redis.subscriber.on('ready', () => {
      for (const cache of this.caches.values()) cache.clear();
    });
  }

  /** Drops `key` (or the whole cache) here and on every other instance. */
  async invalidate(name: string, key?: string): Promise<void> {
    const cache = this.caches.get(name);
    if (key === undefined) cache?.clear();
    else cache?.delete(key);
    try {
      await this.redis.publisher.publish(
        CACHE_INVALIDATION_CHANNEL,
        JSON.stringify({ name, key, origin: this.origin }),
      );
    } catch (error) {
      this.logger.error(
        `Change saved but not broadcast; other instances serve the cached ${name} until it expires: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
