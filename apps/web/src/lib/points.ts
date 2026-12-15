/**
 * Distances expressed in points.
 *
 * A "point" is one unit of the instrument's last displayed decimal — 0.00001 on
 * a five-decimal FX pair, 0.01 on gold. It is how traders talk about how far an
 * order is from firing, and it is the only unit in which "twelve away" means the
 * same thing on EURUSD and XAUUSD.
 *
 * `Number` is deliberate here and safe for the same reason it is safe in
 * `format.ts`: this is a figure shown on screen. It is never sent anywhere,
 * never stored, and nothing is decided from it — the server decides when an
 * order fires, using decimal arithmetic, against its own quote.
 */
import { entrySideOf } from '@tp/financial-core';

/**
 * How far `orderPrice` is from `reference`, in whole points, or `null` when
 * there is nothing to compare against.
 *
 * Unsigned: a resting order's distance is a distance, and which side of the
 * market it sits on is already shown by its type and side.
 */
export function distanceInPoints(
  orderPrice: string,
  reference: string | null | undefined,
  precision: number,
): number | null {
  if (reference === null || reference === undefined) return null;
  const target = Number(orderPrice);
  const market = Number(reference);
  if (!Number.isFinite(target) || !Number.isFinite(market)) return null;
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) return null;

  const points = Math.abs(target - market) * 10 ** precision;
  if (!Number.isFinite(points)) return null;
  return Math.round(points);
}

/**
 * How many points an open position has moved in its own favour, signed: positive
 * when the market has gone the trader's way, negative when it has gone against
 * them, `null` when there is nothing to compare.
 *
 * A BUY gains as the price rises and a SELL as it falls. Shown beside the money
 * P&L because points are the one figure that reads the same on every
 * instrument and every lot size: forty points is forty points on a micro lot
 * of EURUSD and on ten lots of gold.
 */
export function pointsInFavour(
  side: 'BUY' | 'SELL',
  entryPrice: string,
  currentPrice: string | null | undefined,
  precision: number,
): number | null {
  if (currentPrice === null || currentPrice === undefined) return null;
  const entry = Number(entryPrice);
  const current = Number(currentPrice);
  if (!Number.isFinite(entry) || !Number.isFinite(current)) return null;
  if (!Number.isInteger(precision) || precision < 0 || precision > 12) return null;

  const moved = (side === 'BUY' ? current - entry : entry - current) * 10 ** precision;
  if (!Number.isFinite(moved)) return null;
  const rounded = Math.round(moved);
  // -0 would print as "0" anyway, but a caller comparing with Object.is should not trip on it.
  return rounded === 0 ? 0 : rounded;
}

/**
 * The quote side a resting order of `side` would actually fire against.
 *
 * A BUY fills at the ask and a SELL at the bid. Measuring both against the mid
 * would understate the distance by half the spread — which is exactly the moment
 * it matters, because a wide spread is when a trader is deciding whether the
 * order is about to trigger.
 */
export function triggerSide(
  side: 'BUY' | 'SELL',
  quote: { bid: string; ask: string } | undefined,
): string | null {
  if (quote === undefined) return null;
  return quote[entrySideOf(side)];
}
