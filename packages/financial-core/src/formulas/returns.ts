import { type Decimal, type DecimalInput, toDecimal } from '../decimal';
import type { SymbolSpec } from '../instrument';
import { effectiveMarginRate } from './margin';
import { directionOf, type Side } from './sides';

export interface TradeReturnInput {
  readonly side: Side;
  readonly entryPrice: DecimalInput;
  readonly exitPrice: DecimalInput;
}

/** How far the price moved the trader's way, as a percentage of the entry. */
export function priceMovePercent(input: TradeReturnInput): Decimal {
  const entry = toDecimal(input.entryPrice);
  if (entry.lte(0)) throw new RangeError(`Entry price must be positive, got ${entry.toString()}`);
  return toDecimal(input.exitPrice).minus(entry).mul(directionOf(input.side)).div(entry).mul(100);
}

/**
 * The same move as a percentage of the margin that held it — what exchanges
 * call ROI on a share card. Before commission and swap: it is the price's
 * result, not the account's.
 */
export function returnOnMarginPercent(
  input: TradeReturnInput & { readonly marginRate: DecimalInput },
): Decimal {
  const rate = toDecimal(input.marginRate);
  if (rate.lte(0)) throw new RangeError(`Margin rate must be positive, got ${rate.toString()}`);
  return priceMovePercent(input).div(rate);
}

export interface TradeCardReturn {
  /** Signed, two decimals: `+12.40`, `-5.87`, `0.00`. An em-dash when it cannot be worked out. */
  readonly percent: string;
  readonly winning: boolean;
  /** `1:100`, the leverage that applied, or `null` when the figure is the plain price move. */
  readonly leverage: string | null;
}

/**
 * The one figure a share card shows. On margin when the instrument's rate and
 * the account's leverage are known, else the plain price move — and the card
 * says which. The rate is the applied one, so a symbol capped at 1:50 says
 * 1:50 on a 1:500 account.
 */
export function tradeCardReturn(
  trade: TradeReturnInput,
  spec: Pick<SymbolSpec, 'marginRate'> | null,
  accountLeverage: number | null,
): TradeCardReturn {
  try {
    const rate =
      spec === null || accountLeverage === null
        ? null
        : effectiveMarginRate(spec as SymbolSpec, accountLeverage);
    const value =
      rate === null
        ? priceMovePercent(trade)
        : returnOnMarginPercent({ ...trade, marginRate: rate });
    const text = value.toFixed(2);
    const percent = text === '-0.00' ? '0.00' : text;
    return {
      percent: percent.startsWith('-') || percent === '0.00' ? percent : `+${percent}`,
      winning: !percent.startsWith('-'),
      leverage: rate === null ? null : `1:${toDecimal(1).div(rate).toDecimalPlaces(0).toFixed()}`,
    };
  } catch {
    return { percent: '—', winning: true, leverage: null };
  }
}
