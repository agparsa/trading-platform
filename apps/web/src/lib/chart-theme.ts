import { LevelKind } from './chart-levels';

/**
 * The chart's colours, read from the theme rather than written twice.
 *
 * The chart library draws on a canvas and takes colours as strings; it cannot
 * see a stylesheet. These are the theme's own variables, read when the chart
 * is made and again whenever the theme changes — and the fallbacks are the
 * dark theme, for a render with no document (a test, the server).
 *
 * The candles take the theme's vivid pair (`candle-*`), as TradingView draws
 * them; the lines that carry words — a stop, a target — take the red and
 * green that pass as text, because their labels are read.
 */
export interface ChartPalette {
  /** Axis figures. */
  readonly text: string;
  /** The grid behind the candles: fainter than a panel border. */
  readonly grid: string;
  /** The axes' own edges. */
  readonly border: string;
  readonly up: string;
  readonly down: string;
  /** A stop: the red that passes as text. */
  readonly stop: string;
  readonly pending: string;
  readonly entry: string;
  /** Money made: a take-profit line and its zone. */
  readonly profit: string;
  /** The bid line, and the chart's selected things: the signal colour. */
  readonly accent: string;
  /** The panel behind the chart. */
  readonly surface: string;
  /** Body text: the crosshair's labels are drawn in it, as TradingView's are. */
  readonly ink: string;
}

export const DARK_FALLBACK: ChartPalette = {
  text: '#8a90a2',
  grid: '#1c2130',
  border: '#262b3b',
  up: '#089981',
  down: '#f23645',
  stop: '#ff5b66',
  pending: '#f7a600',
  entry: '#8a90a2',
  profit: '#22ab94',
  accent: '#4c8dff',
  surface: '#151924',
  ink: '#d1d4dc',
};

export function chartPalette(read: (variable: string) => string): ChartPalette {
  const colour = (variable: string, fallback: string): string => {
    const value = read(variable).trim();
    return value === '' ? fallback : value;
  };
  const muted = colour('--color-terminal-muted', DARK_FALLBACK.text);
  return {
    text: muted,
    grid: colour('--tp-chart-grid', DARK_FALLBACK.grid),
    border: colour('--color-terminal-border', DARK_FALLBACK.border),
    up: colour('--color-terminal-candle-up', DARK_FALLBACK.up),
    down: colour('--color-terminal-candle-down', DARK_FALLBACK.down),
    stop: colour('--color-terminal-short', DARK_FALLBACK.stop),
    pending: colour('--color-terminal-warning', DARK_FALLBACK.pending),
    entry: muted,
    profit: colour('--color-terminal-profit', DARK_FALLBACK.profit),
    accent: colour('--color-terminal-accent', DARK_FALLBACK.accent),
    surface: colour('--color-terminal-surface', DARK_FALLBACK.surface),
    ink: colour('--color-terminal-text', DARK_FALLBACK.ink),
  };
}

/** The palette of the page as it is now. */
export function documentPalette(): ChartPalette {
  if (typeof document === 'undefined') return DARK_FALLBACK;
  const style = getComputedStyle(document.documentElement);
  return chartPalette((variable) => style.getPropertyValue(variable));
}

/** Each kind of line in its colour: a stop red, a target green, a resting order amber. */
export function levelColour(kind: LevelKind, palette: ChartPalette): string {
  switch (kind) {
    case LevelKind.STOP_LOSS:
      return palette.stop;
    case LevelKind.TAKE_PROFIT:
      return palette.profit;
    case LevelKind.PENDING:
      return palette.pending;
    default:
      return palette.entry;
  }
}

/**
 * A colour with an alpha, for a canvas: `#22ab94` at 0.2 → `rgba(34, 171, 148, 0.2)`.
 * Anything that is not a six-digit hex is returned as it is.
 */
export function withAlpha(colour: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(colour.trim());
  if (match === null) return colour;
  const value = parseInt(match[1]!, 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}
