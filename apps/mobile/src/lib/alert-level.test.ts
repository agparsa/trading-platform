import { describe, expect, it } from 'vitest';
import { awayFrom, conditionFor, isLevel, levelAt, nearest } from './alert-level';

describe('the level of a price alert', () => {
  it('waits for a rise to a level above the price, and a fall to one below', () => {
    expect(conditionFor('4600', '4585.10')).toBe('ABOVE');
    expect(conditionFor(' 4500.5 ', '4585.10')).toBe('BELOW');
  });

  it('has nothing to wait for at the price itself, however it is written', () => {
    expect(conditionFor('4585.1', '4585.10')).toBeNull();
    expect(conditionFor('4585.10', '4585.1')).toBeNull();
  });

  it.each(['', ' ', '0', '0.00', '-4600', '4,600', '4600.', 'gold', '1e3'])(
    'does not take %j for a price',
    (typed) => {
      expect(isLevel(typed)).toBe(false);
      expect(conditionFor(typed, '4585.10')).toBeNull();
      expect(awayFrom(typed, '4585.10')).toBeNull();
    },
  );

  it('says how far, by share of the price', () => {
    expect(awayFrom('4600', '4585.10')).toBe('0.32%');
    expect(awayFrom('4500', '4585.10')).toBe('1.86%');
  });

  it('suggests a level to the decimals the instrument is quoted in', () => {
    expect(levelAt('4585.10', '1', 2)).toBe('4630.95');
    expect(levelAt('4585.10', '-0.5', 2)).toBe('4562.17');
    expect(levelAt('1.09342', '0.5', 5)).toBe('1.09889');
    expect(levelAt('162.5', '1', 3)).toBe('164.125');
    // Whatever it suggests can be waited for.
    expect(conditionFor(levelAt('4585.10', '-1', 2), '4585.10')).toBe('BELOW');
  });

  it('knows which alert the price is nearest to, across instruments', () => {
    const alerts = [
      { symbol: 'XAUUSD', price: '4700' },
      { symbol: 'EURUSD', price: '1.0940' },
      { symbol: 'NOQUOTE', price: '10' },
    ];
    const bids: Record<string, string> = { XAUUSD: '4585.10', EURUSD: '1.0934' };
    expect(nearest(alerts, (symbol) => bids[symbol])).toEqual({ alert: alerts[1], away: '0.05%' });
    expect(nearest(alerts, () => undefined)).toBeNull();
    expect(nearest([], () => '1')).toBeNull();
  });
});
