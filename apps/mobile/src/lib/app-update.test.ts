import { describe, expect, it } from 'vitest';
import { isNewer, readVersion, versionUrl } from './app-update';

const ORIGIN = 'https://devopss.ir';
const good = { versionCode: 44, file: 'GoTrade-2.2.0.apk', notes: ' Faster orders. ' };

describe('a newer version of the app', () => {
  it('is read from the file beside the download', () => {
    expect(readVersion(good, `${ORIGIN}/`)).toEqual({
      version: '2.2.0',
      versionCode: 44,
      url: 'https://devopss.ir/download/GoTrade-2.2.0.apk',
      notes: 'Faster orders.',
    });
    expect(readVersion({ ...good, notes: undefined }, ORIGIN)?.notes).toBe('');
  });

  it('is only ever a file in the platform’s own folder', () => {
    for (const file of [
      'https://elsewhere.example/GoTrade-2.2.0.apk',
      '../GoTrade-2.2.0.apk',
      '//elsewhere.example/GoTrade-2.2.0.apk',
      'GoTrade-2.2.0.apk?to=elsewhere',
      'GoTrade-2.2.0.apk#x',
      'Other-2.2.0.apk',
      'GoTrade-2.2.0.exe',
      '',
      7,
      undefined,
    ]) {
      expect(readVersion({ ...good, file }, ORIGIN), String(file)).toBeNull();
    }
  });

  it('is nothing when the answer is not one', () => {
    for (const value of [null, undefined, 'x', [], {}, { ...good, versionCode: '44' }]) {
      expect(readVersion(value, ORIGIN)).toBeNull();
    }
    expect(readVersion({ ...good, versionCode: 4.5 }, ORIGIN)).toBeNull();
    expect(readVersion({ ...good, versionCode: 0 }, ORIGIN)).toBeNull();
  });

  it('is newer by Android’s own number, and never by a guess', () => {
    const latest = readVersion(good, ORIGIN);
    if (latest === null) throw new Error('unreadable');
    expect(isNewer(latest, 43)).toBe(true);
    expect(isNewer(latest, 44)).toBe(false);
    expect(isNewer(latest, 45)).toBe(false);
    expect(isNewer(latest, null)).toBe(false);
    expect(isNewer(latest, Number.NaN)).toBe(false);
  });

  it('is asked for past the cache, once an hour', () => {
    const at = Date.UTC(2026, 11, 23, 16, 5);
    expect(versionUrl(ORIGIN, at)).toBe(versionUrl(`${ORIGIN}/`, at + 60_000));
    expect(versionUrl(ORIGIN, at)).not.toBe(versionUrl(ORIGIN, at + 3_600_000));
    expect(versionUrl(ORIGIN, at)).toMatch(
      /^https:\/\/devopss\.ir\/download\/latest\.json\?hour=\d+$/,
    );
  });
});
