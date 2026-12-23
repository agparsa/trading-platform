import { toDecimal } from '@tp/financial-core';

export interface ClosedTrade {
  readonly id: string;
  readonly netPnl: string;
  readonly entryTime: string;
  readonly exitTime: string;
}

export interface TradeDay<T extends ClosedTrade> {
  /** The local calendar day, YYYY-MM-DD. */
  readonly day: string;
  readonly when: 'today' | 'yesterday' | 'earlier';
  /** The day's net result, summed exactly. */
  readonly net: string;
  readonly trades: readonly T[];
}

/** The phone's calendar day an instant falls on: `2026-12-02`. */
export const localDay = (time: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}`;
};

/**
 * Closed trades by the day they closed, newest first, each day with its own
 * net. Summed as decimals, never as floats, so the day's figure is exactly
 * the sum of the figures under it.
 */
export function groupByDay<T extends ClosedTrade>(
  trades: readonly T[],
  now: Date = new Date(),
): TradeDay<T>[] {
  const today = localDay(now);
  const yesterday = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const days = new Map<string, T[]>();
  const sorted = [...trades].sort((a, b) => Date.parse(b.exitTime) - Date.parse(a.exitTime));
  for (const trade of sorted) {
    const day = localDay(new Date(trade.exitTime));
    const list = days.get(day);
    if (list === undefined) days.set(day, [trade]);
    else list.push(trade);
  }
  return [...days.entries()].map(([day, list]) => ({
    day,
    when: day === today ? 'today' : day === yesterday ? 'yesterday' : 'earlier',
    net: list.reduce((sum, trade) => sum.plus(toDecimal(trade.netPnl)), toDecimal(0)).toFixed(2),
    trades: list,
  }));
}

/** How long a trade was held, in the two largest units: "45s", "12m", "2h 14m", "3d 4h". */
export function heldFor(entryTime: string, exitTime: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(exitTime) - Date.parse(entryTime)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
}

/** Won as a whole percentage of trades that won or lost; null when none did. */
export function winRate(won: number, lost: number): number | null {
  const decided = won + lost;
  return decided === 0 ? null : Math.round((won / decided) * 100);
}

/**
 * The result building up, trade by trade, oldest first and starting from
 * nothing — for drawing a line and nothing else. Summed as decimals, and only
 * the points themselves become numbers.
 */
export function runningNet(trades: readonly ClosedTrade[]): number[] {
  const oldest = [...trades].sort((a, b) => Date.parse(a.exitTime) - Date.parse(b.exitTime));
  let sum = toDecimal(0);
  return [
    0,
    ...oldest.map((trade) => {
      sum = sum.plus(toDecimal(trade.netPnl));
      return sum.toNumber();
    }),
  ];
}
