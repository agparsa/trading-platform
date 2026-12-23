import { describe, expect, it } from 'vitest';
import { briefMoment, clockTime, dayHeading, groupDigits, shortDay, shortMoment } from './format';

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

describe('dates', () => {
  // Built from local parts, so the test holds in any time zone.
  const local = new Date(2026, 11, 2, 9, 5).toISOString();

  it('spells the month, so the day and month cannot be swapped', () => {
    expect(shortDay(local)).toBe('2 Dec 2026');
  });

  it('adds a 24-hour time', () => {
    expect(shortMoment(local)).toBe('2 Dec 2026, 09:05');
    expect(shortMoment(new Date(2026, 11, 2, 9, 5, 7).toISOString(), true)).toBe(
      '2 Dec 2026, 09:05:07',
    );
  });

  it('leaves the year out of a recent list, and puts it back for another year', () => {
    expect(briefMoment(local, new Date(2026, 11, 23))).toBe('2 Dec, 09:05');
    expect(briefMoment(local, new Date(2027, 0, 3))).toBe('2 Dec 2026, 09:05');
    expect(briefMoment('nonsense')).toBe('—');
  });

  it('says nothing rather than "Invalid Date"', () => {
    expect(shortDay('not a date')).toBe('—');
    expect(shortMoment('')).toBe('—');
  });
});

describe('times and day headings', () => {
  it('writes a 24-hour clock', () => {
    const at = new Date(2026, 11, 2, 15, 4, 9).getTime();
    expect(clockTime(at)).toBe('15:04');
    expect(clockTime(at, true)).toBe('15:04:09');
    expect(clockTime('nonsense')).toBe('—');
  });

  it('heads a day with its weekday, day and month', () => {
    expect(dayHeading('2026-12-02')).toBe('Wed 2 Dec');
    expect(dayHeading('not-a-day')).toBe('not-a-day');
  });
});
