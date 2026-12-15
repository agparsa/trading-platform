import { describe, expect, it } from 'vitest';
import { passwordStrength } from './password-strength';

describe('passwordStrength', () => {
  it('is empty for nothing and weak below the minimum, whatever the mix', () => {
    expect(passwordStrength('')).toBe(0);
    expect(passwordStrength('Ab1!Ab1!')).toBe(1);
  });

  it('rewards length and variety once the minimum is met', () => {
    expect(passwordStrength('abcdefghijkl')).toBe(2);
    expect(passwordStrength('abcdefghijklmnop')).toBe(3);
    expect(passwordStrength('Abcdefgh123!')).toBe(3);
    expect(passwordStrength('Abcdefgh1234!xyz')).toBe(4);
  });
});
