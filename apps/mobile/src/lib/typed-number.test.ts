import { describe, expect, it } from 'vitest';
import { asciiDigits, typedNumber } from './typed-number';

describe('a number as it was typed', () => {
  it.each([
    ['0.10', '0.10'],
    ['۰٫۱۰', '0.10'],
    ['٤٦٠٠٫٥', '4600.5'],
    ['0,5', '0.5'],
    ['1234,5', '1234.5'],
    [' 12 000 ', '12000'],
    ['۱۲٬۰۰۰', '12000'],
    ['\u200e100', '100'],
    ['', ''],
    // Half way through typing one.
    ['3.', '3.'],
    ['3,', '3.'],
    [',5', '.5'],
  ])('reads %j as %j', (typed, meant) => {
    expect(typedNumber(typed)).toBe(meant);
  });

  it('does not guess whether 1,000 is one or a thousand', () => {
    expect(typedNumber('1,000')).toBe('1,000');
    expect(typedNumber('250,000')).toBe('250,000');
  });

  it('leaves what is not a number for the field to say so', () => {
    expect(typedNumber('1,000.50')).toBe('1,000.50');
    expect(typedNumber('1.2.3')).toBe('1.2.3');
    expect(typedNumber('abc')).toBe('abc');
    expect(typedNumber('-5')).toBe('-5');
  });

  it('turns only the digits of a code', () => {
    expect(asciiDigits('۱۲۳۴۵۶')).toBe('123456');
    expect(asciiDigits('SZ5S-KGMW-HVQ4')).toBe('SZ5S-KGMW-HVQ4');
  });
});
