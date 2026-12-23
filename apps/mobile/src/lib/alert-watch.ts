import { priceAlertTriggered, type PriceAlertLevel } from '@tp/trading-core';

export interface WaitingAlert extends PriceAlertLevel {
  readonly id: string;
  readonly symbol: string;
}

interface Prices {
  readonly bid: string;
  readonly ask: string;
}

/**
 * Which waiting alerts the price has got to, of the instruments that moved, by
 * the platform's own rule (`priceAlertTriggered`) on the price as it is now.
 *
 * A reason to ask the server, never news in itself: the server watches every price
 * the market printed and this phone sees some of them, and an alert has gone off
 * when the server says it has.
 */
export function reached<T extends WaitingAlert>(
  waiting: readonly T[],
  quotes: Readonly<Record<string, Prices | undefined>>,
  before: Readonly<Record<string, Prices | undefined>>,
): readonly T[] {
  return waiting.filter((alert) => {
    const quote = quotes[alert.symbol];
    if (quote === undefined || quote === before[alert.symbol]) return false;
    return priceAlertTriggered(alert, {
      minBid: quote.bid,
      maxBid: quote.bid,
      minAsk: quote.ask,
      maxAsk: quote.ask,
    });
  });
}

/**
 * How long to leave the server before asking whether an alert went off, by how
 * often it has been asked: it sweeps about once a second, and a price that touched
 * a level here and left may never have reached it there.
 */
export function askAgainAfter(attempt: number): number {
  return [1_200, 2_500, 6_000][attempt] ?? 30_000;
}

/** The list of alerts changed: one was set, stopped, or went off. */
const listeners = new Set<() => void>();

export function alertsChanged(): void {
  for (const listener of [...listeners]) listener();
}

export function onAlertsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
