import { describe, expect, it } from 'vitest';
import { effectiveLeverage } from './leverage';

describe('the leverage an instrument is margined at', () => {
  it('is the account’s when the instrument allows it', () => {
    expect(effectiveLeverage({ marginRate: '0.002' }, 100)).toBe('1:100');
  });

  it('is the instrument’s when that is stricter', () => {
    expect(effectiveLeverage({ marginRate: '0.05' }, 500)).toBe('1:20');
  });

  it('says nothing without an account', () => {
    expect(effectiveLeverage({ marginRate: '0.01' }, undefined)).toBe('—');
    expect(effectiveLeverage({ marginRate: '0.01' }, 0)).toBe('—');
  });
});
