import { describe, expect, it } from 'vitest';
import { answered, emptyBook, listed, rowsOf, type Book, type BookRow } from './confirmed-book';

const row = (id: string, volume = '0.10'): BookRow => ({
  id,
  volume,
  floatingPnl: '12.00',
  netFloatingPnl: '11.30',
  stopLoss: null,
  takeProfit: null,
  trailingStopDistance: null,
});
const ids = (book: Book<BookRow>) => rowsOf(book)?.map((one) => one.id) ?? null;
const withList = (...rows: BookRow[]) => listed(emptyBook<BookRow>('a'), 'a', 1, rows);
const closed = (positionId: string, remainingVolume = '0', fullyClosed = true) =>
  ({ kind: 'closed', answer: { positionId, fullyClosed, remainingVolume } }) as const;

describe('a position the server says it opened', () => {
  it('is in the book on the answer, before any list includes it', () => {
    const book = answered(withList(row('p1')), 'a', 2, { kind: 'opened', row: row('p2') });
    expect(ids(book)).toEqual(['p2', 'p1']);
  });

  it('stays through a list asked for before it, which may not include it', () => {
    let book = withList(row('p1'));
    book = answered(book, 'a', 3, { kind: 'opened', row: row('p2') });
    // Asked at 2, before the answer at 3, and arriving after it.
    expect(ids(listed(book, 'a', 2, [row('p1')]))).toEqual(['p2', 'p1']);
  });

  it('is shown once when the list has it already', () => {
    const book = answered(withList(row('p1')), 'a', 2, { kind: 'opened', row: row('p1') });
    expect(ids(book)).toEqual(['p1']);
  });

  it('gives way to a list asked for after it — also when that list no longer has it', () => {
    const book = answered(withList(), 'a', 2, { kind: 'opened', row: row('p1') });
    // Its stop was hit in between. The answer must not bring it back.
    expect(ids(listed(book, 'a', 3, []))).toEqual([]);
  });

  it('is not shown alone while the rest of the book is unknown', () => {
    const book = answered(emptyBook<BookRow>('a'), 'a', 2, { kind: 'opened', row: row('p1') });
    expect(ids(book)).toBeNull();
    // The first list, asked for before the answer: both.
    expect(ids(listed(book, 'a', 1, [row('p0')]))).toEqual(['p1', 'p0']);
  });

  it('belongs to its own account only', () => {
    const book = withList(row('p1'));
    expect(answered(book, 'b', 2, { kind: 'opened', row: row('p2') })).toBe(book);
    expect(listed(book, 'b', 2, [])).toBe(book);
  });
});

describe('a position the server says it closed', () => {
  it('leaves on the answer, and stays gone through a list from before it', () => {
    const book = answered(withList(row('p1'), row('p2')), 'a', 3, closed('p1'));
    expect(ids(book)).toEqual(['p2']);
    expect(ids(listed(book, 'a', 2, [row('p1'), row('p2')]))).toEqual(['p2']);
  });

  it('closed in part keeps the rest, with no result until the server gives one', () => {
    const book = answered(withList(row('p1')), 'a', 2, closed('p1', '0.04', false));
    expect(rowsOf(book)).toEqual([
      { ...row('p1', '0.04'), floatingPnl: null, netFloatingPnl: null },
    ]);
  });

  it('opened and closed again before any list is gone', () => {
    let book = withList();
    book = answered(book, 'a', 2, { kind: 'opened', row: row('p1') });
    book = answered(book, 'a', 3, closed('p1'));
    expect(ids(book)).toEqual([]);
  });
});

it('puts a changed stop on the row from the answer', () => {
  const book = answered(withList(row('p1')), 'a', 2, {
    kind: 'levels',
    answer: { positionId: 'p1', stopLoss: '4500.00', takeProfit: null, trailingStopDistance: null },
  });
  expect(rowsOf(book)?.[0]).toMatchObject({ stopLoss: '4500.00', floatingPnl: '12.00' });
});

it('ignores a list older than the one it holds', () => {
  const book = listed(withList(row('p1')), 'a', 5, [row('p2')]);
  expect(listed(book, 'a', 4, [row('p1')])).toBe(book);
});
