import { describe, expect, it } from 'vitest';
import { bookSymbols, filterBook, nextSort, pickBook, sortBook } from './book-view';

const rows = [
  { id: 'a', symbol: 'XAUUSD', floatingPnl: '12.40', openedAt: '2026-12-07T10:00:00Z' },
  { id: 'b', symbol: 'EURUSD', floatingPnl: '-3.10', openedAt: '2026-12-07T11:00:00Z' },
  { id: 'c', symbol: 'XAUUSD', floatingPnl: null, openedAt: '2026-12-07T09:00:00Z' },
  { id: 'd', symbol: 'BTCUSD', floatingPnl: '0.00', openedAt: '2026-12-07T12:00:00Z' },
  { id: 'e', symbol: 'EURUSD', floatingPnl: '-40.00', openedAt: '2026-12-07T08:00:00Z' },
];
const ids = (list: ReadonlyArray<{ id: string }>) => list.map((row) => row.id);

describe('ordering the book', () => {
  it('puts the newest first by default', () => {
    expect(ids(sortBook(rows, 'newest'))).toEqual(['d', 'b', 'a', 'c', 'e']);
  });

  it('ranks by result either way, an unpriced position last both times', () => {
    expect(ids(sortBook(rows, 'pnlHigh'))).toEqual(['a', 'd', 'b', 'e', 'c']);
    expect(ids(sortBook(rows, 'pnlLow'))).toEqual(['e', 'b', 'd', 'a', 'c']);
  });

  it('groups by symbol, newest first within one', () => {
    expect(ids(sortBook(rows, 'symbol'))).toEqual(['d', 'b', 'e', 'a', 'c']);
  });

  it('steps through the sorts and comes round again', () => {
    expect(nextSort('newest')).toBe('pnlHigh');
    expect(nextSort('symbol')).toBe('newest');
  });
});

describe('narrowing and picking', () => {
  it('lists each symbol once, and narrows to one', () => {
    expect(bookSymbols(rows)).toEqual(['BTCUSD', 'EURUSD', 'XAUUSD']);
    expect(ids(filterBook(rows, 'EURUSD'))).toEqual(['b', 'e']);
    expect(filterBook(rows, null)).toHaveLength(5);
  });

  it('picks the profitable and the losing, never the flat or the unpriced', () => {
    expect(pickBook(rows, 'profit')).toEqual(['a']);
    expect(pickBook(rows, 'loss')).toEqual(['b', 'e']);
  });
});
