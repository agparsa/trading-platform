/**
 * A price as a trading screen draws it: the pips large, the rest smaller, the
 * fractional pip smallest. The same split as the phone app's `splitPips`
 * (apps/mobile/src/lib/price.ts), so the two read a quote the same way.
 *
 * Padded on the string, never through a float: the digits are the server's.
 * For a 5- or 3-decimal quote (EURUSD 1.08744, USDJPY 151.237) the last digit
 * is a fractional pip; otherwise the last two digits are the pips
 * ("4,585." "18").
 */
export interface PipParts {
  readonly head: string;
  readonly pips: string;
  readonly tail: string;
}

function group(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** The value with exactly the instrument's decimals, never cutting a digit sent. */
export function padPrice(value: string, precision: number): string {
  const match = /^(-?\d+)(?:\.(\d*))?$/.exec(value.trim());
  if (match === null) return value.trim();
  const [, whole = '0', fraction = ''] = match;
  const digits = fraction.length >= precision ? fraction : fraction.padEnd(precision, '0');
  return precision === 0 && fraction === '' ? group(whole) : `${group(whole)}.${digits}`;
}

export function splitPips(value: string, precision: number): PipParts {
  const fixed = padPrice(value, precision);
  const fractionalPip = precision === 3 || precision === 5;
  const tail = fractionalPip ? fixed.slice(-1) : '';
  const rest = fractionalPip ? fixed.slice(0, -1) : fixed;
  let taken = 0;
  let cut = rest.length;
  while (cut > 0 && taken < 2) {
    cut -= 1;
    if (/\d/.test(rest.charAt(cut))) taken += 1;
  }
  return { head: rest.slice(0, cut), pips: rest.slice(cut), tail };
}
