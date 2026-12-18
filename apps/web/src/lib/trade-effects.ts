import { create } from 'zustand';

/**
 * The chart's moments: a position opening, a target reached, a stop hit.
 *
 * Only ever from the server's own frames, like the toasts beside them — the
 * green burst on a take-profit is the server saying the position closed at its
 * target, never this client guessing that the price touched a line. A moment
 * is display: it is drawn once, over the chart showing that instrument, and
 * forgotten.
 */
export type TradeMoment = 'opened' | 'target' | 'stop' | 'trail' | 'liquidated';

export interface TradeEffect {
  /** The news it is about; the same news twice is one effect. */
  readonly id: string;
  readonly kind: TradeMoment;
  readonly symbol: string;
  readonly side: 'BUY' | 'SELL' | null;
  /** Where on the chart: the entry for an opening, the exit for a close. */
  readonly price: string | null;
  readonly volume: string | null;
  /** The close's net result, as the server sent it. */
  readonly pnl: string | null;
  readonly at: number;
}

/** What a frame from the server means on the chart, or `null` for nothing. */
export function tradeEffect(event: string, data: unknown, now: number): TradeEffect | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  const text = (key: string): string | null => (typeof d[key] === 'string' ? d[key] : null);
  const id = text('positionId');
  const symbol = text('symbol');
  if (id === null || symbol === null) return null;
  const side = text('side');

  if (event === 'position.created') {
    return {
      id: `opened:${id}`,
      kind: 'opened',
      symbol,
      side: side === 'BUY' || side === 'SELL' ? side : null,
      price: text('entryPrice'),
      volume: text('volume'),
      pnl: null,
      at: now,
    };
  }

  if (event === 'position.closed') {
    // A partial close is a smaller piece of news than its moment.
    if (d['fullyClosed'] === false) return null;
    const reason = text('reason');
    const kind: TradeMoment | null =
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
      side: side === 'BUY' || side === 'SELL' ? side : null,
      price: text('exitPrice'),
      volume: text('closedVolume'),
      pnl: text('netPnl'),
      at: now,
    };
  }

  return null;
}

/** How long a moment lives: its animation and a margin, then it is gone. */
export const EFFECT_TTL_MS = 2_600;

interface TradeEffectsState {
  effects: readonly TradeEffect[];
  push: (effect: TradeEffect) => void;
  done: (id: string) => void;
}

export const useTradeEffects = create<TradeEffectsState>((set, get) => ({
  effects: [],
  push: (effect) => {
    // The same news twice — the order's answer and its frame — is one moment.
    if (get().effects.some((one) => one.id === effect.id)) return;
    set((state) => ({ effects: [...state.effects.slice(-5), effect] }));
    setTimeout(() => get().done(effect.id), EFFECT_TTL_MS);
  },
  done: (id) => set((state) => ({ effects: state.effects.filter((one) => one.id !== id) })),
}));
