import { toDecimal } from '@tp/financial-core';

/**
 * A price moved by whole ticks, for the − and + beside a stop or a target and
 * the arrow keys in its field. Decimal arithmetic on the strings the server
 * sent: a float would turn 1.08745 + 0.00001 into 1.0874600000000001, and the
 * engine refuses a level that is not on the tick grid.
 *
 * The result is snapped to the grid first — a price typed between two ticks
 * steps to the next tick in that direction, not one tick away from the typed
 * value — and is written with the tick's own number of decimals. Returns null
 * when the text is not a price, so the caller leaves the field alone, and
 * never steps to zero or below.
 */
export function stepPrice(text: string, tickSize: string, direction: 1 | -1): string | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  if (!/^\d+(\.\d+)?$/.test(tickSize) || toDecimal(tickSize).isZero()) return null;
  const tick = toDecimal(tickSize);
  const places = tickSize.includes('.') ? tickSize.split('.')[1]!.length : 0;
  const value = toDecimal(trimmed);
  const ticks = value.dividedBy(tick);
  const onGrid = ticks.isInteger();
  const next = onGrid ? ticks.plus(direction) : direction === 1 ? ticks.ceil() : ticks.floor();
  const result = next.times(tick);
  if (result.lessThanOrEqualTo(0)) return null;
  return result.toFixed(places);
}
