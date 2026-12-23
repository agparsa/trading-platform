import type { SecureStorePort } from './token-store';

const KEY = 'tp.farewell';
/** More sign-outs than this without once reaching the server is not a queue worth keeping. */
const MOST = 3;

/**
 * Telling the server that somebody signed out here.
 *
 * Signing out was the phone forgetting its tokens, and nothing else: the server
 * kept the session, listed it as open, and went on sending that person's fills
 * to a phone somebody else may be holding by now.
 *
 * Signing out does not wait for this and cannot fail because of it: a phone with
 * no signal signs out all the same. What could not be said is said at the next
 * chance, which is why it is written down first.
 */
export class Farewell {
  private saying: Promise<void> | null = null;

  constructor(
    private readonly storage: SecureStorePort,
    private readonly end: (refreshToken: string) => Promise<void>,
  ) {}

  async say(refreshToken: string): Promise<void> {
    const owed = [...(await this.owed()), refreshToken].slice(-MOST);
    await this.storage.set(KEY, JSON.stringify(owed));
    await this.settle();
  }

  /** Says whatever is still owed. One round at a time, and never throws. */
  settle(): Promise<void> {
    this.saying ??= this.round().finally(() => {
      this.saying = null;
    });
    return this.saying;
  }

  private async round(): Promise<void> {
    const owed = await this.owed();
    if (owed.length === 0) return;
    const said = new Set<string>();
    for (const token of owed) {
      try {
        await this.end(token);
        said.add(token);
      } catch {
        // No signal, or a server that is down. It is still written down.
      }
    }
    if (said.size === 0) return;
    // Read again: somebody may have signed out while this was being said.
    const left = (await this.owed()).filter((token) => !said.has(token));
    await (
      left.length === 0 ? this.storage.remove(KEY) : this.storage.set(KEY, JSON.stringify(left))
    ).catch(() => undefined);
  }

  private async owed(): Promise<readonly string[]> {
    try {
      const held: unknown = JSON.parse((await this.storage.get(KEY)) ?? '[]');
      return Array.isArray(held) ? held.filter((one) => typeof one === 'string') : [];
    } catch {
      return [];
    }
  }
}
