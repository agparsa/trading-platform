import {
  checkVolume,
  requiredMargin,
  swapAccrual,
  toDecimal,
  type SymbolSpec,
} from '@tp/financial-core';
import { DomainError } from '@tp/shared-types';
import {
  outcomeAt,
  percentOfEquity,
  rewardToRisk as sharedRewardToRisk,
  validatePendingPrice,
  validateProtectiveLevels,
  validateStopLimit,
  volumeForRisk,
} from '@tp/trading-core';
import { money } from './format';
import type { AccountSummary, SymbolRow } from './queries';

/**
 * Order-ticket logic, with no rendering in it.
 *
 * Kept apart from the component so it can be tested directly: these are the
 * rules that decide whether a trader's order is worth sending, and they are
 * worth more than a snapshot test of a form.
 */

export function isDecimalString(value: string): boolean {
  return /^\d+(\.\d+)?$/.test(value.trim());
}

/** Nudge a volume by one lot step, never below the instrument minimum. */
export function stepVolume(spec: SymbolRow, current: string, direction: 1 | -1): string {
  const base = isDecimalString(current) ? toDecimal(current) : toDecimal(spec.minVolume);
  const next = base.plus(toDecimal(spec.volumeStep).mul(direction));
  const floor = toDecimal(spec.minVolume);
  return (next.lt(floor) ? floor : next).toFixed(spec.volumePrecision);
}

/**
 * What is wrong with a volume for this instrument, in the trader's words, or
 * null when nothing is. The same `checkVolume` the API runs.
 */
export function volumeProblem(spec: SymbolRow, volume: string): string | null {
  if (!isDecimalString(volume)) return 'Volume must be a decimal number.';
  const check = checkVolume(spec as SymbolSpec, volume.trim());
  if (check.ok) return null;
  const reasons: Record<string, string> = {
    NOT_POSITIVE: 'Volume must be greater than zero.',
    BELOW_MIN: `Minimum volume for ${spec.code} is ${spec.minVolume} lots.`,
    ABOVE_MAX: `Maximum volume for ${spec.code} is ${spec.maxVolume} lots.`,
    OFF_STEP: `Volume must be a multiple of ${spec.volumeStep}.`,
  };
  return reasons[check.reason ?? ''] ?? 'Invalid volume.';
}

/**
 * The quick sizes under the ticket's volume, as an exchange's lot chips: the
 * first four of the usual round sizes that this instrument accepts — its own
 * minimum, step and maximum decide, by the same check the API runs. Gold
 * offers 0.01, 0.10, 0.50 and 1.00; an index traded in whole lots 1, 2, 5, 10.
 */
export function volumeChips(spec: SymbolRow): string[] {
  const candidates = ['0.01', '0.1', '0.5', '1', '2', '5', '10', '25', '50', '100'];
  const sizes = [spec.minVolume, ...candidates]
    .filter((size) => volumeProblem(spec, size) === null)
    .map((size) => toDecimal(size).toFixed(spec.volumePrecision));
  return [...new Set(sizes)].slice(0, 4);
}

/**
 * The volume a watchlist row's own ticket opens with.
 *
 * The trader's default where it is a volume this instrument accepts, and the
 * instrument's minimum where it is not — a default of 0.10 is no use on an
 * instrument traded in whole lots, and opening on a volume the row would then
 * refuse is a ticket that starts out broken. Never more than the default: a
 * row ticket that rounded a refused default *up* would offer a bigger order
 * than the trader asked for.
 */
export function inlineStartVolume(spec: SymbolRow, preferred: string): string {
  const chosen = volumeProblem(spec, preferred) === null ? preferred : spec.minVolume;
  return toDecimal(chosen).toFixed(spec.volumePrecision);
}

export interface TicketValidation {
  error: string | null;
  volumeOk: boolean;
}

/**
 * Client-side pre-flight.
 *
 * This runs the same `checkVolume` and `validateProtectiveLevels` the API runs,
 * from the same package, so the browser cannot invent a rule the server does not
 * have or miss one it does. It exists to answer the trader in the same keystroke
 * rather than a round trip — the server still validates every order, and its
 * answer is the one that counts.
 */
export function validateTicket(
  spec: SymbolRow | undefined,
  side: 'BUY' | 'SELL',
  volume: string,
  stopLoss: string,
  takeProfit: string,
  executable: string | null,
  trailingDistance = '',
): TicketValidation {
  if (spec === undefined) return { error: null, volumeOk: false };
  const volumeError = volumeProblem(spec, volume);
  if (volumeError !== null) return { error: volumeError, volumeOk: false };

  const sl = stopLoss.trim();
  const tp = takeProfit.trim();
  if (sl !== '' && !isDecimalString(sl)) {
    return { error: 'Stop loss must be a price.', volumeOk: true };
  }
  if (tp !== '' && !isDecimalString(tp)) {
    return { error: 'Take profit must be a price.', volumeOk: true };
  }

  // Without a price to measure against there is nothing to check the levels
  // for; the server will do it at execution.
  if ((sl !== '' || tp !== '') && executable !== null) {
    try {
      validateProtectiveLevels(spec as SymbolSpec, side, executable, {
        stopLoss: sl === '' ? null : sl,
        takeProfit: tp === '' ? null : tp,
      });
    } catch (error) {
      return {
        error: error instanceof DomainError ? error.message : 'Invalid protective levels.',
        volumeOk: true,
      };
    }
  }

  // A trail is a distance, not a level: positive, and nothing to measure
  // against the market. Whether the firm allows it is the server's answer.
  const trail = trailingDistance.trim();
  if (trail !== '' && (!isDecimalString(trail) || !toDecimal(trail).gt(0))) {
    return { error: 'Trailing distance must be a positive price distance.', volumeOk: true };
  }

  return { error: null, volumeOk: true };
}

/**
 * Estimated margin and commission.
 *
 * When the instrument is quoted in a currency other than the account's, this
 * returns '—'. Converting would mean inventing an FX rate the browser does not
 * hold; the server has one and will apply it. A wrong number here is worse than
 * no number.
 */
export interface CostEstimate {
  margin: string;
  commission: string;
  /**
   * One night's financing for this side and volume, signed as the ledger will
   * post it: negative debits, positive credits. Shown per night on purpose —
   * the total depends on how many nights the position is held, which nobody
   * knows at entry, and the platform's triple-swap day charges three at once.
   * `null` when there is nothing to show; `'0'` when the rate is zero.
   */
  swapPerNight: string | null;
  marginAmount: string | null;
}

export function estimateCosts(
  spec: SymbolRow | undefined,
  account: AccountSummary | undefined,
  side: 'BUY' | 'SELL',
  volume: string,
  executable: string | null,
  volumeOk: boolean,
): CostEstimate {
  const blank: CostEstimate = {
    margin: '—',
    commission: '—',
    swapPerNight: null,
    marginAmount: null,
  };
  if (spec === undefined || account === undefined || executable === null || !volumeOk) return blank;
  if (spec.quoteCurrency !== account.currency) return blank;

  try {
    const margin = requiredMargin({
      spec: spec as SymbolSpec,
      volume,
      price: executable,
      accountLeverage: account.leverage,
      accountCurrency: account.currency as SymbolSpec['quoteCurrency'],
      quoteToAccountRate: 1,
    });
    const commission = toDecimal(commissionPerLotFor(spec, account)).mul(toDecimal(volume));
    // The same formula, rate and rounding the worker posts with, for one night.
    const swap = swapAccrual(
      spec as SymbolSpec,
      side,
      volume,
      1,
      account.currency as SymbolSpec['quoteCurrency'],
      1,
    ).round();
    return {
      margin: money(margin.toString(), account.currency),
      commission: money(commission.toFixed(2), account.currency),
      swapPerNight: swap.toString(),
      // The same figure unformatted, for the checks that compare it against
      // the account rather than print it.
      marginAmount: margin.toString(),
    };
  } catch {
    // A spec the browser cannot price is a display problem, not a trading one.
    return blank;
  }
}

/**
 * Pre-flight for a resting order's price.
 *
 * Runs the same `validatePendingPrice` the API runs, from the same package, so
 * the browser cannot invent a rule the server lacks or miss one it has. Its
 * whole job is to catch the mistake that matters: a price on the wrong side of
 * the market is not a resting order at all — it fires on the next tick, and the
 * trader gets a market order they never asked for.
 *
 * Returns the message rather than throwing, because a half-typed price is the
 * normal state of an input the user is still filling in.
 */
/**
 * Pre-flight for a stop-limit's two prices: the same `validateStopLimit` the
 * API runs. The stop must not have been reached yet; the limit may sit either
 * side of it (a cap on the chase above, a pull-back below).
 */
export function validateStopLimitPrices(
  spec: SymbolRow | undefined,
  side: 'BUY' | 'SELL',
  stopPrice: string,
  limitPrice: string,
  quote: { bid: string; ask: string } | undefined,
): string | null {
  const stop = stopPrice.trim();
  const limit = limitPrice.trim();
  if (spec === undefined) return null;
  if (stop === '') return 'Enter the stop price that activates the order.';
  if (limit === '') return 'Enter the limit price it rests at once activated.';
  if (!isDecimalString(stop) || !isDecimalString(limit)) return 'Prices must be decimal numbers.';
  if (quote === undefined) return null;
  try {
    validateStopLimit(spec as SymbolSpec, side, stop, limit, quote);
    return null;
  } catch (error) {
    return error instanceof DomainError ? error.message : 'Invalid price.';
  }
}

export function validateRestingPrice(
  spec: SymbolRow | undefined,
  type: 'LIMIT' | 'STOP',
  side: 'BUY' | 'SELL',
  price: string,
  quote: { bid: string; ask: string } | undefined,
): string | null {
  const trimmed = price.trim();
  if (spec === undefined) return null;
  if (trimmed === '') return 'Enter the price the order should rest at.';
  if (!isDecimalString(trimmed)) return 'Price must be a decimal number.';
  // Without a quote there is nothing to measure the side against; the server
  // has one and will refuse the order if it is wrong.
  if (quote === undefined) return null;

  try {
    validatePendingPrice(spec as SymbolSpec, type, side, trimmed, quote);
    return null;
  } catch (error) {
    return error instanceof DomainError ? error.message : 'Invalid price.';
  }
}

/**
 * What a position would be worth if it closed at `exitPrice`.
 *
 * A thin adapter over `outcomeAt` in `@tp/trading-core`, which is the one
 * implementation of this arithmetic on the platform. It used to live here, and
 * separately in the chart's drag handler, and separately again on the phone —
 * three chances to disagree about a number a trader reads in two places at
 * once while deciding where to put a stop.
 *
 * What stays here is the browser's own rule: when the instrument is quoted in
 * a currency other than the account's, this returns `null` rather than
 * applying an FX rate the browser does not hold. The server has one and will
 * apply it; a wrong number here is worse than no number.
 */
export function projectedOutcome(
  spec: SymbolRow | undefined,
  account: AccountSummary | undefined,
  side: 'BUY' | 'SELL',
  volume: string,
  entryPrice: string | null,
  exitPrice: string,
): string | null {
  if (spec === undefined || account === undefined || entryPrice === null) return null;
  return outcomeAt({
    spec: spec as SymbolSpec,
    side,
    volume,
    entryPrice,
    exitPrice: exitPrice.trim(),
    accountCurrency: account.currency,
    // The browser holds no rate. Same currency means one; anything else means
    // no answer rather than a guessed one.
    quoteToAccountRate: spec.quoteCurrency === account.currency ? '1' : null,
  });
}

/**
 * Reward divided by risk. `@tp/trading-core` again — see `projectedOutcome`.
 */
export const rewardToRisk = sharedRewardToRisk;

/**
 * A projected loss or gain as a percentage of the account's equity.
 *
 * The number a trader actually manages by: "two percent" is a rule people
 * follow, and "eighty-four dollars" is not.
 */
export function riskPercent(
  amount: string | null,
  account: AccountSummary | undefined,
  equity: string | null | undefined,
): string | null {
  if (account === undefined || equity === null || equity === undefined) return null;
  return percentOfEquity(amount, equity);
}

/**
 * The volume at which this ticket's stop would cost `amount` — "size by risk".
 *
 * `volumeForRisk` in `@tp/trading-core` does the arithmetic and rounds down to
 * the lot step, so the loss at the stop is never more than was named; what
 * stays here is the browser's rule about rates (see `projectedOutcome`).
 * `null` while there is no entry, no stop on the losing side, an amount that
 * buys less than the minimum lot, or an account in another currency.
 */
export function sizeForRisk(
  spec: SymbolRow | undefined,
  account: AccountSummary | undefined,
  side: 'BUY' | 'SELL',
  entryPrice: string | null,
  stopLoss: string,
  amount: string,
): string | null {
  if (spec === undefined || account === undefined || entryPrice === null) return null;
  if (stopLoss.trim() === '' || amount.trim() === '') return null;
  const volume = volumeForRisk({
    spec: spec as SymbolSpec,
    side,
    entryPrice,
    stopPrice: stopLoss.trim(),
    riskAmount: amount.trim(),
    accountCurrency: account.currency,
    quoteToAccountRate: spec.quoteCurrency === account.currency ? '1' : null,
  });
  if (volume === null) return null;
  // As the lot step writes it: 0.08, not 0.080000.
  return toDecimal(volume).toFixed(Math.max(0, toDecimal(spec.volumeStep).decimalPlaces()));
}

/**
 * The commission per lot this account pays on this instrument: its fee
 * schedule's rate for the instrument, else the schedule's default, else the
 * instrument's own — the order the server resolves it in (`FeesService`).
 */
export function commissionPerLotFor(
  spec: Pick<SymbolRow, 'code' | 'commissionPerLot'>,
  account: Pick<AccountSummary, 'commission'> | undefined,
): string {
  const schedule = account?.commission ?? null;
  if (schedule === null) return spec.commissionPerLot;
  return schedule.bySymbol[spec.code] ?? schedule.default ?? spec.commissionPerLot;
}

/**
 * When an order is large enough to be worth a pause (§86).
 *
 * Shares of the account, not absolute sizes: a fixed lot threshold would fire
 * constantly on a small account and never on a large one. One definition for
 * every place an order can start — the ticket and the chart's quick-trade box
 * — so one-click on either can never skip the pause the other would take.
 */
export const LARGE_ORDER_MARGIN_SHARE = 0.5;
export const LARGE_ORDER_RISK_SHARE = 0.1;

export function largeOrder(
  marginNeeded: string | null,
  freeMargin: string | null | undefined,
  riskShare: string | null,
): { kind: 'margin' | 'risk'; share: number } | null {
  if (freeMargin != null && marginNeeded !== null && toDecimal(freeMargin).gt(0)) {
    const share = toDecimal(marginNeeded).div(toDecimal(freeMargin));
    if (share.gte(LARGE_ORDER_MARGIN_SHARE)) {
      return { kind: 'margin', share: Math.round(share.mul(100).toNumber()) };
    }
  }
  if (riskShare !== null && toDecimal(riskShare).gte(LARGE_ORDER_RISK_SHARE * 100)) {
    return { kind: 'risk', share: Number(riskShare) };
  }
  return null;
}
