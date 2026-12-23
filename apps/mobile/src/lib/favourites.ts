import type { SecureStorePort } from './token-store';

export const FAVOURITES_KEY = 'tp.favourites';

/** Codes as the platform writes them; anything else in the store is not one. */
const CODE = /^[A-Z0-9._-]{2,32}$/;
/** The keychain is for small things, and a list of everything is no list of favourites. */
const MOST = 50;

/**
 * The instruments somebody marked with a star, kept on this phone, in the order
 * they were marked.
 *
 * A store that throws reads as "none": losing them is a nuisance, and an app that
 * will not open over them would be a fault. Signing out forgets them, so the next
 * person on this phone does not start from the last one's list; a session that
 * merely ran out does not, because it is the same person who comes back. The web
 * terminal keeps its own, in the browser.
 */
export class Favourites {
  private codes: readonly string[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(private readonly store: SecureStorePort) {}

  async load(): Promise<void> {
    try {
      this.set(read(await this.store.get(FAVOURITES_KEY)));
    } catch {
      // Nothing remembered: a nuisance, not a fault.
    }
  }

  /** The list itself, the same one until it changes, for `useSyncExternalStore`. */
  readonly list = (): readonly string[] => this.codes;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Marks an instrument, or takes the mark off. */
  toggle(code: string): void {
    if (!CODE.test(code)) return;
    this.set(
      this.codes.includes(code)
        ? this.codes.filter((one) => one !== code)
        : [...this.codes, code].slice(-MOST),
    );
    // Still marked on screen if the store refuses; only the memory of it is lost.
    void this.store.set(FAVOURITES_KEY, JSON.stringify(this.codes)).catch(() => undefined);
  }

  async forget(): Promise<void> {
    this.set([]);
    await this.store.remove(FAVOURITES_KEY).catch(() => undefined);
  }

  private set(next: readonly string[]): void {
    this.codes = next;
    for (const listener of this.listeners) listener();
  }
}

function read(stored: string | null): readonly string[] {
  if (stored === null) return [];
  try {
    const value: unknown = JSON.parse(stored);
    if (!Array.isArray(value)) return [];
    const codes = value.filter((one): one is string => typeof one === 'string' && CODE.test(one));
    return [...new Set(codes)].slice(0, MOST);
  } catch {
    return [];
  }
}
