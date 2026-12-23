import { Money, toDecimal } from '@tp/financial-core';
import { groupDigits } from './format';
import type { MessageKey } from './messages';

/** Why an amount cannot be sent, in words that say what would do. */
export interface AmountProblem {
  readonly key: MessageKey;
  /** An amount to be written into it, as the server wrote it. */
  readonly amount?: string;
}

export interface AmountLimits {
  readonly minimum?: string | undefined;
  readonly maximum?: string | undefined;
  /** What is left of a daily limit; `null` where there is none. */
  readonly leftToday?: string | null | undefined;
  /** What there is to take it from; `null` when the phone does not know. */
  readonly available?: string | null | undefined;
  /** Decimal places the server takes: two, or ten for a transfer between ledgers. */
  readonly places?: 2 | 10;
}

/**
 * Whether an amount can be sent, compared as decimals and never as floats.
 *
 * The server decides, and says so again. This is what lets the button say why it
 * cannot be pressed instead of sending somebody on a trip to find out.
 */
export function amountProblem(typed: string, limits: AmountLimits): AmountProblem | null {
  const text = typed.trim();
  if (text === '') return { key: 'wallet.enterAmount' };
  const form = limits.places === 10 ? /^\d{1,15}(\.\d{1,10})?$/ : /^\d{1,15}(\.\d{1,2})?$/;
  if (!form.test(text)) return { key: 'wallet.amountForm' };
  const amount = toDecimal(text);
  if (amount.lte(0)) return { key: 'wallet.positive' };
  if (limits.available != null && amount.gt(toDecimal(limits.available))) {
    return { key: 'wallet.notThatMuch', amount: limits.available };
  }
  if (limits.minimum !== undefined && amount.lt(toDecimal(limits.minimum))) {
    return { key: 'wallet.atLeast', amount: limits.minimum };
  }
  if (limits.leftToday != null && amount.gt(toDecimal(limits.leftToday))) {
    return { key: 'wallet.leftToday', amount: limits.leftToday };
  }
  if (limits.maximum !== undefined && amount.gt(toDecimal(limits.maximum))) {
    return { key: 'wallet.atMost', amount: limits.maximum };
  }
  return null;
}

/**
 * The most that can be asked for: what there is, no more than is allowed at a
 * time or left today, and cut to the cent. Never rounded: half a cent rounded up
 * is half a cent that is not there.
 */
export function mostOf(available: string, limits: Pick<AmountLimits, 'maximum' | 'leftToday'>) {
  let most = toDecimal(available);
  for (const limit of [limits.maximum, limits.leftToday]) {
    if (limit != null && most.gt(toDecimal(limit))) most = toDecimal(limit);
  }
  const whole = /^(-?\d+)(?:\.(\d{1,2}))?/.exec(most.toFixed());
  if (whole === null || most.lte(0)) return '0';
  return `${whole[1]}.${(whole[2] ?? '').padEnd(2, '0')}`;
}

/** "1,250.40": to the cent, or to whatever the currency's smallest coin is. */
export function amountText(value: string, currency: string): string {
  try {
    return groupDigits(Money.of(value, currency).toString());
  } catch {
    // A currency this version of the app has not heard of: the server's own figure.
    return groupDigits(value);
  }
}

/** "1,250.40 USD". */
export function moneyText(value: string, currency: string): string {
  return `${amountText(value, currency)} ${currency}`;
}

const GOING: ReadonlySet<string> = new Set([
  'REQUESTED',
  'UNDER_REVIEW',
  'APPROVED',
  'PROCESSING',
  'REQUIRES_ACTION',
]);

/** How a deposit's or a withdrawal's state reads at a glance: on its way, done, or not to be. */
export function standing(status: string): 'going' | 'done' | 'ended' {
  if (GOING.has(status)) return 'going';
  return status === 'PAID' || status === 'SUCCEEDED' ? 'done' : 'ended';
}
