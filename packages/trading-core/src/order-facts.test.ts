import { describe, expect, it } from 'vitest';
import { orderFacts, orderWhy } from './order-facts';

describe('what an order event says', () => {
  it('gives the facts in reading order, whatever order they were written in', () => {
    expect(orderFacts({ timeInForce: 'GTC', price: '4500.00', volume: '1.00' })).toEqual([
      { fact: 'volume', value: '1.00' },
      { fact: 'price', value: '4500.00' },
      { fact: 'timeInForce', value: 'GTC' },
    ]);
  });

  it('leaves out what is absent or empty, and what it has no word for', () => {
    expect(orderFacts({ volume: '1', stopLoss: null, takeProfit: '', venueId: 'x' })).toEqual([
      { fact: 'volume', value: '1' },
    ]);
    expect(orderFacts(null)).toEqual([]);
    expect(orderFacts(undefined)).toEqual([]);
  });

  it('says who and why only when the server did', () => {
    expect(orderWhy({ by: 'SYSTEM', reason: 'INSUFFICIENT_MARGIN' })).toEqual({
      by: 'system',
      reason: 'INSUFFICIENT_MARGIN',
    });
    expect(orderWhy({ by: 7, reason: '' })).toEqual({ by: null, reason: null });
    expect(orderWhy(null)).toEqual({ by: null, reason: null });
  });
});
