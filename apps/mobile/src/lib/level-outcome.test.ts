import { describe, expect, it } from 'vitest';
import { outcomeAt, rewardToRisk } from './level-outcome';

const gold = { quoteCurrency: 'USD', contractSize: '100' };
const long = {
  side: 'BUY' as const,
  volume: '0.05',
  entryPrice: '4585.87',
  stopLoss: null,
  takeProfit: '4589.45',
};

describe('what a level would make or lose', () => {
  it('is the engine’s gross P&L, exactly, in the account’s currency', () => {
    expect(outcomeAt(long, gold, '4583.26', 'USD')).toBe('-13.05');
    expect(outcomeAt(long, gold, '4589.45', 'USD')).toBe('17.90');
    expect(outcomeAt({ ...long, side: 'SELL' }, gold, '4583.26', 'USD')).toBe('13.05');
  });

  it('says nothing it cannot say exactly', () => {
    // USDJPY on a USD account: the result is in yen, and the phone has no rate.
    expect(
      outcomeAt(long, { quoteCurrency: 'JPY', contractSize: '100000' }, '155', 'USD'),
    ).toBeNull();
    expect(outcomeAt(long, { quoteCurrency: 'USD' }, '1', 'USD')).toBeNull();
    expect(outcomeAt(long, null, '1', 'USD')).toBeNull();
    expect(outcomeAt(long, gold, 'not a price', 'USD')).toBeNull();
  });
});

describe('reward to risk', () => {
  it('pairs the moved level with the one that stands', () => {
    expect(rewardToRisk(long, gold, 'STOP_LOSS', '4583.26', 'USD')).toBe('1.37');
    expect(
      rewardToRisk({ ...long, takeProfit: null }, gold, 'STOP_LOSS', '4583.26', 'USD'),
    ).toBeNull();
  });

  it('has no ratio for a stop that risks nothing', () => {
    expect(rewardToRisk(long, gold, 'STOP_LOSS', '4586.00', 'USD')).toBeNull();
  });
});
