import { DomainError, TradingErrorCode } from '@tp/shared-types';
import { isWorthRetrying, requestId } from './http';

/**
 * Whether a request may have been carried out although nothing came back to say so.
 *
 * It was sent and the connection dropped, it timed out, a proxy answered instead of
 * the platform, or the platform says it is still busy with it or has done it and
 * cannot say how it went. Every other failure is the platform having refused, and
 * then nothing happened.
 */
export function mayHaveHappened(error: unknown): boolean {
  if (isWorthRetrying(error)) return true;
  return (
    error instanceof DomainError &&
    (error.code === TradingErrorCode.IDEMPOTENCY_KEY_CONFLICT ||
      error.code === TradingErrorCode.IDEMPOTENCY_RESULT_UNAVAILABLE)
  );
}

export interface AskingOptions {
  /**
   * How long a request whose answer was lost is remembered. Long enough to press
   * again; not so long that a new decision, made much later and looking the same,
   * is answered with the old one.
   */
  readonly holdForMs: number;
  readonly newKey?: () => string;
  readonly now?: () => number;
}

/**
 * The keys requests that change something are sent under.
 *
 * The platform answers a key it has seen with what it answered before, which is
 * what makes a retry safe, and leaves a client two ways to go wrong. A new key at
 * every press turns a retry into a second order: the first may have been filled and
 * its answer lost, and the person who presses again cannot know. A key made from
 * what is asked is worse the other way: a stop moved to 4500, to 4510 and back to
 * 4500 asks the first question again, and is told "done" by an answer from an hour
 * ago while the stop stays at 4510.
 *
 * So every asking has a key of its own, and one whose answer never came keeps it:
 * the same request, sent again soon, is the same asking. Two presses in a row are
 * still two orders, because the first one's answer is on its way and not lost.
 */
export class Asking {
  private readonly lost = new Map<string, Array<{ readonly key: string; readonly at: number }>>();
  private readonly newKey: () => string;
  private readonly now: () => number;
  private readonly holdForMs: number;

  constructor(options: AskingOptions) {
    this.holdForMs = options.holdForMs;
    this.newKey = options.newKey ?? (() => requestId());
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * The key to send this under. `request` is everything that says what is asked,
   * the kind of request included.
   */
  begin(request: unknown): string {
    const of = JSON.stringify(request);
    const since = this.now() - this.holdForMs;
    const waiting = (this.lost.get(of) ?? []).filter((one) => one.at > since);
    const [oldest, ...rest] = waiting;
    if (rest.length === 0) this.lost.delete(of);
    else this.lost.set(of, rest);
    return oldest?.key ?? this.newKey();
  }

  /** It failed. Remembered only if it may have been done all the same. */
  failed(request: unknown, key: string, error: unknown): void {
    if (!mayHaveHappened(error)) return;
    const of = JSON.stringify(request);
    this.lost.set(of, [...(this.lost.get(of) ?? []), { key, at: this.now() }]);
  }

  /** Sends a request under the key that is right for it. */
  async ask<T>(request: unknown, send: (key: string) => Promise<T>): Promise<T> {
    const key = this.begin(request);
    try {
      return await send(key);
    } catch (error) {
      this.failed(request, key, error);
      throw error;
    }
  }
}
