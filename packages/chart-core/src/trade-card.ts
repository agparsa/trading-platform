import { RESOLUTIONS, type Resolution } from '@tp/market-core';
import { resolutionMs, type ChartBar } from './datafeed';

/**
 * What a closed trade's share card draws and says, worked out once for the web
 * and the phone. The line is the instrument's own bars across the trade —
 * nothing is invented, and with no bars there is no line.
 */
export interface TradeCardWindow {
  readonly resolution: Resolution;
  readonly fromMs: number;
  readonly toMs: number;
}

const MOST_BARS = 90;
const FEWEST_BARS = 24;

/** The finest served timeframe that shows the whole trade, with some room before a short one. */
export function tradeCardWindow(
  entryMs: number,
  exitMs: number,
  served: readonly Resolution[] = RESOLUTIONS,
): TradeCardWindow {
  const ladder = RESOLUTIONS.filter((resolution) => served.includes(resolution));
  const usable = ladder.length === 0 ? RESOLUTIONS : ladder;
  const start = Math.min(entryMs, exitMs);
  const span = exitMs - start;
  const resolution =
    usable.find((one) => Math.ceil(span / resolutionMs(one)) + 2 <= MOST_BARS) ??
    usable[usable.length - 1] ??
    '1';
  const step = resolutionMs(resolution);
  const toMs = exitMs + step;
  return { resolution, fromMs: Math.min(start - step, toMs - FEWEST_BARS * step), toMs };
}

/** The closes as numbers to draw, thinned evenly, first and last kept. Coordinates, not prices. */
export function tradeCardLine(bars: readonly ChartBar[], points = 64): number[] {
  const closes = bars.map((bar) => Number(bar.close)).filter((value) => Number.isFinite(value));
  if (closes.length <= points || points < 2) return closes;
  const line: number[] = [];
  for (let i = 0; i < points; i += 1) {
    line.push(closes[Math.round((i * (closes.length - 1)) / (points - 1))] as number);
  }
  return line;
}

/** `XAUUSD` as `XAU` and `USD`; anything not six letters stays whole. */
export function splitSymbol(code: string): { base: string; quote: string } {
  return /^[A-Z]{6}$/.test(code)
    ? { base: code.slice(0, 3), quote: code.slice(3) }
    : { base: code, quote: '' };
}

/** `4585.87` as `4,585.87`, on the string, so no digit is ever recomputed. */
export function groupThousands(value: string): string {
  const [whole = '', ...rest] = value.split('.');
  return [whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','), ...rest].join('.');
}

const two = (value: number) => String(value).padStart(2, '0');

/** `12/19/2026 - 15:06`, on the trader's own clock. */
export function cardWhen(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '—';
  return `${two(at.getMonth() + 1)}/${two(at.getDate())}/${at.getFullYear()} - ${two(at.getHours())}:${two(at.getMinutes())}`;
}

export type AgoUnit = 'now' | 'minutes' | 'hours' | 'days' | 'months' | 'years';

/** How long since, in its largest whole unit. */
export function timeAgo(iso: string, now: number): { unit: AgoUnit; count: number } {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (!(minutes >= 1)) return { unit: 'now', count: 0 };
  if (minutes < 60) return { unit: 'minutes', count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: 'hours', count: hours };
  const days = Math.floor(hours / 24);
  if (days < 30) return { unit: 'days', count: days };
  if (days < 365) return { unit: 'months', count: Math.floor(days / 30) };
  return { unit: 'years', count: Math.floor(days / 365) };
}

/**
 * The line's points scaled into a box, y down. A flat line, or a single bar,
 * runs across the middle; no bars is no points.
 */
export function cardPoints(
  line: readonly number[],
  width: number,
  height: number,
): { x: number; y: number }[] {
  if (line.length === 0) return [];
  const values = line.length === 1 ? [line[0] as number, line[0] as number] : line;
  const low = Math.min(...values);
  const range = Math.max(...values) - low;
  return values.map((value, index) => ({
    x: (index * width) / (values.length - 1),
    y: range === 0 ? height / 2 : height - ((value - low) / range) * height,
  }));
}
