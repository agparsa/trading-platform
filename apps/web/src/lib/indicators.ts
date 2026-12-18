/**
 * Chart studies: moving averages, Bollinger bands, RSI.
 *
 * **Display only.** These run on the chart's own coordinates — JavaScript
 * numbers made from the bars at the rendering boundary — and draw lines. They
 * never price an order, never reach the server, and nothing that moves money
 * reads them. A moving average a hair off in the fifteenth decimal draws the
 * same pixel; a price that went to an order would be a different matter, and
 * those stay decimal strings end to end.
 *
 * Each study returns one value per input bar, `null` where the window is not
 * yet full, so the result lines up index for index with the bars it came from.
 */

/** Simple moving average over `period` values. */
export function sma(values: readonly number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (!validPeriod(period)) return out;
  let sum = 0;
  for (let index = 0; index < values.length; index += 1) {
    sum += values[index]!;
    if (index >= period) sum -= values[index - period]!;
    if (index >= period - 1) out[index] = sum / period;
  }
  return out;
}

/**
 * Exponential moving average, seeded with the simple average of the first
 * `period` values — the convention TradingView and MetaTrader share, so a
 * trader comparing the two sees the same line.
 */
export function ema(values: readonly number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (!validPeriod(period) || values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let index = 0; index < period; index += 1) seed += values[index]!;
  let previous = seed / period;
  out[period - 1] = previous;
  for (let index = period; index < values.length; index += 1) {
    previous = values[index]! * k + previous * (1 - k);
    out[index] = previous;
  }
  return out;
}

export interface Band {
  readonly middle: number;
  readonly upper: number;
  readonly lower: number;
}

/**
 * Bollinger bands: the simple average, and `width` standard deviations either
 * side of it — the population deviation over the window, as Bollinger defined
 * it and as the platforms draw it.
 */
export function bollinger(
  values: readonly number[],
  period: number,
  width: number,
): (Band | null)[] {
  const middle = sma(values, period);
  return middle.map((mean, index) => {
    if (mean === null) return null;
    let squares = 0;
    for (let at = index - period + 1; at <= index; at += 1) {
      const delta = values[at]! - mean;
      squares += delta * delta;
    }
    const deviation = Math.sqrt(squares / period);
    return { middle: mean, upper: mean + width * deviation, lower: mean - width * deviation };
  });
}

/**
 * Relative strength index with Wilder's smoothing: the first average gain and
 * loss are plain averages of the first `period` changes, every later one is
 * `(previous × (period − 1) + now) / period`. A window with no losses is 100;
 * with no movement at all, 50.
 */
export function rsi(values: readonly number[], period: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (!validPeriod(period) || values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = values[index]! - values[index - 1]!;
    if (change >= 0) gain += change;
    else loss -= change;
  }
  gain /= period;
  loss /= period;
  out[period] = strength(gain, loss);
  for (let index = period + 1; index < values.length; index += 1) {
    const change = values[index]! - values[index - 1]!;
    gain = (gain * (period - 1) + Math.max(change, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
    out[index] = strength(gain, loss);
  }
  return out;
}

function strength(gain: number, loss: number): number {
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

function validPeriod(period: number): boolean {
  return Number.isInteger(period) && period > 0;
}
