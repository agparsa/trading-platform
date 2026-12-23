import { describe, expect, it } from 'vitest';
import { LOCK_AFTER_MS, asksAgain, whatCameOfIt } from './lock-rule';

const NOW = 1_800_000_000_000;
const lock = { enabled: true, signedIn: true, leftAt: NOW - LOCK_AFTER_MS, now: NOW };

describe('the lock on the app', () => {
  it('asks after a minute away, and not after a glance at something else', () => {
    expect(asksAgain(lock)).toBe(true);
    expect(asksAgain({ ...lock, leftAt: NOW - LOCK_AFTER_MS + 1 })).toBe(false);
    expect(asksAgain({ ...lock, leftAt: null })).toBe(false);
  });

  it('asks when the clock says it was away for less than no time', () => {
    expect(asksAgain({ ...lock, leftAt: NOW + 3_600_000 })).toBe(true);
  });

  it('asks nobody who has not switched it on, or who is not signed in', () => {
    expect(asksAgain({ ...lock, enabled: false })).toBe(false);
    expect(asksAgain({ ...lock, signedIn: false })).toBe(false);
  });

  it('opens for a match and for nothing else', () => {
    expect(whatCameOfIt({ success: true })).toBe('open');
    for (const error of ['user_cancel', 'authentication_failed', 'lockout', 'timeout', 'unknown']) {
      expect(whatCameOfIt({ success: false, error }), error).toBe('again');
    }
    for (const error of ['not_enrolled', 'passcode_not_set', 'not_available']) {
      expect(whatCameOfIt({ success: false, error }), error).toBe('gone');
    }
    expect(whatCameOfIt({ success: false })).toBe('again');
  });
});
