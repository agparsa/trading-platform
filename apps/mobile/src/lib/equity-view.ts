import { toDecimal } from '@tp/financial-core';

/** One trading day of an account, as `/accounts/:id/equity-curve` answers. */
export interface EquityDay {
  readonly day: string;
  readonly equity: string;
}

export interface EquityView {
  /** What the equity did from the first day to the last, signed, to the cent. */
  readonly change: string;
  /** The same as a share of where it began; `null` when it began at nothing. */
  readonly percent: string | null;
  /** Each day against the first, for the line. */
  readonly line: readonly number[];
}

/** What a run of days says. A day that was not recorded is absent, and is not filled in. */
export function equityView(days: readonly EquityDay[]): EquityView | null {
  const first = days[0];
  const last = days.at(-1);
  if (first === undefined || last === undefined) return null;
  const start = toDecimal(first.equity);
  const change = toDecimal(last.equity).minus(start);
  return {
    change: change.toFixed(2),
    percent: start.gt(0) ? change.div(start).mul(100).toFixed(2) : null,
    line: days.map((one) => toDecimal(one.equity).minus(start).toNumber()),
  };
}

/**
 * A result as it fits in a day's square: "+58", "-1.2k". The square is for the
 * eye; the day's exact figure is written when it is pressed, and read aloud.
 */
export function inASquare(net: string): string {
  const value = toDecimal(net);
  const size = value.abs();
  const sign = value.isZero() ? '' : value.gt(0) ? '+' : '-';
  if (size.lt(1)) return size.isZero() ? '0' : `${sign}<1`;
  // 999.6 is a thousand by the time it is rounded, and is written like one.
  if (size.toDecimalPlaces(0).lt(1000)) return `${sign}${size.toFixed(0)}`;
  const [figure, unit] = size.toDecimalPlaces(0).lt(1_000_000)
    ? [size.div(1000), 'k']
    : [size.div(1_000_000), 'm'];
  return `${sign}${figure.toFixed(figure.lt(10) ? 1 : 0)}${unit}`;
}
