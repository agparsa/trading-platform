import { describe, expect, it } from 'vitest';
import { groupDigits } from './format';

describe('groupDigits', () => {
  it('groups the whole part and keeps the fraction exactly', () => {
    expect(groupDigits('100000.00')).toBe('100,000.00');
    expect(groupDigits('-1234567.891')).toBe('-1,234,567.891');
    expect(groupDigits('999')).toBe('999');
  });
  it('keeps a currency or percent after the figure', () => {
    expect(groupDigits('45831.10 USD')).toBe('45,831.10 USD');
    expect(groupDigits('7272.68%')).toBe('7,272.68%');
  });
  it('leaves anything that is not a plain decimal alone', () => {
    expect(groupDigits('1:100')).toBe('1:100');
    expect(groupDigits('BUY 0.1 XAUUSD')).toBe('BUY 0.1 XAUUSD');
    expect(groupDigits('n/a')).toBe('n/a');
  });
});
