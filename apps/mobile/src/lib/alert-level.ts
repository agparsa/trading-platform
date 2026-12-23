import { RoundingMode, roundTo, toDecimal } from '@tp/financial-core';

export type AlertCondition = 'ABOVE' | 'BELOW';

/** A price as somebody types one: digits, and at most one point. */
const PRICE = /^\d{1,12}(\.\d{1,10})?$/;

export function isLevel(typed: string): boolean {
  return PRICE.test(typed.trim()) && toDecimal(typed.trim()).gt(0);
}

/**
 * Which way the price has to go to reach a level: up to one above it, down to
 * one below. `null` for the price itself, which is already there, and for
 * anything that is not a price.
 *
 * Worked out instead of asked, because the web's form asks, and a "rises to" set
 * below the price fires the moment it is saved: the server compares inclusively,
 * and the price is above the level already.
 */
export function conditionFor(typed: string, now: string): AlertCondition | null {
  if (!isLevel(typed) || !isLevel(now)) return null;
  const level = toDecimal(typed.trim());
  const price = toDecimal(now);
  if (level.eq(price)) return null;
  return level.gt(price) ? 'ABOVE' : 'BELOW';
}

/** How far a level is from the price, as a share of the price and without a sign: "0.42%". */
export function awayFrom(level: string, now: string): string | null {
  if (!isLevel(level) || !isLevel(now)) return null;
  const price = toDecimal(now);
  return `${toDecimal(level).minus(price).abs().div(price).mul(100).toFixed(2)}%`;
}

/** The price moved by some percent, to the decimals it is quoted in: a chip's suggestion. */
export function levelAt(now: string, percent: string, precision: number): string {
  const moved = toDecimal(now)
    .mul(toDecimal(100).plus(toDecimal(percent)))
    .div(100);
  return roundTo(moved, precision, RoundingMode.HALF_UP).toFixed(precision);
}

/** Of several levels, the one the price is nearest to, by share of the price. */
export function nearest<T extends { readonly symbol: string; readonly price: string }>(
  alerts: readonly T[],
  bidOf: (symbol: string) => string | undefined,
): { readonly alert: T; readonly away: string } | null {
  let best: { alert: T; share: ReturnType<typeof toDecimal> } | null = null;
  for (const alert of alerts) {
    const now = bidOf(alert.symbol);
    if (now === undefined || !isLevel(now)) continue;
    const price = toDecimal(now);
    const share = toDecimal(alert.price).minus(price).abs().div(price);
    if (best === null || share.lt(best.share)) best = { alert, share };
  }
  if (best === null) return null;
  return { alert: best.alert, away: `${best.share.mul(100).toFixed(2)}%` };
}
