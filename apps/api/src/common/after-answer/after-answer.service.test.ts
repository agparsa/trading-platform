import { describe, expect, it, vi } from 'vitest';
import { AfterAnswer } from './after-answer.service';

const later = (ms: number, fn: () => void = () => undefined): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(() => {
      fn();
      resolve();
    }, ms);
  });

describe('AfterAnswer', () => {
  it('waits, on the way down, for what an answer did not wait for', async () => {
    const after = new AfterAnswer();
    let written = false;
    after.track(
      later(20, () => {
        written = true;
      }),
    );
    expect(after.size).toBe(1);
    expect(written).toBe(false);

    expect(await after.settle(1_000)).toBe(0);
    expect(written).toBe(true);
    expect(after.size).toBe(0);
  });

  it('waits for work that work left behind', async () => {
    const after = new AfterAnswer();
    let second = false;
    after.track(
      later(5).then(() => {
        after.track(
          later(10, () => {
            second = true;
          }),
        );
      }),
    );
    expect(await after.settle(1_000)).toBe(0);
    expect(second).toBe(true);
  });

  it('gives up at the deadline and says how much it left', async () => {
    const after = new AfterAnswer();
    after.track(new Promise(() => undefined));
    expect(await after.settle(10)).toBe(1);
  });

  it('logs a failure instead of leaving an unhandled rejection', async () => {
    const after = new AfterAnswer();
    const logged = vi
      .spyOn((after as unknown as { logger: { error: () => void } }).logger, 'error')
      .mockImplementation(() => undefined);
    after.track(Promise.reject(new Error('the audit table is gone')));
    expect(await after.settle(1_000)).toBe(0);
    expect(logged).toHaveBeenCalledOnce();
  });

  it('answers at once when there is nothing outstanding', async () => {
    expect(await new AfterAnswer().settle(60_000)).toBe(0);
  });
});
