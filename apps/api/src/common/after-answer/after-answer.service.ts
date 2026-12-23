import { Injectable, Logger } from '@nestjs/common';

/**
 * Work an answer does not wait for, and a shutdown does.
 *
 * Once an order is committed the trader can be told. What is left — the audit
 * row, the notice for their phone, telling the other instances — does not
 * change the answer, and holding the answer for it made every trade feel as
 * slow as its paperwork.
 *
 * It is still part of the request, so it is counted. `stop` in `main.ts` waits
 * for it after the last response has left and before the database is taken
 * away; without that, a deploy would drop the audit rows of the trades that
 * were answered in its last few milliseconds.
 *
 * What may be left to this is decided by one question: if the process died
 * here, would anything the trader was told be untrue? The trade, its ledger
 * lines, its events, its outbox rows and its idempotency record are all
 * written *before* the answer, in one statement.
 */
@Injectable()
export class AfterAnswer {
  private readonly logger = new Logger(AfterAnswer.name);
  private readonly pending = new Set<Promise<void>>();

  /** Lets `work` finish on its own. A failure is logged here; there is nobody left to tell. */
  track(work: Promise<unknown>): void {
    const tracked: Promise<void> = work
      .then(
        () => undefined,
        (error: unknown) => {
          this.logger.error({ err: error }, 'Work left for after an answer failed');
        },
      )
      .finally(() => {
        this.pending.delete(tracked);
      });
    this.pending.add(tracked);
  }

  get size(): number {
    return this.pending.size;
  }

  /** Waits for everything outstanding, up to the deadline. Returns how much was left. */
  async settle(deadlineMs: number): Promise<number> {
    if (this.pending.size === 0) return 0;
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, deadlineMs);
    });
    // Work may leave more work behind it, so this looks again until none is left.
    const done = (async () => {
      while (this.pending.size > 0) await Promise.all(this.pending);
    })();
    await Promise.race([done, deadline]);
    clearTimeout(timer);
    return this.pending.size;
  }
}
