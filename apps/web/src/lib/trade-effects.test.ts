import { afterEach, describe, expect, it, vi } from 'vitest';
import { EFFECT_TTL_MS, tradeEffect, useTradeEffects } from './trade-effects';

const opened = {
  positionId: 'p1',
  symbol: 'XAUUSD',
  side: 'BUY',
  volume: '0.10',
  entryPrice: '4585.52',
};

const closed = (reason: string, extra: Record<string, unknown> = {}) => ({
  positionId: 'p1',
  symbol: 'XAUUSD',
  reason,
  fullyClosed: true,
  exitPrice: '4595.52',
  closedVolume: '0.10',
  netPnl: '100.00',
  ...extra,
});

afterEach(() => {
  useTradeEffects.setState({ effects: [] });
  vi.useRealTimers();
});

describe('a trade moment', () => {
  it('marks an opening at its entry, from the server’s frame', () => {
    expect(tradeEffect('position.created', opened, 1)).toEqual({
      id: 'opened:p1',
      kind: 'opened',
      symbol: 'XAUUSD',
      side: 'BUY',
      price: '4585.52',
      volume: '0.10',
      pnl: null,
      at: 1,
    });
  });

  it('marks a target, a stop, a trail and a stop-out at the exit, with the net result', () => {
    expect(tradeEffect('position.closed', closed('TAKE_PROFIT'), 2)).toMatchObject({
      id: 'target:p1',
      kind: 'target',
      price: '4595.52',
      pnl: '100.00',
    });
    expect(tradeEffect('position.closed', closed('STOP_LOSS', { netPnl: '-50.00' }), 2)?.kind).toBe(
      'stop',
    );
    expect(tradeEffect('position.closed', closed('TRAILING_STOP'), 2)?.kind).toBe('trail');
    expect(tradeEffect('position.closed', closed('LIQUIDATION'), 2)?.kind).toBe('liquidated');
  });

  it('has nothing to show for a close by hand, a partial close, or a frame it cannot read', () => {
    expect(tradeEffect('position.closed', closed('MANUAL'), 3)).toBeNull();
    expect(
      tradeEffect('position.closed', closed('TAKE_PROFIT', { fullyClosed: false }), 3),
    ).toBeNull();
    expect(tradeEffect('position.updated', opened, 3)).toBeNull();
    expect(tradeEffect('position.created', { symbol: 'XAUUSD' }, 3)).toBeNull();
    expect(tradeEffect('position.created', null, 3)).toBeNull();
  });
});

describe('the moments on screen', () => {
  it('keeps one per piece of news, and lets it go after its animation', () => {
    vi.useFakeTimers();
    const effect = tradeEffect('position.created', opened, 1)!;
    useTradeEffects.getState().push(effect);
    useTradeEffects.getState().push(effect);
    expect(useTradeEffects.getState().effects).toHaveLength(1);
    vi.advanceTimersByTime(EFFECT_TTL_MS);
    expect(useTradeEffects.getState().effects).toHaveLength(0);
  });
});
