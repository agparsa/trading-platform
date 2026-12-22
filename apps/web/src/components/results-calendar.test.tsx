// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

/**
 * The trading calendar, rendered over a stand-in for the trades query. Its
 * figures are sums the trader could make by hand, so the test makes them.
 */
const trades: { current: unknown[] } = { current: [] };
vi.mock('@/lib/queries', () => ({
  useTrades: () => ({ data: trades.current }),
  useSymbols: () => ({ data: [{ code: 'XAUUSD', pricePrecision: 2 }] }),
}));

const { ResultsCalendar } = await import('./results-calendar');

const trade = (id: string, netPnl: string, exitTime: string) => ({
  id,
  symbol: 'XAUUSD',
  side: 'BUY',
  entryPrice: '4585.5',
  exitPrice: '4586.0',
  entryTime: exitTime,
  exitTime,
  netPnl,
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const open = () => {
  vi.useFakeTimers({ now: new Date('2026-12-22T12:00:00.000Z'), toFake: ['Date'] });
  trades.current = [
    trade('a', '0.10', '2026-12-17T09:00:00.000Z'),
    trade('b', '0.20', '2026-12-17T10:00:00.000Z'),
    trade('c', '-40.00', '2026-12-18T10:00:00.000Z'),
    trade('d', '12.00', '2026-11-30T10:00:00.000Z'),
  ];
  render(<ResultsCalendar accountId="acc-1" currency="USD" timeZone="UTC" />);
};

describe('the trading calendar', () => {
  it('opens on this month, adds it up, and names each day by its result', () => {
    open();
    expect(screen.getByText('December 2026')).toBeTruthy();
    expect(screen.getByTestId('calendar-net').textContent).toBe('-$39.70');
    expect(screen.getByRole('button', { name: '2026-12-17: +$0.30, 2 trades' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '2026-12-18: -$40.00, 1 trade' })).toBeTruthy();
  });

  it("lists a day's trades when it is pressed", () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /^2026-12-17/ }));
    const day = within(screen.getByTestId('calendar-day'));
    expect(day.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      expect.stringContaining('+$0.10'),
      expect.stringContaining('+$0.20'),
    ]);
  });

  it('goes back as far as the first trade and no further, and never past today', () => {
    open();
    const back = screen.getByRole('button', { name: 'Previous month' }) as HTMLButtonElement;
    expect((screen.getByRole('button', { name: 'Next month' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(back);
    expect(screen.getByText('November 2026')).toBeTruthy();
    expect(screen.getByTestId('calendar-net').textContent).toBe('+$12.00');
    expect(back.disabled).toBe(true);
  });
});
