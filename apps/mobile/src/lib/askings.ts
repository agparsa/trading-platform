import * as Crypto from 'expo-crypto';
import { Asking, mayHaveHappened } from '@tp/api-client';
import { refusalText, type MessageKey, type Translate } from './messages';

const newKey = () => Crypto.randomUUID();

/**
 * Orders, closes and levels. Held for the whole app rather than by a screen: the
 * ticket somebody leaves after a lost answer and opens again is the same decision.
 */
export const trading = new Asking({ holdForMs: 2 * 60_000, newKey });

/** Deposits, withdrawals and transfers, which people take longer to try again. */
export const money = new Asking({ holdForMs: 10 * 60_000, newKey });

/**
 * What to say when something that was asked for did not come back done: the
 * server's reason, or, when nothing came back at all, that it may have happened and
 * that pressing again is safe.
 */
export function outcomeText(caught: unknown, fallback: MessageKey, t: Translate): string {
  return mayHaveHappened(caught) ? t('common.lost') : refusalText(caught, fallback, t);
}
