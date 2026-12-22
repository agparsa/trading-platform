import { describe, expect, it } from 'vitest';
import type { ChartBar } from './datafeed';
import {
  cardPoints,
  cardWhen,
  groupThousands,
  splitSymbol,
  timeAgo,
  tradeCardLine,
  tradeCardWindow,
} from './trade-card';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const EXIT = Date.UTC(2026, 11, 19, 12);
const bars = (closes: readonly string[]): ChartBar[] =>
  closes.map((close, time) => ({ time, open: close, high: close, low: close, close, volume: '0' }));

describe("the bars behind a share card's line", () => {
  it('gives a trade of seconds some market around it', () => {
    expect(tradeCardWindow(EXIT - 6_000, EXIT)).toEqual({
      resolution: '1',
      fromMs: EXIT + MINUTE - 24 * MINUTE,
      toMs: EXIT + MINUTE,
    });
  });

  it('shows the whole of a long one at a timeframe that fits it', () => {
    expect(tradeCardWindow(EXIT - 72 * HOUR, EXIT)).toEqual({
      resolution: '60',
      fromMs: EXIT - 73 * HOUR,
      toMs: EXIT + HOUR,
    });
  });

  it('asks only for a timeframe that is served, and survives clocks out of order', () => {
    expect(tradeCardWindow(EXIT - HOUR, EXIT, ['15', '60']).resolution).toBe('15');
    const odd = tradeCardWindow(EXIT + HOUR, EXIT);
    expect(odd.fromMs).toBeLessThan(odd.toMs);
  });

  it('thins a long series and keeps both ends, dropping what is not a number', () => {
    const line = tradeCardLine(bars(Array.from({ length: 200 }, (_, i) => String(i))), 10);
    expect(line).toHaveLength(10);
    expect([line[0], line.at(-1)]).toEqual([0, 199]);
    expect(tradeCardLine(bars(['1', 'x', '2']))).toEqual([1, 2]);
  });

  it('scales into a box, flat across the middle, and nothing from nothing', () => {
    expect(cardPoints([1, 3, 2], 100, 50)).toEqual([
      { x: 0, y: 50 },
      { x: 50, y: 0 },
      { x: 100, y: 25 },
    ]);
    expect(cardPoints([5], 100, 50).map((point) => point.y)).toEqual([25, 25]);
    expect(cardPoints([], 100, 50)).toEqual([]);
  });
});

describe("a share card's words", () => {
  it('splits a pair and leaves anything else whole', () => {
    expect(splitSymbol('XAUUSD')).toEqual({ base: 'XAU', quote: 'USD' });
    expect(splitSymbol('US500')).toEqual({ base: 'US500', quote: '' });
  });

  it('groups thousands without touching a decimal', () => {
    expect(groupThousands('90000.12345')).toBe('90,000.12345');
    expect(groupThousands('1.10232')).toBe('1.10232');
  });

  it('says how long ago in the largest whole unit', () => {
    const ago = (ms: number) => timeAgo(new Date(EXIT - ms).toISOString(), EXIT);
    expect(ago(20_000)).toEqual({ unit: 'now', count: 0 });
    expect(ago(5 * MINUTE)).toEqual({ unit: 'minutes', count: 5 });
    expect(ago(26 * HOUR)).toEqual({ unit: 'days', count: 1 });
    expect(ago(65 * 24 * HOUR)).toEqual({ unit: 'months', count: 2 });
    expect(ago(800 * 24 * HOUR)).toEqual({ unit: 'years', count: 2 });
    expect(ago(-HOUR).unit).toBe('now');
  });

  it("writes the close on the reader's own clock", () => {
    expect(cardWhen(new Date(2026, 11, 9, 5, 6).toISOString())).toBe('12/09/2026 - 05:06');
    expect(cardWhen('nonsense')).toBe('—');
  });
});
