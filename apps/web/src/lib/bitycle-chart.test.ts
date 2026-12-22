import { describe, expect, it } from 'vitest';
import { bitycleChartUrl, bitycleMarket } from './bitycle-chart';

describe('the Bitycle chart', () => {
  it('is offered only for an instrument that was mapped to a market', () => {
    const map = 'BTCUSD:BTCUSDT,ETHUSD:ETHUSDT';
    expect(bitycleMarket('BTCUSD', map)).toBe('BTCUSDT');
    expect(bitycleMarket('XAUUSD', map)).toBeNull();
    expect(bitycleMarket('BTCUSD', '')).toBeNull();
  });

  it('is off unless the build was told otherwise', () => {
    expect(bitycleMarket('BTCUSD')).toBeNull();
  });

  it("asks for the market with the documented example's parameters and nothing about the trader", () => {
    const url = new URL(bitycleChartUrl('BTCUSDT', 'light', 'devopss.ir'));
    expect(url.origin + url.pathname).toBe('https://widget.bitycle.com/en/ac');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      parentHostname: 'devopss.ir',
      id: 'ac',
      type: 'ac',
      symbol: 'BTCUSDT',
      disabled_features: '["header_saveload","save_chart_properties_to_local_storage"]',
      mode: 'light',
    });
  });
});
