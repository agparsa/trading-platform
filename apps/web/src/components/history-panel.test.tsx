// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

/**
 * The Orders tab's trail, rendered. The data hooks are replaced; the table,
 * the toggle and the wording are the real ones.
 */
const events = vi.fn();
const tradesState: { current: unknown[] } = { current: [] };
const ordersState: { current: Record<string, unknown> } = { current: {} };
const ORDER = {
  id: 'o-1',
  symbol: 'XAUUSD',
  side: 'BUY',
  type: 'LIMIT',
  status: 'REJECTED',
  volume: '1.00',
  filledVolume: '0',
  positionId: null,
  createdAt: '2026-10-19T08:00:00.000Z',
};
vi.mock('@/lib/queries', () => ({
  useTrades: () => ({ isError: false, data: tradesState.current }),
  useAccounts: () => ({ data: [{ id: 'acc-1', leverage: 100 }] }),
  useResolutions: () => ({ data: ['1'] }),
  useTradeCardBars: () => ({ data: [] }),
  usePositions: () => ({ data: [] }),
  useOrders: () => ordersState.current,
  useOrderEvents: (id: string | null) => events(id),
}));

vi.mock('@/lib/branding', () => ({ useBrandName: () => 'GoTrade.io' }));

const { HistoryPanel } = await import('./history-panel');

afterEach(() => {
  cleanup();
  events.mockReset();
  tradesState.current = [];
  ordersState.current = { isError: false, data: [ORDER] };
});
ordersState.current = { isError: false, data: [ORDER] };

describe("an order's trail in the Orders tab", () => {
  it('is read only when opened, and says what happened and why', () => {
    events.mockReturnValue({
      isError: false,
      data: [
        {
          type: 'CREATED',
          fromStatus: null,
          toStatus: 'NEW',
          payload: { volume: '1.00', price: '4500.00' },
          at: '2026-10-19T08:00:00.000Z',
        },
        {
          type: 'REJECTED',
          fromStatus: 'TRIGGERED',
          toStatus: 'REJECTED',
          payload: { reason: 'INSUFFICIENT_MARGIN' },
          at: '2026-10-19T09:15:00.000Z',
        },
      ],
    });
    render(<HistoryPanel tab="orders" accountId="acc-1" symbols={[]} currency="USD" />);
    // The hook runs for the closed row with no id, and so asks for nothing.
    expect(events.mock.calls.every(([id]) => id === undefined || id === null)).toBe(true);

    const toggle = screen.getByRole('button', { name: /Show the trail of the XAUUSD order/ });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(events).toHaveBeenCalledWith('o-1');

    const trail = within(screen.getByTestId('order-trail'));
    const steps = trail.getAllByRole('listitem').map((li) => li.textContent);
    expect(steps[0]).toMatch(/Placed.*volume 1\.00 · price 4500\.00/);
    expect(steps[1]).toMatch(/Refused.*INSUFFICIENT_MARGIN/);

    fireEvent.click(screen.getByRole('button', { name: /Hide the trail/ }));
    expect(screen.queryByTestId('order-trail')).toBeNull();
  });

  it('says it is loading, or could not load — not that there are no orders', () => {
    ordersState.current = { isError: false, data: undefined };
    render(<HistoryPanel tab="orders" accountId="acc-1" symbols={[]} currency="USD" />);
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(screen.queryByText('No orders yet.')).toBeNull();
    cleanup();

    ordersState.current = { isError: true, data: undefined };
    render(<HistoryPanel tab="orders" accountId="acc-1" symbols={[]} currency="USD" />);
    expect(screen.getByText(/could not be loaded/)).toBeTruthy();
    expect(screen.queryByText('No orders yet.')).toBeNull();
  });
});

describe('sharing a closed trade', () => {
  it('opens a card that says the result as a percentage and never as money', () => {
    tradesState.current = [
      {
        id: 't-1',
        symbol: 'XAUUSD',
        side: 'BUY',
        volume: '0.73',
        entryPrice: '3630.79',
        exitPrice: '3623.39',
        entryTime: '2026-12-19T08:00:00.000Z',
        exitTime: '2026-12-19T09:00:00.000Z',
        grossPnl: '-540.20',
        entryCommission: '0',
        exitCommission: '0',
        commission: '0',
        swap: '0',
        netPnl: '-540.20',
        closeReason: 'STOP_LOSS',
      },
    ];
    const gold = { code: 'XAUUSD', pricePrecision: 2, marginRate: '0.01' };
    render(
      <HistoryPanel tab="trades" accountId="acc-1" symbols={[gold as never]} currency="USD" />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share the XAUUSD trade' }));
    const dialog = screen.getByRole('dialog', { name: 'Share this trade' });
    const words = `${dialog.textContent} ${within(dialog).getByRole('img').getAttribute('aria-label')}`;
    expect(words).toContain('-20.38%');
    expect(words).toContain('3,630.79');
    expect(words).not.toMatch(/540|0\.73|acc-1/);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
