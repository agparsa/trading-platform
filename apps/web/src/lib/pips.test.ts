import { describe, expect, it } from 'vitest';
import { padPrice, splitPips } from './pips';

describe('splitPips', () => {
  it('draws a fractional pip small and the two before it large', () => {
    expect(splitPips('1.08744', 5)).toEqual({ head: '1.08', pips: '74', tail: '4' });
    expect(splitPips('151.237', 3)).toEqual({ head: '151.', pips: '23', tail: '7' });
    expect(splitPips('0.7158', 5)).toEqual({ head: '0.71', pips: '58', tail: '0' });
  });
  it('draws the last two digits large otherwise, grouped', () => {
    expect(splitPips('4585.18', 2)).toEqual({ head: '4,585.', pips: '18', tail: '' });
    expect(splitPips('77640.19', 2)).toEqual({ head: '77,640.', pips: '19', tail: '' });
  });
  it('steps over the decimal point when a pip straddles it', () => {
    expect(splitPips('4585.1', 1)).toEqual({ head: '4,58', pips: '5.1', tail: '' });
  });
});

describe('padPrice', () => {
  it('pads to the precision and never cuts a digit the server sent', () => {
    expect(padPrice('4585', 2)).toBe('4,585.00');
    expect(padPrice('0.715812', 5)).toBe('0.715812');
  });
});
