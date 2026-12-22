import { describe, expect, it } from 'vitest';
import { levelTrack } from './level-track';

const buy = {
  side: 'BUY' as const,
  entryPrice: '100',
  currentPrice: '105',
  stopLoss: '90',
  takeProfit: '110',
};

describe('a position between its stop and its target', () => {
  it('runs from the stop to the target, whichever way that is', () => {
    expect(levelTrack(buy)).toEqual({ entry: 0.5, now: 0.75 });
    expect(
      levelTrack({
        side: 'SELL',
        entryPrice: '100',
        currentPrice: '95',
        stopLoss: '110',
        takeProfit: '90',
      }),
    ).toEqual({ entry: 0.5, now: 0.75 });
  });

  it('stays on the track when the price is past an end', () => {
    expect(levelTrack({ ...buy, currentPrice: '80' })?.now).toBe(0);
    expect(levelTrack({ ...buy, currentPrice: '120' })?.now).toBe(1);
  });

  it('is nothing without both levels and a price', () => {
    expect(levelTrack({ ...buy, stopLoss: null })).toBeNull();
    expect(levelTrack({ ...buy, takeProfit: null })).toBeNull();
    expect(levelTrack({ ...buy, currentPrice: null })).toBeNull();
  });

  it('is nothing when the levels are the wrong way round for the side', () => {
    expect(levelTrack({ ...buy, stopLoss: '120' })).toBeNull();
    expect(levelTrack({ ...buy, side: 'SELL' })).toBeNull();
  });
});
