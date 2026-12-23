import type { positionView } from './position-view';
import type { OrderSide } from '@tp/shared-types';

/**
 * A command that is done, and what it leaves behind.
 *
 * `result` is true the moment this exists: the change is committed. `after`
 * settles when the paperwork is finished — other instances told, the audit row
 * written, the trader's phone notified — and never rejects for a reason the
 * caller could act on.
 */
export interface Answered<T> {
  readonly result: T;
  readonly after: Promise<void>;
}

/** For an answer with no paperwork of its own. */
export const NOTHING_LEFT: Promise<void> = Promise.resolve();

/** An answer read back from an earlier attempt, whose paperwork that attempt did. */
export const replayed = <T>(result: T): Answered<T> => ({ result, after: NOTHING_LEFT });

export interface OpenPositionRequest {
  readonly accountId: string;
  readonly symbol: string;
  readonly side: OrderSide;
  /** Volume in lots, as a decimal string. */
  readonly volume: string;
  readonly stopLoss?: string | null;
  readonly takeProfit?: string | null;
  /**
   * A trailing stop from the fill onward, in price units. The ratchet anchors
   * on the executable exit price at the fill, exactly as a trail set on an
   * open position anchors on the price when it is set.
   */
  readonly trailingStopDistance?: string | null;
}

export interface ClosePositionRequest {
  readonly positionId: string;
  /** Omitted or null closes the whole position. */
  readonly volume?: string | null;
}

export interface ModifyPositionRequest {
  readonly positionId: string;
  /** `undefined` leaves the level alone; `null` removes it. */
  readonly stopLoss?: string | null;
  readonly takeProfit?: string | null;
  readonly trailingStopDistance?: string | null;
}

export interface OrderResult {
  orderId: string;
  positionId: string | null;
  status: string;
  symbol: string;
  side: OrderSide;
  volume: string;
  price: string;
  executedAt: string;
  /**
   * The position a market fill opened, in the shape `GET /positions` serves —
   * so a screen can show it on the answer instead of after a second request.
   * Absent for a resting order and for one routed to a venue.
   */
  position?: ReturnType<typeof positionView>;
}

/**
 * What a close-all actually did.
 *
 * Not atomic, and the shape says so: each close takes its own lock, quote and
 * ledger entry, so some can succeed while others do not. Reporting per
 * position is the honest alternative to a boolean that would have to lie.
 */
export interface CloseAllResult {
  /**
   * How many the command set out to close: every open position, or the number
   * named — including names that turned out not to be open, which appear in
   * `refused`.
   */
  asked: number;
  closed: CloseResult[];
  /** The ones still open, each with the reason it could not be closed. */
  refused: { positionId: string; code: string; message: string }[];
}

export interface CloseResult {
  positionId: string;
  closedVolume: string;
  remainingVolume: string;
  exitPrice: string;
  grossPnl: string;
  /** Opening-leg commission apportioned to the closed volume. */
  entryCommission: string;
  /** Closing-leg commission, the only one this close charges. */
  exitCommission: string;
  /** entryCommission + exitCommission. */
  commission: string;
  swap: string;
  /** grossPnl - commission + swap: the round trip's contribution to balance. */
  netPnl: string;
  balanceAfter: string;
  closeReason: string;
  fullyClosed: boolean;
}

export interface PlacePendingRequest {
  readonly accountId: string;
  readonly symbol: string;
  readonly side: OrderSide;
  /**
   * LIMIT rests on the favourable side of the market, STOP on the far side.
   * STOP_LIMIT waits as a stop on `stopPrice`, then rests as a limit on `price`.
   */
  readonly type: 'LIMIT' | 'STOP' | 'STOP_LIMIT';
  readonly volume: string;
  /** The price the order rests at, as a decimal string; for a STOP_LIMIT, its limit. */
  readonly price: string;
  /** A STOP_LIMIT's stop. Required for that type, refused for the others. */
  readonly stopPrice?: string;
  readonly stopLoss?: string | null;
  readonly takeProfit?: string | null;
  /** Carried on the order; the position opens with it when the order fills. */
  readonly trailingStopDistance?: string | null;
  /** GTC rests indefinitely, DAY until the next trading-server midnight, GTD until `expiresAt`. */
  readonly timeInForce?: 'GTC' | 'DAY' | 'GTD';
  /** Required for GTD, ignored otherwise. Epoch milliseconds. */
  readonly expiresAt?: number | null;
}

export interface ModifyPendingRequest {
  readonly orderId: string;
  /** `undefined` leaves a field alone; `null` clears a protective level. */
  readonly price?: string;
  /** A STOP_LIMIT's stop, only while it has not been reached. */
  readonly stopPrice?: string;
  readonly volume?: string;
  readonly stopLoss?: string | null;
  readonly takeProfit?: string | null;
}

export interface PendingOrderResult {
  orderId: string;
  status: string;
  symbol: string;
  side: OrderSide;
  type: string;
  volume: string;
  /** The resting price; for a STOP_LIMIT, the limit. */
  price: string;
  /** A STOP_LIMIT's stop; `null` for every other type. */
  stopPrice: string | null;
  /**
   * When a STOP_LIMIT's stop was reached and it began resting as a limit
   * (ISO 8601); `null` while it waits, and on every other type.
   */
  activatedAt: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  /** The trail the position will open with when this fills, if one was asked for. */
  trailingStopDistance: string | null;
  timeInForce: string;
  expiresAt: string | null;
  createdAt: string;
}

/**
 * What a trader would be committing to, before they commit to it.
 *
 * §14 asks the order ticket to show the estimated commission and margin before
 * submission. The figures come from the server, computed by the same functions
 * that will execute the order, because the alternative — reimplementing margin
 * and commission in the client — is money arithmetic in JavaScript floats on
 * three platforms that will drift apart.
 */
export interface OrderPreview {
  readonly symbol: string;
  readonly side: OrderSide;
  /** After snapping down to the lot grid, which is what will actually trade. */
  readonly volume: string;
  /** The side of the spread this order would cross. */
  readonly price: string;
  readonly bid: string;
  readonly ask: string;
  readonly spread: string;
  readonly notional: string;
  readonly requiredMargin: string;
  readonly estimatedCommission: string;
  readonly accountCurrency: string;

  /** Free margin as it stands, and what would be left. */
  readonly freeMarginBefore: string;
  readonly freeMarginAfter: string;
  readonly marginLevelAfter: string | null;

  /**
   * Price P&L if the stop loss or the take profit were hit, in the account's
   * currency, before commission and swap. `null` when that level was not given.
   */
  readonly atStopLoss: string | null;
  readonly atTakeProfit: string | null;

  /**
   * Whether risk would allow it **at this instant**.
   *
   * An estimate, and deliberately labelled as one. The real check runs inside
   * the transaction, under the account lock, because a check outside the lock
   * is a check of a number that can change before it is used — see
   * `OrdersService.openPosition`. Two orders that each preview as fine can
   * still not both fit.
   */
  readonly wouldBeAccepted: boolean;
  readonly violations: readonly string[];
  /** Anything the trader should read before pressing the button. */
  readonly warnings: readonly string[];
}
