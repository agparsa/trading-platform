import { describe, expect, it } from 'vitest';
import { shortUtcTime } from './format';

describe('shortUtcTime', () => {
  const now = new Date('2026-12-13T18:00:00Z');
  it('is the clock alone for today', () => {
    expect(shortUtcTime('2026-12-13T15:11:34.120Z', now)).toBe('15:11:34');
  });
  it('is month-day and minutes for any other day', () => {
    expect(shortUtcTime('2026-12-10T09:05:59Z', now)).toBe('12-10 09:05');
  });
});
