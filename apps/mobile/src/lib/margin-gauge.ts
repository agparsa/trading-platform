import { toDecimal } from '@tp/financial-core';

export type MarginZone = 'none' | 'safe' | 'call' | 'stopOut';

export interface MarginGauge {
  /** How full the bar is, 0 to 1. A layout fraction, never a money figure. */
  readonly fill: number;
  /** Where the margin call and stop-out marks sit on the same scale, 0 to 1. */
  readonly callAt: number;
  readonly stopOutAt: number;
  readonly zone: MarginZone;
}

/**
 * The margin level as a bar, with the account's own margin-call and stop-out
 * levels marked on it.
 *
 * The scale runs from 0 to four times the margin-call level, so the call mark
 * sits a quarter of the way along and a healthy account fills the bar. The
 * zone is decided on the exact decimals; only the fill and the marks become
 * numbers, and only to be drawn.
 *
 * `level` is `null` with nothing open: there is no ratio, and the bar shows
 * empty rather than a made-up 100 %.
 */
export function marginGauge(
  level: string | null,
  marginCall: string,
  stopOut: string,
): MarginGauge {
  const call = toDecimal(marginCall);
  const out = toDecimal(stopOut);
  const top = call.mul(4);
  const at = (value: ReturnType<typeof toDecimal>): number =>
    top.isZero() ? 0 : Math.min(1, Math.max(0, value.div(top).toNumber()));
  const marks = { callAt: at(call), stopOutAt: at(out) };
  if (level === null || level.trim() === '') return { fill: 0, zone: 'none', ...marks };
  const value = toDecimal(level);
  const zone: MarginZone = value.lessThanOrEqualTo(out)
    ? 'stopOut'
    : value.lessThanOrEqualTo(call)
      ? 'call'
      : 'safe';
  return { fill: at(value), zone, ...marks };
}
