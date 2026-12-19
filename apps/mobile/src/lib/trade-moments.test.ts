import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MOMENT_TTL_MS,
  currentMoments,
  dismissMoment,
  isWinning,
  pushMoment,
  resetMoments,
  tradeMoment,
  type TradeMoment,
} from './trade-moments';

afterEach(() => {
  resetMoments();
  vi.useRealTimers();
});

describe('a server frame as a moment', () => {
  it('marks a position opening at its entry', () => {
    const moment = tradeMoment(
      'position.created',
      { positionId: 'p1', symbol: 'XAUUSD', side: 'BUY', volume: '0.05', entryPrice: '4585.87' },
      10,
    );
    expect(moment).toEqual({
      id: 'opened:p1',
      kind: 'opened',
      symbol: 'XAUUSD',
      side: 'BUY',
      price: '4585.87',
      volume: '0.05',
      pnl: null,
      at: 10,
    });
  });

  it('marks a target, a stop, a trailing stop and a stop-out at the exit', () => {
    const closed = (reason: string) =>
      tradeMoment(
        'position.closed',
        {
          positionId: 'p2',
          symbol: 'EURUSD',
          closedVolume: '0.20',
          exitPrice: '1.08750',
          netPnl: '-12.40',
          reason,
          fullyClosed: true,
        },
        20,
      );
    expect(closed('TAKE_PROFIT')?.kind).toBe('target');
    expect(closed('STOP_LOSS')?.kind).toBe('stop');
    expect(closed('TRAILING_STOP')?.kind).toBe('trail');
    expect(closed('LIQUIDATION')?.kind).toBe('liquidated');
    expect(closed('STOP_LOSS')).toMatchObject({ price: '1.08750', pnl: '-12.40', volume: '0.20' });
    // A close the trader made by hand is not a moment; the toast-less list says it.
    expect(closed('MANUAL')).toBeNull();
  });

  it('plays nothing for a partial close or a frame that is not about a position', () => {
    expect(
      tradeMoment(
        'position.closed',
        { positionId: 'p3', symbol: 'X', reason: 'TAKE_PROFIT', fullyClosed: false },
        0,
      ),
    ).toBeNull();
    expect(tradeMoment('quotes.updated', [{ symbol: 'X' }], 0)).toBeNull();
    expect(tradeMoment('position.created', { symbol: 'X' }, 0)).toBeNull();
    expect(tradeMoment('position.created', null, 0)).toBeNull();
  });
});

describe('good news and bad', () => {
  const of = (kind: TradeMoment['kind'], pnl: string | null): TradeMoment => ({
    id: 'x',
    kind,
    symbol: 'X',
    side: null,
    price: '1',
    volume: '1',
    pnl,
    at: 0,
  });

  it('reads a trailing stop by the sign of its result, as written', () => {
    expect(isWinning(of('trail', '4.10'))).toBe(true);
    expect(isWinning(of('trail', '-0.01'))).toBe(false);
    expect(isWinning(of('target', '1'))).toBe(true);
    expect(isWinning(of('stop', '5'))).toBe(false);
    expect(isWinning(of('opened', null))).toBe(true);
  });
});

describe('the moments showing', () => {
  const opened = (id: string) =>
    tradeMoment(
      'position.created',
      { positionId: id, symbol: 'X', side: 'SELL', volume: '1', entryPrice: '2' },
      0,
    )!;

  it('shows the same news once, and lets it go after its time', () => {
    vi.useFakeTimers();
    pushMoment(opened('p9'));
    pushMoment(opened('p9'));
    expect(currentMoments()).toHaveLength(1);
    vi.advanceTimersByTime(MOMENT_TTL_MS + 1);
    expect(currentMoments()).toHaveLength(0);
    // Gone is not forgotten: the same news again is still not news.
    pushMoment(opened('p9'));
    expect(currentMoments()).toHaveLength(0);
  });

  it('keeps the newest three, and lets one be dismissed by hand', () => {
    vi.useFakeTimers();
    for (const id of ['a', 'b', 'c', 'd']) pushMoment(opened(id));
    expect(currentMoments().map((moment) => moment.id)).toEqual([
      'opened:b',
      'opened:c',
      'opened:d',
    ]);
    dismissMoment('opened:c');
    expect(currentMoments().map((moment) => moment.id)).toEqual(['opened:b', 'opened:d']);
  });
});
