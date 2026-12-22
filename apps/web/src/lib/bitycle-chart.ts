/**
 * Bitycle's Advance Chart, as an address to frame.
 *
 * The widget is a page of Bitycle's (`widget.bitycle.com/en/ac`) shown in an
 * iframe. The parameters below are the ones in its published example
 * (docs.bitycle.com, "Advance Chart"): `parentHostname`, `id`, `type`,
 * `symbol`, `disabled_features`, `mode`. Its options table could not be read,
 * so nothing outside that example is used, and `mode=light` — the example
 * shows only `dark` — is pending verification. See docs/charting.md.
 *
 * It is somebody else's chart: their data, no word back to this page. No
 * price is read out of it, no level is drawn on it, and no order knows it.
 */
const WIDGET = 'https://widget.bitycle.com/en/ac';

/**
 * Which instruments have a Bitycle chart, `BTCUSD:BTCUSDT,ETHUSD:ETHUSDT`,
 * baked in at build time. Empty is off, and off is the default.
 */
const CONFIGURED = process.env.NEXT_PUBLIC_BITYCLE_CHART ?? '';

export function bitycleMarket(code: string, configured: string = CONFIGURED): string | null {
  for (const pair of configured.split(',')) {
    const [ours, market] = pair.split(':').map((part) => part.trim());
    if (ours === code && market) return market;
  }
  return null;
}

export function bitycleChartUrl(market: string, mode: 'light' | 'dark', hostname: string): string {
  const query = new URLSearchParams({
    parentHostname: hostname,
    id: 'ac',
    type: 'ac',
    symbol: market,
    disabled_features: JSON.stringify([
      'header_saveload',
      'save_chart_properties_to_local_storage',
    ]),
    mode,
  });
  return `${WIDGET}?${query.toString()}`;
}
