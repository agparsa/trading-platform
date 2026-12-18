import {
  entrySideOf,
  grossPnl,
  normalizePrice,
  toDecimal,
  type SymbolSpec,
} from '@tp/financial-core';
import { DomainError } from '@tp/shared-types';
import { validatePendingPrice, validateProtectiveLevels } from '@tp/trading-core';
import { distanceInPoints } from './points';
import type { PendingOrderRow, PositionRow, SymbolRow } from './queries';

/**
 * What the chart draws on top of the price, and the rules for moving it.
 *
 * Kept out of the component for the same reason the order ticket is: these are
 * decisions about a trader's money — where a stop may legally sit, what a move
 * would cost — and they are worth testing directly rather than through a
 * rendering snapshot.
 *
 * The rule the whole module exists to hold: **a drawn level is always the
 * server's value.** Dragging produces a *preview*, which is a different thing
 * with a different appearance, and the preview disappears when the server
 * answers. The authoritative line is never moved by the browser, so a rejected
 * modification needs no "revert" — there was nothing to revert.
 */

export const LevelKind = {
  ENTRY: 'ENTRY',
  STOP_LOSS: 'STOP_LOSS',
  TAKE_PROFIT: 'TAKE_PROFIT',
  /** A resting order's own trigger price. */
  PENDING: 'PENDING',
} as const;
export type LevelKind = (typeof LevelKind)[keyof typeof LevelKind];

export interface ChartLevel {
  /** Set when this line belongs to an open position. */
  positionId: string | null;
  /** Set when this line belongs to a resting order. Exactly one of the two is set. */
  orderId: string | null;
  kind: LevelKind;
  /** Decimal string, exactly as the server stated it. */
  price: string;
  /** `null` for the entry line, which is not draggable. */
  draggable: boolean;
  /** Set on a stop that the trailing engine is moving. */
  trailing: boolean;
  title: string;
  /**
   * Which of an order's two prices this line is, when it has two: a
   * stop-limit waiting for its stop is drawn as its stop and its limit.
   */
  leg?: 'stop' | 'limit';
  /**
   * A level asked for from a position's panel and not yet sent: drawn, and
   * draggable, but nothing the server has seen. Releasing it sends it.
   */
  draft?: true;
}

/**
 * Stable identity for one drawn line.
 *
 * The leg is part of it. Without it a waiting stop-limit's two lines shared one
 * identity: the chart kept one handle per identity, so the stop line's handle
 * was overwritten by the limit's, never removed, and a new stop line was added
 * on every redraw — which is every quote, because the label carries the
 * distance to the market.
 */
export function levelIdentity(level: ChartLevel): string {
  const owner = `${level.positionId ?? level.orderId ?? '?'}:${level.kind}`;
  return level.leg === undefined ? owner : `${owner}:${level.leg}`;
}

/**
 * The levels to draw for one instrument.
 *
 * Only the charted symbol's open positions: a stop belonging to a position in
 * gold means nothing drawn across a chart of the euro, and drawing it would
 * invite somebody to drag it.
 */
export function levelsFor(
  positions: readonly PositionRow[],
  symbolCode: string | undefined,
): ChartLevel[] {
  if (symbolCode === undefined) return [];
  const levels: ChartLevel[] = [];

  for (const position of positions) {
    if (position.symbol !== symbolCode) continue;
    if (position.status !== 'OPEN' && position.status !== 'CLOSING') continue;

    levels.push({
      positionId: position.id,
      orderId: null,
      kind: LevelKind.ENTRY,
      price: position.entryPrice,
      draggable: false,
      trailing: false,
      title: `${position.side} ${position.volume}`,
    });

    const trailing = position.trailingStopDistance !== null;
    if (position.stopLoss !== null) {
      levels.push({
        positionId: position.id,
        orderId: null,
        kind: LevelKind.STOP_LOSS,
        price: position.stopLoss,
        // A trailing stop is still draggable: the trader may tighten it by hand
        // and the engine will carry on from wherever they leave it. Refusing the
        // drag would make the safer stop the harder one to set.
        draggable: true,
        trailing,
        // A trailing stop names its distance: the current level alone does not
        // say how far behind the market the engine will keep it, which is the
        // one thing a trader needs to know to judge whether it is protecting
        // anything.
        title: trailing
          ? `SL ${position.stopLoss} · trailing ${position.trailingStopDistance ?? ''}`.trim()
          : `SL ${position.stopLoss}`,
      });
    }
    if (position.takeProfit !== null) {
      levels.push({
        positionId: position.id,
        orderId: null,
        kind: LevelKind.TAKE_PROFIT,
        price: position.takeProfit,
        draggable: true,
        trailing: false,
        title: `TP ${position.takeProfit}`,
      });
    }
  }
  return levels;
}

/**
 * What this level would be worth if price reached it, right now.
 *
 * An **estimate**, and it must never be presented as anything else. It runs the
 * engine's own `grossPnl` so the browser cannot invent an arithmetic the server
 * does not have, but three things it cannot know make it a projection rather
 * than a result: the fill will happen at some future quote, the closing
 * commission has not been charged, and swap keeps accruing until the position
 * closes.
 *
 * Returns `null` rather than a number when the inputs are not there. A dash on
 * screen is honest; a zero would read as "this stop costs you nothing".
 */
export function outcomeAt(
  position: PositionRow,
  spec: SymbolRow | undefined,
  price: string,
  accountCurrency: string,
  quoteToAccountRate = '1',
): string | null {
  if (spec === undefined) return null;
  try {
    return grossPnl({
      spec: spec as SymbolSpec,
      side: position.side,
      volume: position.volume,
      entryPrice: position.entryPrice,
      exitPrice: price,
      accountCurrency,
      quoteToAccountRate,
    }).toString();
  } catch {
    // A malformed price from a half-finished drag is not worth an error banner.
    return null;
  }
}

export interface DragOutcome {
  /** The price to send, snapped to the instrument's tick grid. */
  price: string;
  /** Set when the level cannot legally sit there; the drag is refused. */
  error: string | null;
}

/**
 * Turns a dropped chart coordinate into a price the server would accept.
 *
 * Two steps, both of which have to happen here rather than on the server alone.
 *
 * **Snapping.** A pixel is not a price. A cursor lands between ticks, and
 * sending an off-grid level would have the server reject a drag the trader
 * performed exactly as intended. `normalizePrice` is the same quantiser the
 * engine uses.
 *
 * **Validating.** `validateProtectiveLevels` is the server's own rule, imported
 * rather than reimplemented, so the browser can answer "a stop cannot sit above
 * the market on a long" in the same gesture instead of a round trip. The server
 * still validates; this only decides whether the request is worth sending.
 */
export function priceFromDrag(
  spec: SymbolRow | undefined,
  position: PositionRow,
  kind: LevelKind,
  rawPrice: number,
  reference: string | null,
): DragOutcome {
  if (spec === undefined) return { price: '', error: 'No instrument.' };
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
    return { price: '', error: 'That is not a price.' };
  }

  const snapped = normalizePrice(spec as SymbolSpec, toDecimal(rawPrice.toFixed(10))).toFixed(
    spec.pricePrecision,
  );

  // Without a live quote there is nothing to validate against. Sending it lets
  // the server decide, which is the right authority anyway.
  if (reference === null) return { price: snapped, error: null };

  try {
    validateProtectiveLevels(spec as SymbolSpec, position.side, reference, {
      stopLoss: kind === LevelKind.STOP_LOSS ? snapped : null,
      takeProfit: kind === LevelKind.TAKE_PROFIT ? snapped : null,
    });
    return { price: snapped, error: null };
  } catch (error) {
    return {
      price: snapped,
      error: error instanceof DomainError ? error.message : 'That level is not allowed.',
    };
  }
}

/**
 * Which level a drag that starts on a position's entry line sets: the stop on
 * the side that loses, the target on the side that makes money — below the
 * entry for a buy, above it for a sell. `null` while the pointer is back on
 * the entry itself, which sets nothing.
 *
 * Judged against the entry, as the trader sees the line they pressed; whether
 * the level is then allowed against the market is `priceFromDrag`'s question,
 * by the engine's own rule.
 */
export function kindFromEntryDrag(
  side: 'BUY' | 'SELL',
  entryPrice: string,
  rawPrice: number,
): typeof LevelKind.STOP_LOSS | typeof LevelKind.TAKE_PROFIT | null {
  const entry = Number(entryPrice);
  if (!Number.isFinite(entry) || !Number.isFinite(rawPrice) || rawPrice === entry) return null;
  const below = rawPrice < entry;
  return (side === 'BUY') === below ? LevelKind.STOP_LOSS : LevelKind.TAKE_PROFIT;
}

/**
 * The body of a `PATCH /positions/:id` that moves one level and nothing else.
 *
 * `undefined` for the untouched level rather than `null`: `null` is how the API
 * spells "remove this", so sending it for the level the trader did not touch
 * would clear a take-profit every time they moved a stop.
 */
export function modificationFor(
  kind: LevelKind,
  price: string,
): { stopLoss?: string; takeProfit?: string } {
  return kind === LevelKind.STOP_LOSS ? { stopLoss: price } : { takeProfit: price };
}

/**
 * Lines for the resting orders on this instrument.
 *
 * A pending order is a different kind of line from a stop or a target: it is not
 * protecting an open position, it is an instruction waiting to *create* one. So
 * it is drawn in its own colour and labelled with its side and type — a trader
 * looking at three dashed lines needs to know at a glance which of them will
 * open a trade and which will close one.
 *
 * The distance to the market is part of the label because it is the question the
 * line exists to answer. It is measured against the side the order would
 * actually fire on, and omitted entirely when there is no quote — a distance of
 * "0" from a missing price would read as "about to trigger".
 */
export function pendingLevelsFor(
  orders: readonly PendingOrderRow[],
  symbolCode: string | undefined,
  spec: SymbolRow | undefined,
  quote: { bid: string; ask: string } | undefined,
): ChartLevel[] {
  if (symbolCode === undefined) return [];
  const levels: ChartLevel[] = [];

  for (const order of orders) {
    if (order.symbol !== symbolCode) continue;

    const reference = quote === undefined ? null : quote[entrySideOf(order.side)];

    /**
     * A stop-limit waiting for its stop is two lines: the stop that will
     * activate it and the limit it will then rest at. Neither is dragged —
     * moving one is a question about the other, and the pending tab asks it.
     * Once activated it is one line, a limit like any other.
     */
    if (order.type === 'STOP_LIMIT' && order.activatedAt == null && order.stopPrice != null) {
      const precision = spec?.pricePrecision ?? 2;
      const toStop = distanceInPoints(order.stopPrice, reference, precision);
      levels.push({
        positionId: null,
        orderId: order.orderId,
        kind: LevelKind.PENDING,
        price: order.stopPrice,
        draggable: false,
        trailing: false,
        leg: 'stop',
        title: `${order.side} STOP LMT stop ${order.volume}${toStop === null ? '' : `  ${toStop} pt`}`,
      });
      levels.push({
        positionId: null,
        orderId: order.orderId,
        kind: LevelKind.PENDING,
        price: order.price,
        draggable: false,
        trailing: false,
        leg: 'limit',
        title: `${order.side} STOP LMT limit ${order.volume}`,
      });
      continue;
    }

    const away = distanceInPoints(order.price, reference, spec?.pricePrecision ?? 2);
    const suffix = away === null ? '' : `  ${away} pt`;

    levels.push({
      positionId: null,
      orderId: order.orderId,
      kind: LevelKind.PENDING,
      price: order.price,
      draggable: true,
      trailing: false,
      title: `${order.side} ${order.type === 'STOP_LIMIT' ? 'STOP LMT at limit' : order.type} ${order.volume}${suffix}`,
    });
  }

  return levels;
}

/**
 * Where a dragged resting order may be dropped.
 *
 * Same two steps as a protective level — snap to the tick grid, then run the
 * server's own rule — but the rule is a different one. `validatePendingPrice`
 * refuses a price that would fire the order immediately, which is the mistake
 * that matters here: an order dragged past the market is not a resting order at
 * all, it is a market order the trader did not ask for, executing on the next
 * tick at a price they never saw.
 *
 * `LIMIT` and `STOP` rest, and so does a stop-limit once its stop is reached —
 * as a limit. One still waiting for its stop is not dragged (it has two
 * prices; see `pendingLevelsFor`). Anything else is refused rather than
 * guessed at.
 */
export function priceFromPendingDrag(
  spec: SymbolRow | undefined,
  order: PendingOrderRow,
  rawPrice: number,
  quote: { bid: string; ask: string } | undefined,
): DragOutcome {
  if (spec === undefined) return { price: '', error: 'No instrument.' };
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
    return { price: '', error: 'That is not a price.' };
  }
  const activatedStopLimit = order.type === 'STOP_LIMIT' && order.activatedAt != null;
  if (order.type === 'STOP_LIMIT' && !activatedStopLimit) {
    return {
      price: '',
      error:
        'A stop-limit waiting for its stop is moved from the Pending tab, both prices together.',
    };
  }
  if (order.type !== 'LIMIT' && order.type !== 'STOP' && !activatedStopLimit) {
    return { price: '', error: `A ${order.type} order cannot be dragged.` };
  }
  const restsAs: 'LIMIT' | 'STOP' = order.type === 'STOP' ? 'STOP' : 'LIMIT';

  const snapped = normalizePrice(spec as SymbolSpec, toDecimal(rawPrice.toFixed(10))).toFixed(
    spec.pricePrecision,
  );

  // No quote means nothing to measure against. The server has one and will
  // refuse the move if it is wrong, which is the right authority anyway.
  if (quote === undefined) return { price: snapped, error: null };

  try {
    validatePendingPrice(spec as SymbolSpec, restsAs, order.side, snapped, quote);
    return { price: snapped, error: null };
  } catch (error) {
    return {
      price: snapped,
      error: error instanceof DomainError ? error.message : 'That price is not allowed.',
    };
  }
}

/**
 * A stop or target the trader has asked for and not yet placed: tapping "SL"
 * on a position with none draws one here, to be dragged where it belongs.
 *
 * Placed half a percent from the current price on the side the level must sit
 * — below the bid for a buy's stop, above it for its target — and snapped to
 * the tick grid, so it starts somewhere the server would accept. It is a draft:
 * nothing is sent until it is dragged and released, and it is drawn as one.
 * `null` without a price to measure from.
 */
export function draftLevel(
  spec: SymbolRow,
  position: PositionRow,
  kind: typeof LevelKind.STOP_LOSS | typeof LevelKind.TAKE_PROFIT,
  reference: string | null,
): ChartLevel | null {
  const from = reference ?? position.currentPrice;
  if (from === null) return null;
  const base = toDecimal(from);
  if (!base.greaterThan(0)) return null;
  const away = base.mul('0.005');
  const below = (kind === LevelKind.STOP_LOSS) === (position.side === 'BUY');
  const raw = below ? base.minus(away) : base.plus(away);
  if (!raw.greaterThan(0)) return null;
  const price = normalizePrice(spec as SymbolSpec, raw).toFixed(spec.pricePrecision);
  return {
    positionId: position.id,
    orderId: null,
    kind,
    price,
    draggable: true,
    trailing: false,
    title: `${kind === LevelKind.STOP_LOSS ? 'SL' : 'TP'}? ${price}`,
    draft: true,
  };
}

/**
 * Reward over risk for a position whose stop or target is being moved: the
 * proposed level paired with the other one as it stands. `null` until both
 * exist and the risk is a loss — a stop above the entry on a buy risks nothing
 * and has no ratio.
 */
export function riskReward(
  position: PositionRow,
  spec: SymbolRow | undefined,
  kind: LevelKind,
  proposed: string,
  accountCurrency: string,
): { risk: string; reward: string; ratio: string } | null {
  const stop = kind === LevelKind.STOP_LOSS ? proposed : position.stopLoss;
  const target = kind === LevelKind.TAKE_PROFIT ? proposed : position.takeProfit;
  if (stop === null || target === null) return null;
  const risk = outcomeAt(position, spec, stop, accountCurrency);
  const reward = outcomeAt(position, spec, target, accountCurrency);
  if (risk === null || reward === null) return null;
  const loss = toDecimal(risk);
  const gain = toDecimal(reward);
  if (!loss.lessThan(0) || !gain.greaterThan(0)) return null;
  return {
    risk: loss.abs().toFixed(2),
    reward: gain.toFixed(2),
    ratio: gain.div(loss.abs()).toFixed(2),
  };
}

/**
 * Half a position, on the lot grid, for a one-tap partial close.
 *
 * Rounded down to the volume step, and `null` when either half would fall
 * under the instrument's minimum — a "close half" that the server must refuse,
 * or that would leave a remainder it cannot hold, is not a button to offer.
 */
export function halfVolume(spec: SymbolRow | undefined, position: PositionRow): string | null {
  if (spec === undefined) return null;
  const step = toDecimal(spec.volumeStep);
  if (!step.greaterThan(0)) return null;
  const whole = toDecimal(position.volume);
  const half = whole.div(2).div(step).floor().mul(step);
  const rest = whole.minus(half);
  const min = toDecimal(spec.minVolume);
  if (half.lessThan(min) || rest.lessThan(min) || !half.greaterThan(0)) return null;
  return half.toFixed(Math.max(0, step.decimalPlaces()));
}

/**
 * Spreads chips that would sit on top of each other.
 *
 * Two positions opened a few ticks apart are drawn a pixel or two apart, and
 * their chips — each a row of buttons — would cover one another, leaving the
 * lower one's close button unreachable. Kept in price order; each is pushed
 * down just far enough to clear the one above. Ids without a coordinate stay
 * hidden.
 */
export function stackChips(
  places: Readonly<Record<string, number | null>>,
  gap: number,
): Record<string, number | null> {
  const placed = Object.entries(places)
    .filter((entry): entry is [string, number] => entry[1] !== null)
    .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  const out: Record<string, number | null> = { ...places };
  let floor = -Infinity;
  for (const [id, y] of placed) {
    const at = Math.max(y, floor);
    out[id] = at;
    floor = at + gap;
  }
  return out;
}

/** A stop and a target being edited; `''` is "none". */
export interface LevelEdit {
  stopLoss: string;
  takeProfit: string;
}

/**
 * What the editor starts from: the position's own levels, written to the
 * instrument's decimals — "4577.20", as the line label shows it, not "4577.2".
 */
export function editFrom(position: PositionRow, precision?: number): LevelEdit {
  const shown = (value: string | null) =>
    value === null ? '' : precision === undefined ? value : toDecimal(value).toFixed(precision);
  return { stopLoss: shown(position.stopLoss), takeProfit: shown(position.takeProfit) };
}

/**
 * Why each typed level would be refused, before anything is sent.
 *
 * Not a price, off the tick grid, or on the wrong side of the market by the
 * engine's own rule (`validateProtectiveLevels`, imported, not copied). The
 * server validates again — this only keeps Save from sending what it would
 * refuse, and says why next to the field.
 */
export function editErrors(
  spec: SymbolRow | undefined,
  position: PositionRow,
  edit: LevelEdit,
  reference: string | null,
): { stopLoss: string | null; takeProfit: string | null } {
  const check = (kind: 'stopLoss' | 'takeProfit'): string | null => {
    const text = edit[kind].trim();
    if (text === '' || spec === undefined) return null;
    if (!/^\d+(\.\d+)?$/.test(text) || !toDecimal(text).greaterThan(0)) {
      return 'Not a price.';
    }
    const snapped = normalizePrice(spec as SymbolSpec, toDecimal(text));
    if (!snapped.equals(toDecimal(text))) return `Must be a multiple of ${spec.tickSize}.`;
    if (reference === null) return null;
    try {
      validateProtectiveLevels(spec as SymbolSpec, position.side, reference, {
        stopLoss: kind === 'stopLoss' ? text : null,
        takeProfit: kind === 'takeProfit' ? text : null,
      });
      return null;
    } catch (error) {
      return error instanceof DomainError ? error.message : 'That level is not allowed.';
    }
  };
  return { stopLoss: check('stopLoss'), takeProfit: check('takeProfit') };
}

/**
 * The `PATCH /positions/:id` body for an edit: only what changed, `null` for
 * a level cleared. Equal decimals are unchanged ("4580.5" is "4580.50").
 */
export function editChanges(
  position: PositionRow,
  edit: LevelEdit,
): { stopLoss?: string | null; takeProfit?: string | null } {
  const changed = (before: string | null, after: string): boolean => {
    const text = after.trim();
    if (before === null) return text !== '';
    if (text === '') return true;
    return !/^\d+(\.\d+)?$/.test(text) || !toDecimal(before).equals(toDecimal(text));
  };
  const out: { stopLoss?: string | null; takeProfit?: string | null } = {};
  if (changed(position.stopLoss, edit.stopLoss)) {
    out.stopLoss = edit.stopLoss.trim() === '' ? null : edit.stopLoss.trim();
  }
  if (changed(position.takeProfit, edit.takeProfit)) {
    out.takeProfit = edit.takeProfit.trim() === '' ? null : edit.takeProfit.trim();
  }
  return out;
}

/**
 * Whether any bar on screen was made by the simulator rather than a market —
 * so the chart can say so instead of passing simulated history off as real.
 * A bar whose source was not recorded is not counted either way.
 */
export function showsSimulatedBars(bars: ReadonlyArray<{ source?: string }>): boolean {
  return bars.some((bar) => bar.source === 'internal-simulator' || bar.source === 'mixed');
}

/**
 * Each open position's number on its chart, oldest first — `#1`, `#2` — so a
 * stop or target tag can be matched to its entry when several trades share an
 * instrument. Empty when there is one or none: a lone trade needs no number.
 */
export function positionNumbers(
  positions: ReadonlyArray<{ id: string; openedAt: string }>,
): Record<string, number> {
  if (positions.length < 2) return {};
  const ordered = [...positions].sort(
    (a, b) => a.openedAt.localeCompare(b.openedAt) || (a.id < b.id ? -1 : 1),
  );
  return Object.fromEntries(ordered.map((position, index) => [position.id, index + 1]));
}
