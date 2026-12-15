import { toDecimal } from '@tp/financial-core';

/**
 * How the positions panel orders, narrows and picks from the open book. Pure, so
 * what "close the losing ones" would send can be tested without a screen.
 * Money is compared as decimals, never through a float.
 */

export type BookSort = 'newest' | 'pnlHigh' | 'pnlLow' | 'symbol';
export const BOOK_SORTS: readonly BookSort[] = ['newest', 'pnlHigh', 'pnlLow', 'symbol'];

export interface BookRow {
  readonly id: string;
  readonly symbol: string;
  readonly floatingPnl: string | null;
  readonly openedAt: string;
}

/** The next sort in the cycle a single button steps through. */
export function nextSort(sort: BookSort): BookSort {
  return BOOK_SORTS[(BOOK_SORTS.indexOf(sort) + 1) % BOOK_SORTS.length] ?? 'newest';
}

/**
 * The rows in the chosen order. A position without a price sorts last under
 * either P&L order: it has no result to rank, and is not a zero.
 */
export function sortBook<T extends BookRow>(rows: readonly T[], sort: BookSort): T[] {
  const copy = [...rows];
  if (sort === 'newest') {
    return copy.sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
  }
  if (sort === 'symbol') {
    return copy.sort(
      (a, b) => a.symbol.localeCompare(b.symbol) || Date.parse(b.openedAt) - Date.parse(a.openedAt),
    );
  }
  const sign = sort === 'pnlHigh' ? -1 : 1;
  return copy.sort((a, b) => {
    if (a.floatingPnl === null) return b.floatingPnl === null ? 0 : 1;
    if (b.floatingPnl === null) return -1;
    return sign * toDecimal(a.floatingPnl).comparedTo(toDecimal(b.floatingPnl));
  });
}

/** The symbols in the book, each once, alphabetically: the filter's choices. */
export function bookSymbols(rows: readonly BookRow[]): string[] {
  return [...new Set(rows.map((row) => row.symbol))].sort();
}

/** The rows of one symbol, or all of them for `null`. */
export function filterBook<T extends BookRow>(rows: readonly T[], symbol: string | null): T[] {
  return symbol === null ? [...rows] : rows.filter((row) => row.symbol === symbol);
}

/**
 * The positions a "close the profitable / losing ones" press would close,
 * decided on the figures the trader is looking at. Flat and unpriced
 * positions are in neither: closing "the losing ones" must not take a
 * position at zero, or one whose result is unknown.
 */
export function pickBook(rows: readonly BookRow[], which: 'profit' | 'loss'): string[] {
  return rows
    .filter((row) => {
      if (row.floatingPnl === null) return false;
      const value = toDecimal(row.floatingPnl);
      return which === 'profit' ? value.greaterThan(0) : value.lessThan(0);
    })
    .map((row) => row.id);
}
