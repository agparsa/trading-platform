/**
 * The open positions of one account, as the phone knows them.
 *
 * Two sources, both the server's. The **list** is `GET /positions`. The
 * **answers** are what the server said to this phone's own commands: "your
 * order opened this position", "this one is closed", "its stop is here now".
 *
 * An answer arrives a round trip before the list that includes it, and on a
 * mobile connection a round trip is most of the wait. The phone used to throw
 * the answer away and ask for the list, so a position appeared, or went, a
 * visible moment after the server had said so. Now the answer is laid over the
 * list until a list that was asked for *after* it arrives, and that one is
 * believed alone.
 *
 * Nothing here is a guess. A row appears only from the row the server sent
 * with its answer, and goes only when the server said it was closed.
 */

/** What an answer can change about a row. */
export interface BookRow {
  readonly id: string;
  readonly volume: string;
  readonly floatingPnl: string | null;
  readonly netFloatingPnl: string | null;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
  readonly trailingStopDistance: string | null;
}

/** `POST /positions/:id/close`, the part of its answer the list is about. */
export interface CloseAnswer {
  readonly positionId: string;
  readonly fullyClosed: boolean;
  readonly remainingVolume: string;
}

/** `PATCH /positions/:id`: the levels the position has now. */
export interface LevelsAnswer {
  readonly positionId: string;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
  readonly trailingStopDistance: string | null;
}

export type Answer<Row extends BookRow> =
  | { readonly kind: 'opened'; readonly row: Row }
  | { readonly kind: 'closed'; readonly answer: CloseAnswer }
  | { readonly kind: 'levels'; readonly answer: LevelsAnswer };

export interface Book<Row extends BookRow> {
  readonly accountId: string | null;
  /** The newest list, or `null` before the first. */
  readonly rows: readonly Row[] | null;
  /** When that list was asked for, on the book's own counter. */
  readonly askedAt: number;
  /** Answers the list may not include yet, oldest first. */
  readonly answers: ReadonlyArray<{ readonly at: number; readonly answer: Answer<Row> }>;
}

export function emptyBook<Row extends BookRow>(accountId: string | null): Book<Row> {
  return { accountId, rows: null, askedAt: -1, answers: [] };
}

/**
 * A list arrived. `askedAt` is when it was asked for, not when it came: a list
 * asked for before an answer may or may not include it, so the answer stays;
 * one asked for after it does include it. An older list than the one held —
 * two requests that crossed — is ignored.
 */
export function listed<Row extends BookRow>(
  book: Book<Row>,
  accountId: string,
  askedAt: number,
  rows: readonly Row[],
): Book<Row> {
  if (book.accountId !== accountId || askedAt < book.askedAt) return book;
  return {
    accountId,
    rows,
    askedAt,
    answers: book.answers.filter((held) => held.at > askedAt),
  };
}

/** The server answered a command. One about another account is not this book's. */
export function answered<Row extends BookRow>(
  book: Book<Row>,
  accountId: string,
  at: number,
  answer: Answer<Row>,
): Book<Row> {
  if (book.accountId !== accountId) return book;
  return { ...book, answers: [...book.answers, { at, answer }] };
}

/** The book as it stands: the list, with the answers it may not include laid over it. */
export function rowsOf<Row extends BookRow>(book: Book<Row>): readonly Row[] | null {
  // Before the first list there is no knowing what else is open, and one row
  // alone would say "this is all of it".
  if (book.rows === null || book.answers.length === 0) return book.rows;
  let rows: readonly Row[] = book.rows;
  for (const { answer } of book.answers) {
    if (answer.kind === 'opened') {
      if (rows.some((row) => row.id === answer.row.id)) continue;
      rows = [answer.row, ...rows];
    } else if (answer.kind === 'closed') {
      const { positionId, fullyClosed, remainingVolume } = answer.answer;
      rows = fullyClosed
        ? rows.filter((row) => row.id !== positionId)
        : rows.map((row) =>
            row.id !== positionId || row.volume === remainingVolume
              ? row
              : // The result on the row was the whole position's. What is left
                // has one of its own, which the next mark brings: a dash until
                // then, never the old figure beside the new size.
                { ...row, volume: remainingVolume, floatingPnl: null, netFloatingPnl: null },
          );
    } else {
      const { positionId, ...levels } = answer.answer;
      rows = rows.map((row) =>
        row.id === positionId
          ? {
              ...row,
              stopLoss: levels.stopLoss,
              takeProfit: levels.takeProfit,
              trailingStopDistance: levels.trailingStopDistance,
            }
          : row,
      );
    }
  }
  return rows;
}
