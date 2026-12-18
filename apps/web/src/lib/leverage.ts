import { ONE, effectiveMarginRate, type SymbolSpec } from '@tp/financial-core';

/**
 * The leverage an order on this instrument is actually margined at, as
 * "1:100" — the instrument's own rate where it is stricter than the
 * account's, by the same formula the server takes margin with. A dash when
 * there is no account to ask about, or nothing sensible to say.
 */
export function effectiveLeverage(
  spec: Pick<SymbolSpec, 'marginRate'>,
  accountLeverage: number | undefined,
): string {
  if (accountLeverage === undefined || !(accountLeverage > 0)) return '—';
  try {
    const rate = effectiveMarginRate(spec as SymbolSpec, accountLeverage);
    if (rate.lte(0)) return '—';
    return `1:${ONE.div(rate).toDecimalPlaces(0).toString()}`;
  } catch {
    return '—';
  }
}
