import { describe, expect, it } from 'vitest';
import { groupByDay, heldFor, winRate, runningNet } from './history-view';

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

describe('groupByDay', () => {
  const now = new Date(2026, 11, 1, 15);
  const trades = [
    { id: 'a', netPnl: '10.10', entryTime: at(2026, 12, 1, 9), exitTime: at(2026, 12, 1, 10) },
    { id: 'b', netPnl: '-0.20', entryTime: at(2026, 12, 1, 9), exitTime: at(2026, 12, 1, 14) },
    { id: 'c', netPnl: '0.1', entryTime: at(2026, 11, 30), exitTime: at(2026, 11, 30) },
    { id: 'd', netPnl: '0.2', entryTime: at(2026, 11, 20), exitTime: at(2026, 11, 20) },
  ];

  it('groups by the day of closing, newest first, with an exact net per day', () => {
    const days = groupByDay(trades, now);
    expect(days.map((d) => [d.when, d.net, d.trades.map((t) => t.id)])).toEqual([
      ['today', '9.90', ['b', 'a']],
      ['yesterday', '0.10', ['c']],
      ['earlier', '0.20', ['d']],
    ]);
  });

  it('adds as decimals: 0.1 + 0.2 is 0.30, not 0.30000000000000004', () => {
    const days = groupByDay(
      [
        { id: 'x', netPnl: '0.1', entryTime: at(2026, 12, 1), exitTime: at(2026, 12, 1, 10) },
        { id: 'y', netPnl: '0.2', entryTime: at(2026, 12, 1), exitTime: at(2026, 12, 1, 11) },
      ],
      now,
    );
    expect(days[0]?.net).toBe('0.30');
  });
});

describe('heldFor', () => {
  const start = '2026-12-01T10:00:00.000Z';
  it('uses the two largest units', () => {
    expect(heldFor(start, '2026-12-01T10:00:45.000Z')).toBe('45s');
    expect(heldFor(start, '2026-12-01T10:12:00.000Z')).toBe('12m');
    expect(heldFor(start, '2026-12-01T12:14:00.000Z')).toBe('2h 14m');
    expect(heldFor(start, '2026-12-01T13:00:00.000Z')).toBe('3h');
    expect(heldFor(start, '2026-12-04T14:00:00.000Z')).toBe('3d 4h');
  });
});

describe('winRate', () => {
  it('is a whole percentage of decided trades, or nothing', () => {
    expect(winRate(13, 8)).toBe(62);
    expect(winRate(0, 0)).toBeNull();
  });
});

describe('the result building up', () => {
  const trade = (id: string, netPnl: string, exitTime: string) => ({
    id,
    netPnl,
    exitTime,
    entryTime: exitTime,
  });

  it('starts from nothing and ends at the sum, oldest first', () => {
    expect(
      runningNet([
        trade('c', '-0.30', '2026-12-03T10:00:00Z'),
        trade('a', '0.10', '2026-12-01T10:00:00Z'),
        trade('b', '0.20', '2026-12-02T10:00:00Z'),
      ]),
    ).toEqual([0, 0.1, 0.3, 0]);
  });

  it('is a single point with no trades', () => {
    expect(runningNet([])).toEqual([0]);
  });
});
