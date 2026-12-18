import { describe, expect, it } from 'vitest';
import { bollinger, ema, rsi, sma } from './indicators';

const close = (values: readonly (number | null)[]) =>
  values.map((value) => (value === null ? null : Number(value.toFixed(6))));

describe('the simple moving average', () => {
  it('is null until the window is full, then the mean of the window', () => {
    expect(close(sma([1, 2, 3, 4, 5], 3))).toEqual([null, null, 2, 3, 4]);
  });

  it('draws nothing for a period it cannot use', () => {
    expect(sma([1, 2, 3], 0)).toEqual([null, null, null]);
    expect(sma([1, 2, 3], 1.5)).toEqual([null, null, null]);
    expect(sma([1, 2], 5)).toEqual([null, null]);
  });
});

describe('the exponential moving average', () => {
  it('starts from the simple average and then weights the newest value by 2 / (n + 1)', () => {
    // Seed (1+2+3)/3 = 2; k = 0.5; then 4·0.5 + 2·0.5 = 3, 5·0.5 + 3·0.5 = 4.
    expect(close(ema([1, 2, 3, 4, 5], 3))).toEqual([null, null, 2, 3, 4]);
    // k = 0.5 with a jump: 10·0.5 + 2·0.5 = 6.
    expect(close(ema([1, 2, 3, 10], 3))).toEqual([null, null, 2, 6]);
  });

  it('draws nothing before it has a window to seed from', () => {
    expect(ema([1, 2], 3)).toEqual([null, null]);
  });
});

describe('Bollinger bands', () => {
  it('sit the given number of population deviations either side of the mean', () => {
    // Window [2, 4, 4, 4, 5, 5, 7, 9]: mean 5, population deviation 2.
    const [band] = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2).slice(-1);
    expect(band).toEqual({ middle: 5, upper: 9, lower: 1 });
  });

  it('are null until the window is full', () => {
    expect(bollinger([1, 2, 3], 3, 2).slice(0, 2)).toEqual([null, null]);
  });

  it('close up on a market that does not move', () => {
    expect(bollinger([4, 4, 4], 3, 2)[2]).toEqual({ middle: 4, upper: 4, lower: 4 });
  });
});

describe('the relative strength index', () => {
  it('is 100 when every change in the window is a gain, and 0 when every one is a loss', () => {
    expect(rsi([1, 2, 3, 4], 3)[3]).toBe(100);
    expect(rsi([4, 3, 2, 1], 3)[3]).toBe(0);
  });

  it('is 50 for a market that has not moved', () => {
    expect(rsi([5, 5, 5, 5], 3)[3]).toBe(50);
  });

  it('smooths with Wilder’s average after the first window', () => {
    // Changes +1, −1, +1, +1. First window (3): gain 2/3, loss 1/3 → RS 2 → 66.67.
    // Next: gain (2/3·2 + 1)/3 = 7/9, loss (1/3·2 + 0)/3 = 2/9 → RS 3.5 → 77.78.
    expect(close(rsi([1, 2, 1, 2, 3], 3))).toEqual([null, null, null, 66.666667, 77.777778]);
  });

  it('draws nothing without a change for every bar of the window', () => {
    expect(rsi([1, 2, 3], 3)).toEqual([null, null, null]);
  });
});
