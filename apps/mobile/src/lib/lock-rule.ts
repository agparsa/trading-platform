/**
 * When the app asks again who is holding the phone.
 *
 * On opening, and on coming back after a minute behind another app. Not sooner:
 * a trader who looks at a message and returns is the same trader, and a lock that
 * asks every time is a lock that gets switched off.
 */
export const LOCK_AFTER_MS = 60_000;

export function asksAgain(lock: {
  readonly enabled: boolean;
  readonly signedIn: boolean;
  /** When the app went behind another; `null` if it has been in front throughout. */
  readonly leftAt: number | null;
  readonly now: number;
}): boolean {
  if (!lock.enabled || !lock.signedIn || lock.leftAt === null) return false;
  const away = lock.now - lock.leftAt;
  // A clock set back while the app was away proves nothing about how long it was.
  return away < 0 || away >= LOCK_AFTER_MS;
}

/** What came of asking. `gone` — the phone has nothing left to ask with. */
export type Asked = 'open' | 'again' | 'gone';

const NOTHING_TO_ASK_WITH: ReadonlySet<string> = new Set([
  'not_enrolled',
  'passcode_not_set',
  'not_available',
]);

export function whatCameOfIt(result: {
  readonly success: boolean;
  readonly error?: string;
}): Asked {
  if (result.success) return 'open';
  // Never an open door: a phone whose owner took its lock off is a phone anybody
  // can pick up, and the way in is the password.
  return NOTHING_TO_ASK_WITH.has(result.error ?? '') ? 'gone' : 'again';
}
