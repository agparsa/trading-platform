import { describe, expect, it } from 'vitest';
import {
  dayOf,
  heldText,
  monthWeeks,
  resultsByDay,
  resultsBySymbol,
  shiftMonth,
  summarise,
} from './trade-results';

const trade = (symbol: string, netPnl: string, exitTime: string, held = 60) => ({
  symbol,
  netPnl,
  exitTime,
  entryTime: new Date(Date.parse(exitTime) - held * 60_000).toISOString(),
});

const TRADES = [
  trade('XAUUSD', '0.10', '2026-12-21T23:30:00.000Z', 10),
  trade('XAUUSD', '0.20', '2026-12-21T09:00:00.000Z', 200),
  trade('BTCUSD', '-50.00', '2026-12-20T09:00:00.000Z', 30),
];

describe('what closed trades add up to', () => {
  it('sums a day as decimals, so 0.10 and 0.20 are 0.30', () => {
    expect(resultsByDay(TRADES, 'UTC').get('2026-12-21')).toEqual({
      net: '0.30',
      trades: 2,
      won: 2,
      lost: 0,
    });
  });

  it("puts a trade on the day it closed in the server's zone, not in UTC", () => {
    expect(dayOf('2026-12-21T23:30:00.000Z', 'Europe/Athens')).toBe('2026-12-22');
    expect(resultsByDay(TRADES, 'Europe/Athens').get('2026-12-22')?.net).toBe('0.10');
  });

  it('ranks instruments from the largest gain to the largest loss', () => {
    expect(resultsBySymbol(TRADES).map((row) => [row.symbol, row.net])).toEqual([
      ['XAUUSD', '0.30'],
      ['BTCUSD', '-50.00'],
    ]);
  });

  it('gives the best, the worst, the median hold and the running total in time order', () => {
    const all = summarise(TRADES);
    expect(all).toMatchObject({ net: '-49.70', best: '0.20', worst: '-50.00', heldMinutes: 30 });
    expect(all.running).toEqual([-50, -49.8, -49.7]);
  });

  it('says nothing about nothing', () => {
    expect(summarise([])).toMatchObject({ net: '0.00', best: null, worst: null, running: [] });
  });
});

describe('a month on a calendar', () => {
  it('starts on Monday and leaves the neighbours blank', () => {
    const weeks = monthWeeks('2026-12');
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    expect(weeks.at(-1)?.slice(3)).toEqual(['2026-12-31', null, null, null]);
    expect(monthWeeks('2026-02').flat().filter(Boolean)).toHaveLength(28);
  });

  it('steps across a year', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });
});

describe('how long a position was held', () => {
  it('uses two units at most', () => {
    expect([null, 0.4, 42, 60, 200, 3000, 2880].map(heldText)).toEqual([
      '—',
      '<1m',
      '42m',
      '1h',
      '3h 20m',
      '2d 2h',
      '2d',
    ]);
  });
});
