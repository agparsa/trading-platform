import { describe, expect, it } from 'vitest';
import { stepPrice } from './price-step';

describe('stepPrice', () => {
  it('moves one tick either way, exactly, in the tick’s decimals', () => {
    expect(stepPrice('1.08745', '0.00001', 1)).toBe('1.08746');
    expect(stepPrice('1.08745', '0.00001', -1)).toBe('1.08744');
    expect(stepPrice('4585.12', '0.01', 1)).toBe('4585.13');
    expect(stepPrice('155', '0.001', 1)).toBe('155.001');
  });

  it('snaps a price between ticks to the next tick in that direction', () => {
    expect(stepPrice('1.087455', '0.00001', 1)).toBe('1.08746');
    expect(stepPrice('1.087455', '0.00001', -1)).toBe('1.08745');
    expect(stepPrice('4585.125', '0.05', 1)).toBe('4585.15');
  });

  it('leaves anything that is not a price alone, and never reaches zero', () => {
    expect(stepPrice('', '0.01', 1)).toBeNull();
    expect(stepPrice('abc', '0.01', 1)).toBeNull();
    expect(stepPrice('-1', '0.01', 1)).toBeNull();
    expect(stepPrice('0.01', '0.01', -1)).toBeNull();
    expect(stepPrice('1.5', '0', 1)).toBeNull();
  });
});
