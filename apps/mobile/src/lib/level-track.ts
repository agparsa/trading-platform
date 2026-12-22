import { toDecimal } from '@tp/financial-core';

export interface LevelTrack {
  /** Where the trade opened, from the stop (0) to the target (1). */
  readonly entry: number;
  /** Where the price is now, on the same scale, kept on the track. */
  readonly now: number;
}

/**
 * A position between its stop and its target: how far along the price is.
 * `null` unless both are set, there is a price, and they are on opposite
 * sides — a stop trailed past its entry still counts; a stop beyond the
 * target does not.
 *
 * Worked in decimals and turned into a share only to be drawn. It is never
 * shown as a figure.
 */
export function levelTrack(position: {
  readonly side: 'BUY' | 'SELL';
  readonly entryPrice: string;
  readonly currentPrice: string | null;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
}): LevelTrack | null {
  const { side, entryPrice, currentPrice, stopLoss, takeProfit } = position;
  if (currentPrice === null || stopLoss === null || takeProfit === null) return null;
  const stop = toDecimal(stopLoss);
  const span = toDecimal(takeProfit).minus(stop);
  // For a buy the target is above the stop; for a sell, below it.
  if (side === 'BUY' ? !span.greaterThan(0) : !span.lessThan(0)) return null;
  const share = (price: string) =>
    Math.min(1, Math.max(0, toDecimal(price).minus(stop).div(span).toNumber()));
  return { entry: share(entryPrice), now: share(currentPrice) };
}
