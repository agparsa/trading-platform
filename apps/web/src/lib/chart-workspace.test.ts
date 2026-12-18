import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WORKSPACE,
  MAX_DRAWINGS,
  fibPrices,
  rangeResolution,
  rangeSpan,
  readDrawings,
  readWorkspace,
  toggleStudy,
  writeDrawings,
  writeWorkspace,
} from './chart-workspace';

describe('the chart workspace in a saved layout', () => {
  it('reads back what was written', () => {
    const saved = writeWorkspace({ chartType: 'area', studies: ['rsi', 'ma'], scale: 'log' });
    expect(readWorkspace(JSON.parse(JSON.stringify(saved)))).toEqual({
      chartType: 'area',
      studies: ['ma', 'rsi'],
      scale: 'log',
    });
  });

  it('is the defaults for a layout from before it existed, or one that is not an object', () => {
    expect(readWorkspace({})).toEqual(DEFAULT_WORKSPACE);
    expect(readWorkspace(null)).toEqual(DEFAULT_WORKSPACE);
    expect(readWorkspace('candles')).toEqual(DEFAULT_WORKSPACE);
  });

  it('keeps what it recognises and defaults the rest', () => {
    expect(
      readWorkspace({ chartType: 'renko', studies: ['ema', 'ichimoku', 3], scale: 'percent' }),
    ).toEqual({ chartType: 'candles', studies: ['ema'], scale: 'percent' });
  });

  it('switches a study on and off, keeping the platform’s order', () => {
    expect(toggleStudy(['volume'], 'ma')).toEqual(['ma', 'volume']);
    expect(toggleStudy(['ma', 'volume'], 'ma')).toEqual(['volume']);
  });
});

describe('drawings', () => {
  const trend = {
    id: 'd1',
    tool: 'trend',
    a: { time: 1_700_000_000, price: 4580.5 },
    b: { time: 1_700_003_600, price: 4590.25 },
  };

  it('round-trip through what the server stores', () => {
    const stored = JSON.parse(JSON.stringify(writeDrawings(readDrawings({ drawings: [trend] }))));
    expect(readDrawings(stored)).toEqual([trend]);
  });

  it('leave out anything malformed rather than failing the chart', () => {
    expect(
      readDrawings({
        drawings: [
          trend,
          { ...trend, id: 'd1' },
          { ...trend, id: 'd2', tool: 'pitchfork' },
          { ...trend, id: 'd3', a: { time: 'noon', price: 1 } },
          { ...trend, id: 'd4', a: { time: 1, price: Number.NaN } },
          null,
          'line',
        ],
      }).map((drawing) => drawing.id),
    ).toEqual(['d1']);
    expect(readDrawings({})).toEqual([]);
    expect(readDrawings(undefined)).toEqual([]);
  });

  it('give a one-point drawing its own point twice', () => {
    const [line] = readDrawings({ drawings: [{ id: 'h', tool: 'hline', a: trend.a }] });
    expect(line?.b).toEqual(trend.a);
  });

  it('stop at the cap', () => {
    const many = Array.from({ length: MAX_DRAWINGS + 5 }, (_, index) => ({
      ...trend,
      id: `d${index}`,
    }));
    expect(readDrawings({ drawings: many })).toHaveLength(MAX_DRAWINGS);
  });

  it('place a retracement’s levels from the end of the move back to its start', () => {
    const levels = fibPrices({
      id: 'f',
      tool: 'fib',
      a: { time: 1, price: 100 },
      b: { time: 2, price: 200 },
    });
    expect(levels[0]).toEqual({ ratio: 0, price: 200 });
    expect(levels.find((level) => level.ratio === 0.5)?.price).toBe(150);
    expect(levels.at(-1)).toEqual({ ratio: 1, price: 100 });
  });
});

describe('the range bar', () => {
  const served = ['1', '5', '15', '30', '60', '240', '1D'];

  it('shows each range at a timeframe that fits it in one load', () => {
    expect(rangeResolution('1D', served, '1')).toBe('5');
    expect(rangeResolution('5D', served, '1')).toBe('30');
    expect(rangeResolution('1M', served, '1')).toBe('240');
    expect(rangeResolution('1Y', served, '1')).toBe('1D');
  });

  it('falls back to a timeframe the deployment serves, or stays put', () => {
    expect(rangeResolution('1D', ['1', '15'], '1')).toBe('15');
    expect(rangeResolution('1Y', ['1', '5'], '5')).toBe('5');
    expect(rangeResolution('ALL', served, '60')).toBe('60');
  });

  it('spans a day for 1D and everything loaded for ALL', () => {
    expect(rangeSpan('1D')).toBe(86_400_000);
    expect(rangeSpan('ALL')).toBeNull();
  });
});
