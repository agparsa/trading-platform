import { grossPnl, toDecimal, type CurrencyCode, type SymbolSpec } from '@tp/financial-core';

/** What the arithmetic needs of an instrument. */
export interface OutcomeSpec {
  readonly quoteCurrency?: string;
  readonly contractSize?: string;
}

/** What it needs of a position. */
export interface OutcomePosition {
  readonly side: 'BUY' | 'SELL';
  readonly volume: string;
  readonly entryPrice: string;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
}

/**
 * What the position would make or lose if price reached `price`, before
 * fees, in the account's currency — the engine's own `grossPnl`, in exact
 * decimals, as the web's drag tag computes it.
 *
 * `null` when it cannot be said exactly here: an instrument priced in another
 * currency than the account's needs a conversion rate the phone does not
 * hold, and a figure converted at 1 would be a wrong number shown as a right
 * one. An estimate all the same — the fill will be at a future quote.
 */
export function outcomeAt(
  position: OutcomePosition,
  spec: OutcomeSpec | null | undefined,
  price: string,
  accountCurrency: string | null | undefined,
): string | null {
  if (
    spec?.contractSize === undefined ||
    spec.quoteCurrency === undefined ||
    accountCurrency === null ||
    accountCurrency === undefined ||
    spec.quoteCurrency !== accountCurrency
  ) {
    return null;
  }
  try {
    return grossPnl({
      spec: spec as unknown as SymbolSpec,
      side: position.side,
      volume: position.volume,
      entryPrice: position.entryPrice,
      exitPrice: price,
      accountCurrency: accountCurrency as CurrencyCode,
      quoteToAccountRate: '1',
    }).toString();
  } catch {
    return null;
  }
}

/**
 * Reward over risk with the moved level at `price` and the other as it
 * stands. `null` until both exist and the stop is a loss — a stop past the
 * entry risks nothing and has no ratio.
 */
export function rewardToRisk(
  position: OutcomePosition,
  spec: OutcomeSpec | null | undefined,
  kind: 'STOP_LOSS' | 'TAKE_PROFIT',
  price: string,
  accountCurrency: string | null | undefined,
): string | null {
  const stop = kind === 'STOP_LOSS' ? price : position.stopLoss;
  const target = kind === 'TAKE_PROFIT' ? price : position.takeProfit;
  if (stop === null || target === null) return null;
  const risk = outcomeAt(position, spec, stop, accountCurrency);
  const reward = outcomeAt(position, spec, target, accountCurrency);
  if (risk === null || reward === null) return null;
  const loss = toDecimal(risk);
  const gain = toDecimal(reward);
  if (!loss.lessThan(0) || !gain.greaterThan(0)) return null;
  return gain.div(loss.abs()).toFixed(2);
}
