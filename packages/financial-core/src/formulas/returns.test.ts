import { describe, expect, it } from 'vitest';
import { priceMovePercent, returnOnMarginPercent, tradeCardReturn } from './returns';

const at = (side: 'BUY' | 'SELL', entryPrice: string, exitPrice: string) => ({
  side,
  entryPrice,
  exitPrice,
});

describe('a closed trade as a percentage', () => {
  it('is the move over the margin, for a long that lost', () => {
    const value = (entry: string, exit: string) =>
      returnOnMarginPercent({ ...at('BUY', entry, exit), marginRate: '0.01' }).toFixed(2);
    expect(value('3630.79', '3623.39')).toBe('-20.38');
    expect(value('3697.87', '3679.88')).toBe('-48.65');
  });

  it('is the mirror image for a short', () => {
    expect(priceMovePercent(at('SELL', '100', '90')).toFixed(2)).toBe('10.00');
    expect(priceMovePercent(at('SELL', '100', '110')).toFixed(2)).toBe('-10.00');
  });

  it('refuses a price or a rate nothing can be divided by', () => {
    expect(() => priceMovePercent(at('BUY', '0', '1'))).toThrow(RangeError);
    expect(() => returnOnMarginPercent({ ...at('BUY', '1', '1'), marginRate: '0' })).toThrow(
      RangeError,
    );
  });
});

describe("a share card's figure", () => {
  it('is on the margin that applied, and names its leverage', () => {
    expect(tradeCardReturn(at('BUY', '100', '101'), { marginRate: '0.02' }, 500)).toEqual({
      percent: '+50.00',
      winning: true,
      leverage: '1:50',
    });
  });

  it('is the plain move, and says no leverage, when either is unknown', () => {
    expect(tradeCardReturn(at('BUY', '100', '99'), null, 100)).toEqual({
      percent: '-1.00',
      winning: false,
      leverage: null,
    });
  });

  it('never shows a minus zero, nor a figure it could not work out', () => {
    expect(tradeCardReturn(at('BUY', '100000', '99999.99'), null, null).percent).toBe('0.00');
    expect(tradeCardReturn(at('BUY', '0', '1'), null, null).percent).toBe('—');
  });
});
