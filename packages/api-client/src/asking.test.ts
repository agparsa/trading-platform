import { DomainError, TradingErrorCode } from '@tp/shared-types';
import { describe, expect, it } from 'vitest';
import { Asking, mayHaveHappened } from './asking';

const LOST = new DomainError(TradingErrorCode.SERVICE_UNAVAILABLE, 'The request timed out');
const REFUSED = new DomainError(TradingErrorCode.INSUFFICIENT_MARGIN, 'Not that much');
const BUY = ['open', { symbol: 'XAUUSD', side: 'BUY', volume: '0.10' }];

const make = (holdForMs = 60_000) => {
  let made = 0;
  const clock = { at: 1_000_000 };
  const asking = new Asking({
    holdForMs,
    newKey: () => `key-${(made += 1)}`,
    now: () => clock.at,
  });
  return { asking, clock };
};

/** What was sent, by key, and what came back: `fail` once per entry, then a yes. */
const server = (...fail: unknown[]) => {
  const keys: string[] = [];
  return {
    keys,
    send: async (key: string) => {
      keys.push(key);
      const failure = fail.shift();
      if (failure !== undefined) throw failure;
      return key;
    },
  };
};

describe('the keys requests are sent under', () => {
  it('sends the same request under the same key when its answer was lost', async () => {
    const { asking } = make();
    const { keys, send } = server(LOST, LOST);
    await expect(asking.ask(BUY, send)).rejects.toBe(LOST);
    await expect(asking.ask(BUY, send)).rejects.toBe(LOST);
    await asking.ask(BUY, send);
    expect(keys).toEqual(['key-1', 'key-1', 'key-1']);
  });

  it('is a new asking once there was an answer: the same order again is a second order', async () => {
    const { asking } = make();
    const { keys, send } = server(undefined, REFUSED, LOST);
    await asking.ask(BUY, send);
    await expect(asking.ask(BUY, send)).rejects.toBe(REFUSED);
    await expect(asking.ask(BUY, send)).rejects.toBe(LOST);
    await asking.ask(BUY, send);
    await asking.ask(BUY, send);
    expect(keys).toEqual(['key-1', 'key-2', 'key-3', 'key-3', 'key-4']);
  });

  it('is two orders when it is pressed twice before the first is answered', async () => {
    const { asking } = make();
    const { keys, send } = server();
    await Promise.all([asking.ask(BUY, send), asking.ask(BUY, send)]);
    expect(keys).toEqual(['key-1', 'key-2']);
  });

  it('gives each of two lost orders its own key back', async () => {
    const { asking } = make();
    const { keys, send } = server(LOST, LOST);
    await Promise.allSettled([asking.ask(BUY, send), asking.ask(BUY, send)]);
    await asking.ask(BUY, send);
    await asking.ask(BUY, send);
    await asking.ask(BUY, send);
    expect(keys).toEqual(['key-1', 'key-2', 'key-1', 'key-2', 'key-3']);
  });

  /** The phone's stops: keyed by the level they were moved to, for a whole day. */
  it('moves a stop back to where it was', async () => {
    const { asking } = make();
    const { keys, send } = server();
    const to = (stopLoss: string) => ['levels', 'position-1', { stopLoss }];
    await asking.ask(to('4500'), send);
    await asking.ask(to('4510'), send);
    await asking.ask(to('4500'), send);
    expect(new Set(keys).size).toBe(3);
  });

  it('does not mistake one request for another', async () => {
    const { asking } = make();
    const { keys, send } = server(LOST);
    await expect(asking.ask(BUY, send)).rejects.toBe(LOST);
    await asking.ask(['open', { symbol: 'XAUUSD', side: 'BUY', volume: '0.20' }], send);
    await asking.ask(['close', { symbol: 'XAUUSD', side: 'BUY', volume: '0.10' }], send);
    expect(new Set(keys).size).toBe(3);
  });

  it('forgets a lost request after a while: much later it is a new decision', async () => {
    const { asking, clock } = make(60_000);
    const { keys, send } = server(LOST, LOST);
    await expect(asking.ask(BUY, send)).rejects.toBe(LOST);
    clock.at += 59_000;
    await expect(asking.ask(BUY, send)).rejects.toBe(LOST);
    clock.at += 61_000;
    await asking.ask(BUY, send);
    expect(keys).toEqual(['key-1', 'key-1', 'key-2']);
  });

  it('makes keys of its own where none are given', async () => {
    const { keys, send } = server();
    const asking = new Asking({ holdForMs: 1 });
    await asking.ask(BUY, send);
    await asking.ask(BUY, send);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).not.toBe(keys[0]);
  });
});

describe('whether a failed request may have been done', () => {
  it.each([
    ['a dropped connection', LOST, true],
    ['the server falling over', new DomainError(TradingErrorCode.INTERNAL_ERROR, ''), true],
    ['something that is not an answer at all', new TypeError('Network request failed'), true],
    ['one still in flight', new DomainError(TradingErrorCode.IDEMPOTENCY_KEY_CONFLICT, ''), true],
    [
      'one done whose result was not kept',
      new DomainError(TradingErrorCode.IDEMPOTENCY_RESULT_UNAVAILABLE, ''),
      true,
    ],
    ['a refusal', REFUSED, false],
    ['a closed market', new DomainError(TradingErrorCode.MARKET_CLOSED, ''), false],
  ])('%s', (_what, error, expected) => {
    expect(mayHaveHappened(error)).toBe(expected);
  });
});
