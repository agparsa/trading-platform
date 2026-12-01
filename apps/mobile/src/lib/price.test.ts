import { describe, expect, it } from 'vitest';
import { fixPrice, higherOf, lowerOf, pointsBetween, splitPips, spreadPoints } from './price';

describe('fixPrice', () => {
  it('pads to the instrument precision', () => {
    expect(fixPrice('0.7158', 5)).toBe('0.71580');
    expect(fixPrice('4585', 2)).toBe('4585.00');
    expect(fixPrice('151.2', 3)).toBe('151.200');
  });

  it('never cuts a digit the server sent', () => {
    expect(fixPrice('0.715812', 5)).toBe('0.715812');
  });

  it('leaves what it cannot read alone', () => {
    expect(fixPrice('—', 5)).toBe('—');
    expect(fixPrice('1.2', undefined)).toBe('1.2');
  });

  it('spells a whole-number precision without a point', () => {
    expect(fixPrice('77640', 0)).toBe('77640');
  });
});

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

describe('spreadPoints', () => {
  it('counts the spread in the instrument’s smallest step', () => {
    expect(spreadPoints('0.00002', 5)).toBe('2');
    expect(spreadPoints('0.0001', 5)).toBe('10');
    expect(spreadPoints('0.18', 2)).toBe('18');
    expect(spreadPoints('7.2', 2)).toBe('720');
    expect(spreadPoints('0.012', 3)).toBe('12');
  });

  it('keeps a fraction of a point rather than rounding it away', () => {
    expect(spreadPoints('0.000025', 5)).toBe('2.5');
  });

  it('says nothing it cannot work out', () => {
    expect(spreadPoints('0.00002', undefined)).toBeNull();
    expect(spreadPoints('-', 5)).toBeNull();
  });
});

describe('pointsBetween', () => {
  it('counts the move in points, signed', () => {
    expect(pointsBetween('93.000', '93.439', 3)).toBe('+439');
    expect(pointsBetween('1.08750', '1.08597', 5)).toBe('-153');
    expect(pointsBetween('3627.48', '3627.48', 2)).toBe('0');
    expect(pointsBetween('1', '2', undefined)).toBeNull();
  });
});

describe('lowerOf / higherOf', () => {
  it('compares exactly and tolerates a missing side', () => {
    expect(lowerOf('89.908', '89.91')).toBe('89.908');
    expect(higherOf('93.776', '93.7761')).toBe('93.7761');
    expect(lowerOf(null, '1.5')).toBe('1.5');
    expect(higherOf('2', undefined)).toBe('2');
  });
});
