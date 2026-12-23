import { describe, expect, it, vi } from 'vitest';
import { alertsChanged, askAgainAfter, onAlertsChanged, reached } from './alert-watch';

const alert = (id: string, over: Partial<Parameters<typeof reached>[0][number]> = {}) => ({
  id,
  symbol: 'XAUUSD',
  condition: 'ABOVE' as const,
  source: 'BID' as const,
  price: '4600',
  ...over,
});

describe('noticing that a waiting alert may have gone off', () => {
  it('asks when the price is at the level or past it, on the side the alert watches', () => {
    const waiting = [
      alert('rises'),
      alert('falls', { condition: 'BELOW', price: '4590' }),
      alert('ask', { source: 'ASK', price: '4600.2' }),
    ];
    const ids = (bid: string, ask: string) =>
      reached(waiting, { XAUUSD: { bid, ask } }, {}).map((one) => one.id);
    expect(ids('4595.00', '4595.16')).toEqual([]);
    expect(ids('4600.00', '4600.16')).toEqual(['rises']);
    expect(ids('4600.10', '4600.26')).toEqual(['rises', 'ask']);
    expect(ids('4589.99', '4590.15')).toEqual(['falls']);
  });

  it('looks only at what moved since it last looked', () => {
    const quote = { bid: '4601', ask: '4601.2' };
    expect(reached([alert('rises')], { XAUUSD: quote }, { XAUUSD: quote })).toEqual([]);
    expect(reached([alert('rises')], { XAUUSD: { ...quote } }, { XAUUSD: quote })).toHaveLength(1);
    expect(reached([alert('rises')], { EURUSD: quote }, {})).toEqual([]);
  });

  it('gives the server longer each time it is asked, and never stops for good', () => {
    const waits = [0, 1, 2, 3, 40].map(askAgainAfter);
    expect(waits).toEqual([...waits].sort((a, b) => a - b));
    expect(waits[0]).toBeGreaterThanOrEqual(1_000);
    expect(waits.at(-1)).toBe(30_000);
  });

  it('tells whoever shows the list that it changed, until they stop listening', () => {
    const heard = vi.fn();
    const stop = onAlertsChanged(heard);
    alertsChanged();
    stop();
    alertsChanged();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
