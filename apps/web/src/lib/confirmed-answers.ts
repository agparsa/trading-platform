/**
 * The server's answer to a trader's own command, put on the list at once.
 *
 * `POST /positions/:id/close` answers with what was closed and what is left,
 * and `PATCH /positions/:id` with the levels the position has now. The list
 * used to be asked for again before either showed: a round trip, on top of the
 * one the command had already made, during which a closed position was still on
 * the screen. The list is still asked for again, and replaces this.
 *
 * Only what the server said. Nothing goes from the list until it has answered
 * that the position is closed.
 */

/** The part of a close's answer the list is about. */
export interface CloseAnswer {
  readonly positionId: string;
  readonly fullyClosed: boolean;
  readonly remainingVolume: string;
}

/** The levels a position has now. */
export interface LevelsAnswer {
  readonly positionId: string;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
  readonly trailingStopDistance: string | null;
}

interface Row {
  readonly id: string;
  readonly volume: string;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
  readonly trailingStopDistance: string | null;
}

export function withClosed<R extends Row>(
  rows: R[] | undefined,
  answers: readonly CloseAnswer[],
): R[] | undefined {
  if (rows === undefined || answers.length === 0) return rows;
  const byId = new Map(answers.map((answer) => [answer.positionId, answer]));
  return rows.flatMap((row) => {
    const answer = byId.get(row.id);
    if (answer === undefined) return [row];
    return answer.fullyClosed ? [] : [{ ...row, volume: answer.remainingVolume }];
  });
}

export function withLevels<R extends Row>(
  rows: R[] | undefined,
  { positionId, stopLoss, takeProfit, trailingStopDistance }: LevelsAnswer,
): R[] | undefined {
  return rows?.map((row) =>
    row.id === positionId ? { ...row, stopLoss, takeProfit, trailingStopDistance } : row,
  );
}
