import { toDecimal } from '@tp/financial-core';
import { groupDigits } from './format';

/**
 * A price spelled with the instrument's own number of decimals.
 *
 * The server sends decimals without trailing zeros ("0.7158", "4585"), so
 * the BUY price could show four digits beside a five-digit SELL price, and a
 * gold price could appear as a whole number. Padded on the string, never
 * through a float, so the digits are exactly the server's. A value with more
 * decimals than the precision is left as it is rather than cut: dropping a
 * digit would show a price nobody quoted.
 */
export function fixPrice(value: string, precision: number | undefined): string {
  const trimmed = value.trim();
  const match = /^(-?\d+)(?:\.(\d*))?$/.exec(trimmed);
  if (match === null || precision === undefined || precision < 0) return trimmed;
  const [, whole = '0', fraction = ''] = match;
  if (fraction.length >= precision) return trimmed;
  const padded = fraction.padEnd(precision, '0');
  return precision === 0 ? whole : `${whole}.${padded}`;
}

/** A price as a trading screen draws it: the pips large, the rest smaller. */
export interface PipParts {
  readonly head: string;
  readonly pips: string;
  /** The fractional pip — the last digit of a 3- or 5-decimal quote — or empty. */
  readonly tail: string;
}

/**
 * Splits a price the way MT5 and TradeLocker show it.
 *
 * For a 5- or 3-decimal quote (EURUSD 1.08744, USDJPY 151.237) the last digit
 * is a fractional pip, drawn small, and the two before it are the pips, drawn
 * large: "1.08" "74" "4". Anything else has no fractional pip: the last two
 * digits are drawn large ("4585." "18"). Grouping applies to the head, so
 * "77,640." "19".
 */
export function splitPips(value: string, precision: number | undefined): PipParts {
  const fixed = groupDigits(fixPrice(value, precision));
  const fractionalPip = precision === 3 || precision === 5;
  const tail = fractionalPip ? fixed.slice(-1) : '';
  const rest = fractionalPip ? fixed.slice(0, -1) : fixed;
  // Two digits, skipping over a decimal point if one sits between them.
  let taken = 0;
  let cut = rest.length;
  while (cut > 0 && taken < 2) {
    cut -= 1;
    if (/\d/.test(rest.charAt(cut))) taken += 1;
  }
  return { head: rest.slice(0, cut), pips: rest.slice(cut), tail };
}

/**
 * A spread in points — the instrument's smallest price step — as terminals
 * show it: 0.00002 on a 5-decimal pair is 2, 0.18 on gold quoted to 2 is 18.
 * Counted on the string, never through a float. Null when it cannot be read.
 */
export function spreadPoints(spread: string, precision: number | undefined): string | null {
  if (precision === undefined) return null;
  const fixed = fixPrice(spread, precision);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(fixed);
  if (match === null) return null;
  const [, whole = '', fraction = ''] = match;
  // More decimals than the precision would be a fraction of a point; say so plainly.
  const digits = `${whole}${fraction.slice(0, precision)}`;
  const rest = fraction.slice(precision);
  const points = digits.replace(/^0+(?=\d)/, '');
  return rest === '' || /^0*$/.test(rest) ? points : `${points}.${rest.replace(/0+$/, '')}`;
}

/**
 * The move from one price to another in points, signed: from 93.000 to
 * 93.439 on a 3-decimal instrument is +439. Decimal arithmetic throughout.
 */
export function pointsBetween(
  from: string,
  to: string,
  precision: number | undefined,
): string | null {
  if (precision === undefined) return null;
  try {
    const moved = toDecimal(to).minus(toDecimal(from)).mul(toDecimal(10).pow(precision));
    const whole = moved.toFixed(0);
    return moved.greaterThan(0) ? `+${whole}` : whole === '-0' ? '0' : whole;
  } catch {
    return null;
  }
}

/** The lower of two decimal strings, compared exactly; the other when one is missing. */
export function lowerOf(a: string | null | undefined, b: string | null | undefined): string | null {
  if (a == null) return b ?? null;
  if (b == null) return a;
  return toDecimal(a).lessThanOrEqualTo(toDecimal(b)) ? a : b;
}

/** The higher of two decimal strings, compared exactly; the other when one is missing. */
export function higherOf(
  a: string | null | undefined,
  b: string | null | undefined,
): string | null {
  if (a == null) return b ?? null;
  if (b == null) return a;
  return toDecimal(a).greaterThanOrEqualTo(toDecimal(b)) ? a : b;
}
