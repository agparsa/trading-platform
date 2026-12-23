import { toDecimal } from '@tp/financial-core';
import { dayIn } from './performance';

/**
 * What a list of closed trades adds up to: by day, by instrument, and as a
 * whole, for the web's journal and the phone's, which are the same journal. The
 * trades are the server's; the sums are decimals, and every one of them can be
 * checked by adding the rows the trader can see.
 */
export interface ClosedTrade {
  readonly symbol: string;
  readonly netPnl: string;
  readonly entryTime: string;
  readonly exitTime: string;
}

export interface Tally {
  readonly net: string;
  readonly trades: number;
  readonly won: number;
  readonly lost: number;
}

function tally(trades: readonly ClosedTrade[]): Tally {
  let net = toDecimal(0);
  let won = 0;
  let lost = 0;
  for (const trade of trades) {
    const value = toDecimal(trade.netPnl);
    net = net.plus(value);
    if (value.gt(0)) won += 1;
    else if (value.lt(0)) lost += 1;
  }
  return { net: net.toFixed(2), trades: trades.length, won, lost };
}

function groupBy(
  trades: readonly ClosedTrade[],
  key: (trade: ClosedTrade) => string,
): Map<string, ClosedTrade[]> {
  const groups = new Map<string, ClosedTrade[]>();
  for (const trade of trades) {
    const name = key(trade);
    const list = groups.get(name);
    if (list === undefined) groups.set(name, [trade]);
    else list.push(trade);
  }
  return groups;
}

/** `2026-12-22`, the day an instant falls on in a time zone. */
export function dayOf(iso: string, timeZone: string): string {
  return dayIn(new Date(iso), timeZone);
}

/** Each day's result, keyed `YYYY-MM-DD`, in the trading server's own zone. */
export function resultsByDay(
  trades: readonly ClosedTrade[],
  timeZone: string,
): ReadonlyMap<string, Tally> {
  return new Map(
    [...groupBy(trades, (trade) => dayOf(trade.exitTime, timeZone))].map(([day, list]) => [
      day,
      tally(list),
    ]),
  );
}

/** Each instrument's result, the largest gain first and the largest loss last. */
export function resultsBySymbol(
  trades: readonly ClosedTrade[],
): ReadonlyArray<Tally & { symbol: string }> {
  return [...groupBy(trades, (trade) => trade.symbol)]
    .map(([symbol, list]) => ({ symbol, ...tally(list) }))
    .sort((a, b) => toDecimal(b.net).comparedTo(toDecimal(a.net)));
}

export interface TradeSummary extends Tally {
  readonly best: string | null;
  readonly worst: string | null;
  /** Typical time a position was held: the median, in minutes. */
  readonly heldMinutes: number | null;
  /** The running total after each trade, oldest first: a line to draw, not money to show. */
  readonly running: readonly number[];
}

export function summarise(trades: readonly ClosedTrade[]): TradeSummary {
  const base = tally(trades);
  if (trades.length === 0) {
    return { ...base, best: null, worst: null, heldMinutes: null, running: [] };
  }
  const ordered = [...trades].sort((a, b) => Date.parse(a.exitTime) - Date.parse(b.exitTime));
  let best = toDecimal(ordered[0]!.netPnl);
  let worst = best;
  let sum = toDecimal(0);
  const running = ordered.map((trade) => {
    const value = toDecimal(trade.netPnl);
    if (value.gt(best)) best = value;
    if (value.lt(worst)) worst = value;
    sum = sum.plus(value);
    return sum.toNumber();
  });
  const held = ordered
    .map((trade) => (Date.parse(trade.exitTime) - Date.parse(trade.entryTime)) / 60_000)
    .filter((minutes) => Number.isFinite(minutes) && minutes >= 0)
    .sort((a, b) => a - b);
  return {
    ...base,
    best: best.toFixed(2),
    worst: worst.toFixed(2),
    heldMinutes: held.length === 0 ? null : (held[Math.floor((held.length - 1) / 2)] ?? null),
    running,
  };
}

/** `4m`, `3h 20m`, `2d 4h`: two units at most. */
export function heldText(minutes: number | null): string {
  if (minutes === null) return '—';
  if (minutes < 1) return '<1m';
  const whole = Math.round(minutes);
  if (whole < 60) return `${whole}m`;
  const hours = Math.floor(whole / 60);
  if (hours < 24) return whole % 60 === 0 ? `${hours}h` : `${hours}h ${whole % 60}m`;
  return hours % 24 === 0
    ? `${Math.floor(hours / 24)}d`
    : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/**
 * A month as weeks of seven days, Monday first, as `YYYY-MM-DD`. Days of the
 * months either side are `null`: they belong to another page.
 */
export function monthWeeks(month: string): ReadonlyArray<ReadonlyArray<string | null>> {
  const [year = 0, number = 1] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, number - 1, 1));
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= count; day += 1) cells.push(`${month}-${String(day).padStart(2, '0')}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/** The month before or after, as `YYYY-MM`. */
export function shiftMonth(month: string, by: number): string {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}
