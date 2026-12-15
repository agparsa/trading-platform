/**
 * A small read-through cache for values read on every request.
 *
 * Each entry lives at most `ttlMs`. That bound is the safety net, not the
 * mechanism: writers call `CacheInvalidationService.invalidate`, which drops
 * the entry here at once and on every other instance through Redis. The bound
 * is what holds if a broadcast is lost or a writer was missed — a value can be
 * stale for that long and no longer.
 *
 * Concurrent misses for one key share a single load, so a cold cache under
 * load does not send a burst of identical queries. A load that fails is not
 * cached; the next caller tries again.
 */
export class ExpiringCache<V> {
  private readonly entries = new Map<string, { value: V; at: number }>();
  private readonly loading = new Map<string, Promise<V>>();
  /** Bumped by every invalidation, so a load that started before it is not stored. */
  private generation = 0;

  constructor(
    readonly name: string,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  async get(key: string, load: () => Promise<V>): Promise<V> {
    const hit = this.entries.get(key);
    if (hit !== undefined && this.now() - hit.at < this.ttlMs) return hit.value;

    const pending = this.loading.get(key);
    if (pending !== undefined) return pending;

    const started = this.generation;
    const promise = load()
      .then((value) => {
        // An invalidation that arrived while this was loading may describe a
        // write the load did not see; the value is returned but not kept.
        if (this.generation === started) this.entries.set(key, { value, at: this.now() });
        return value;
      })
      .finally(() => {
        this.loading.delete(key);
      });
    this.loading.set(key, promise);
    return promise;
  }

  delete(key: string): void {
    this.generation += 1;
    this.entries.delete(key);
    // A load already on the wire may predate the write; later callers start afresh.
    this.loading.delete(key);
  }

  clear(): void {
    this.generation += 1;
    this.entries.clear();
    this.loading.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
