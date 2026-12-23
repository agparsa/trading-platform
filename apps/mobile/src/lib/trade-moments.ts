import { useSyncExternalStore } from 'react';

/**
 * The trading moments the app marks with motion: a position opening, a target
 * reached, a stop hit — the web terminal's `lib/trade-effects.ts`, on a phone.
 *
 * Only ever from the server's own frames. The burst on a take-profit is the
 * server saying the position closed at its target, never this phone guessing
 * that a price touched a line. A moment is display: it is shown once and
 * forgotten; the record is the position list, the history and the bell.
 */
export type TradeMomentKind =
  | 'opened'
  | 'target'
  | 'stop'
  | 'trail'
  | 'liquidated'
  /** A price alert went off: nothing was traded, so it is neither good news nor bad. */
  | 'level';

export interface TradeMoment {
  /** The news it is about; the same news twice is one moment. */
  readonly id: string;
  readonly kind: TradeMomentKind;
  readonly symbol: string;
  readonly side: 'BUY' | 'SELL' | null;
  /** Where on a chart: the entry for an opening, the exit for a close. */
  readonly price: string | null;
  readonly volume: string | null;
  /** The close's net result, as the server sent it. */
  readonly pnl: string | null;
  readonly at: number;
}

/** What a frame from the server means as a moment, or `null` for nothing. */
export function tradeMoment(event: string, data: unknown, now: number): TradeMoment | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  const text = (key: string): string | null => (typeof d[key] === 'string' ? d[key] : null);
  const id = text('positionId');
  const symbol = text('symbol');
  if (id === null || symbol === null) return null;
  const side = text('side');
  const sideOf = side === 'BUY' || side === 'SELL' ? side : null;

  if (event === 'position.created') {
    return {
      id: `opened:${id}`,
      kind: 'opened',
      symbol,
      side: sideOf,
      price: text('entryPrice'),
      volume: text('volume'),
      pnl: null,
      at: now,
    };
  }

  if (event === 'position.closed') {
    // A partial close is a smaller piece of news than a moment.
    if (d['fullyClosed'] === false) return null;
    const reason = text('reason');
    const kind: TradeMomentKind | null =
      reason === 'TAKE_PROFIT'
        ? 'target'
        : reason === 'STOP_LOSS'
          ? 'stop'
          : reason === 'TRAILING_STOP'
            ? 'trail'
            : reason === 'LIQUIDATION'
              ? 'liquidated'
              : null;
    if (kind === null) return null;
    return {
      id: `${kind}:${id}`,
      kind,
      symbol,
      side: sideOf,
      price: text('exitPrice'),
      volume: text('closedVolume'),
      pnl: text('netPnl'),
      at: now,
    };
  }

  return null;
}

/**
 * Whether a moment is good news: an opening, a target, or a trailing stop
 * that locked in a gain. Decided from the sign of the server's figure as
 * written, never through a number.
 */
export function isWinning(moment: TradeMoment): boolean {
  if (moment.kind === 'opened' || moment.kind === 'target') return true;
  if (moment.kind === 'trail') return moment.pnl !== null && !moment.pnl.trim().startsWith('-');
  return false;
}

/** How long a moment is on screen: its motion and a margin. */
export const MOMENT_TTL_MS = 2_800;

/**
 * The moments now showing, newest last. A store of its own rather than
 * React state, because the frame that carries one arrives in the socket's
 * handler, above every screen.
 */
let showing: readonly TradeMoment[] = [];
const seen = new Set<string>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function pushMoment(moment: TradeMoment): void {
  if (seen.has(moment.id)) return;
  seen.add(moment.id);
  // The order's own answer and the frame are the same news; remember a few
  // hundred ids so neither plays twice, and forget the oldest.
  if (seen.size > 300) {
    const first = seen.values().next().value;
    if (first !== undefined) seen.delete(first);
  }
  showing = [...showing.slice(-2), moment];
  emit();
  setTimeout(() => dismissMoment(moment.id), MOMENT_TTL_MS);
}

export function dismissMoment(id: string): void {
  if (!showing.some((moment) => moment.id === id)) return;
  showing = showing.filter((moment) => moment.id !== id);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The moments showing now; re-renders when one arrives or goes. */
export function useTradeMoments(): readonly TradeMoment[] {
  return useSyncExternalStore(
    subscribe,
    () => showing,
    () => showing,
  );
}

/** The moments showing now, outside React. */
export function currentMoments(): readonly TradeMoment[] {
  return showing;
}

/** For tests: a clean slate. */
export function resetMoments(): void {
  showing = [];
  seen.clear();
  emit();
}
