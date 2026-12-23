/**
 * What an order's event says about the order, in the order a trader reads it:
 * what was asked, what was filled, the levels, the prices of that moment, how long
 * it stands, and what a change replaced.
 *
 * The names are the payload's own (`order_events.payload`, after the server has
 * dropped the venue's side of it). Each client puts them into its reader's words.
 */
export const ORDER_FACTS = [
  'volume',
  'filledVolume',
  'price',
  'averagePrice',
  'restingPrice',
  'stopPrice',
  'stopLoss',
  'takeProfit',
  'bid',
  'ask',
  'timeInForce',
  'expiresAt',
  'previousPrice',
  'previousStopPrice',
  'previousStopLoss',
  'previousTakeProfit',
  'previousVolume',
] as const;
export type OrderFact = (typeof ORDER_FACTS)[number];

/** The facts one event carries, as the server wrote them: nothing here computes a price. */
export function orderFacts(
  payload: Readonly<Record<string, unknown>> | null | undefined,
): ReadonlyArray<{ readonly fact: OrderFact; readonly value: string }> {
  return ORDER_FACTS.flatMap((fact) => {
    const value = payload?.[fact];
    return value === undefined || value === null || value === ''
      ? []
      : [{ fact, value: String(value) }];
  });
}

/** Who did it, when it was not the trader; and why, when the server said. */
export function orderWhy(payload: Readonly<Record<string, unknown>> | null | undefined): {
  readonly by: string | null;
  readonly reason: string | null;
} {
  const by = payload?.['by'];
  const reason = payload?.['reason'];
  return {
    by: typeof by === 'string' ? by.toLowerCase() : null,
    reason: typeof reason === 'string' && reason !== '' ? reason : null,
  };
}
