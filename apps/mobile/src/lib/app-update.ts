/** A version of the app that can be downloaded, as the file beside it says. */
export interface AppVersion {
  readonly version: string;
  /** Android's own number, which only ever goes up. */
  readonly versionCode: number;
  readonly url: string;
  /** What changed, in the owner's words; may be empty. */
  readonly notes: string;
}

/** Where the app is handed out, under the platform's own address. */
const DOWNLOADS = '/download/';
/** A name, and nothing that could lead out of the folder. */
const FILE = /^GoTrade-(\d+\.\d+\.\d+)\.apk$/;

/**
 * What `latest.json` says, or `null` for anything that does not say it properly.
 *
 * It names a file and never an address. The app sends people to whatever it finds
 * here to install something, so the address is built from the one the app already
 * talks to, and a file that has been tampered with can at most name another file in
 * the same folder.
 */
export function readVersion(value: unknown, origin: string): AppVersion | null {
  if (typeof value !== 'object' || value === null) return null;
  const { versionCode, file, notes } = value as Record<string, unknown>;
  if (typeof versionCode !== 'number' || !Number.isInteger(versionCode) || versionCode < 1) {
    return null;
  }
  const named = typeof file === 'string' ? FILE.exec(file) : null;
  if (named === null) return null;
  return {
    version: named[1] ?? '',
    versionCode,
    url: `${origin.replace(/\/+$/, '')}${DOWNLOADS}${named[0]}`,
    notes: typeof notes === 'string' ? notes.trim().slice(0, 400) : '',
  };
}

/** Asked afresh every hour: the file is served from a cache that keeps it for a day. */
export function versionUrl(origin: string, now: number): string {
  return `${origin.replace(/\/+$/, '')}${DOWNLOADS}latest.json?hour=${Math.floor(now / 3_600_000)}`;
}

/** Whether somebody has an older one. An app that does not know its own number says no. */
export function isNewer(latest: AppVersion, installed: number | null): boolean {
  return installed !== null && Number.isFinite(installed) && latest.versionCode > installed;
}
