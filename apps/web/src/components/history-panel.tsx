'use client';

import { useState } from 'react';
import { cn } from '@tp/ui';
import { toDecimal } from '@tp/financial-core';
import {
  money,
  price as formatPrice,
  signedMoney,
  toneClass,
  toneOf,
  utcTime,
  volume as formatVolume,
} from '@/lib/format';
import {
  useAccounts,
  useOrderEvents,
  useOrders,
  usePositions,
  useTrades,
  type OrderRow,
  type PositionRow,
  type SymbolRow,
  type TradeRow,
} from '@/lib/queries';
import { trailLines } from '@/lib/order-trail';
import { ExportBar } from './export-bar';
import { SymbolMark } from './instrument-icon';
import { EmptyState, SideBadge } from './primitives';
import { ShareTradeButton } from './share-card';
import { CLOSE_REASON_WORDS, ORDER_STATUS_WORDS, ORDER_TYPE_WORDS } from '@/lib/server-words';
import { useT } from '@/lib/use-locale';
import { wordsFor, type MessageKey } from '@/lib/messages';

/** The trades whose close falls on the same local calendar day as `now`. */
export function closedToday<T extends { exitTime: string }>(trades: readonly T[], now: Date): T[] {
  const day = (at: Date) => `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`;
  const today = day(now);
  return trades.filter((trade) => day(new Date(trade.exitTime)) === today);
}

export type HistoryTab = 'today' | 'trades' | 'closed' | 'orders';

/**
 * Completed activity.
 *
 * Three views of the same history, because they answer different questions:
 * *trades* are the round trips a trader's P&L is made of, *closed positions* are
 * the position records those round trips came from, and *orders* are the
 * instructions — including the ones the engine rejected. A terminal that only
 * shows fills hides its own refusals.
 */
export function HistoryPanel({
  tab,
  accountId,
  symbols,
  currency,
  symbol = null,
}: {
  tab: HistoryTab;
  accountId: string | null;
  symbols: readonly SymbolRow[];
  currency: string;
  /** Only this instrument's trades. */
  symbol?: string | null;
}) {
  const t = useT();
  const precisionOf = (code: string) =>
    symbols.find((symbol) => symbol.code === code)?.pricePrecision ?? 2;

  const trades = useTrades(accountId, tab === 'trades' || tab === 'today');
  const closed = usePositions(accountId, true);
  const orders = useOrders(accountId, tab === 'orders');
  const accounts = useAccounts();
  const leverage = accounts.data?.find((account) => account.id === accountId)?.leverage ?? null;
  /** The one order whose trail is open. */
  const [openOrder, setOpenOrder] = useState<string | null>(null);

  if (tab === 'trades' || tab === 'today') {
    const unknown = notYetKnown(trades, t);
    if (unknown !== null) return unknown;
    // Today: the trades closed since this day began on the trader's own clock,
    // with the day's net summed as decimals.
    const all = (trades.data ?? []).filter((trade) => symbol === null || trade.symbol === symbol);
    const rows = tab === 'today' ? closedToday(all, new Date()) : all;
    if (rows.length === 0) {
      return (
        <EmptyState art="history">{t(tab === 'today' ? 'empty.today' : 'empty.trades')}</EmptyState>
      );
    }
    const net = rows
      .reduce((sum, trade) => sum.plus(toDecimal(trade.netPnl)), toDecimal(0))
      .toFixed(2);
    return (
      <>
        <ExportBar
          label={
            tab === 'today'
              ? t('history.today', { count: rows.length, net: signedMoney(net, currency) })
              : t('history.countTrades', { count: rows.length })
          }
          filename="trades"
          columns={TRADE_COLUMNS}
          rows={rows.map(tradeToRow)}
        />
        <Table
          head={[
            t('col.closed'),
            t('col.symbol'),
            t('col.side'),
            t('col.volume'),
            t('col.entry'),
            t('col.exit'),
            t('col.commission'),
            t('col.swap'),
            t('pos.netPnl'),
            t('share.column'),
          ]}
        >
          {rows.map((trade) => (
            <tr key={trade.id} className="border-t border-terminal-border/60">
              <Cell muted>{utcTime(trade.exitTime)}</Cell>
              <Cell>
                <SymbolMark code={trade.symbol} />
              </Cell>
              <td className="px-2 py-1.5">
                <SideBadge side={trade.side} />
              </td>
              <Cell right>{formatVolume(trade.volume)}</Cell>
              <Cell right muted>
                {formatPrice(trade.entryPrice, precisionOf(trade.symbol))}
              </Cell>
              <Cell right muted>
                {formatPrice(trade.exitPrice, precisionOf(trade.symbol))}
              </Cell>
              <td
                className="numeric px-2 py-1.5 text-end text-terminal-muted"
                title={t('history.commissionTitle', {
                  entry: trade.entryCommission,
                  exit: trade.exitCommission,
                })}
              >
                {money(trade.commission, currency)}
              </td>
              <Cell right muted>
                {money(trade.swap, currency)}
              </Cell>
              <td
                className={cn('numeric px-2 py-1.5 text-end', toneClass[toneOf(trade.netPnl)])}
                title={`${t('history.gross', { gross: trade.grossPnl })}${trade.closeReason === null ? '' : ` · ${wordsFor(CLOSE_REASON_WORDS, trade.closeReason, t)}`}`}
              >
                {signedMoney(trade.netPnl, currency)}
              </td>
              <td className="py-1 ps-2 pe-3 text-end">
                <ShareTradeButton trade={trade} symbols={symbols} leverage={leverage} />
              </td>
            </tr>
          ))}
        </Table>
      </>
    );
  }

  if (tab === 'closed') {
    const unknown = notYetKnown(closed, t);
    if (unknown !== null) return unknown;
    const rows = (closed.data ?? []).filter((position) => position.closedAt !== null);
    if (rows.length === 0) return <EmptyState art="history">{t('empty.closed')}</EmptyState>;
    return (
      <>
        <ExportBar
          label={t('history.countClosed', { count: rows.length })}
          filename="closed-positions"
          columns={POSITION_COLUMNS}
          rows={rows.map(positionToRow)}
        />
        <Table
          head={[
            t('col.closed'),
            t('col.symbol'),
            t('col.side'),
            t('col.volume'),
            t('col.entry'),
            t('col.reason'),
            t('col.realizedPnl'),
          ]}
        >
          {rows.map((position) => (
            <tr key={position.id} className="border-t border-terminal-border/60">
              <Cell muted>{position.closedAt === null ? '—' : utcTime(position.closedAt)}</Cell>
              <Cell>
                <SymbolMark code={position.symbol} />
              </Cell>
              <td className="px-2 py-1.5">
                <SideBadge side={position.side} />
              </td>
              <Cell right>{formatVolume(position.initialVolume)}</Cell>
              <Cell right muted>
                {formatPrice(position.entryPrice, precisionOf(position.symbol))}
              </Cell>
              <Cell muted>
                {position.closeReason === null
                  ? '—'
                  : wordsFor(CLOSE_REASON_WORDS, position.closeReason, t)}
              </Cell>
              <td
                className={cn(
                  'numeric px-2 py-1.5 text-end',
                  toneClass[toneOf(position.realizedPnl)],
                )}
              >
                {signedMoney(position.realizedPnl, currency)}
              </td>
            </tr>
          ))}
        </Table>
      </>
    );
  }

  const unknown = notYetKnown(orders, t);
  if (unknown !== null) return unknown;
  const rows = orders.data ?? [];
  if (rows.length === 0) return <EmptyState art="orders">{t('empty.orders')}</EmptyState>;
  return (
    <>
      <ExportBar
        label={t('history.countOrders', { count: rows.length })}
        filename="orders"
        columns={ORDER_COLUMNS}
        rows={rows.map(orderToRow)}
      />
      <Table
        head={[
          t('col.created'),
          t('col.symbol'),
          t('col.side'),
          t('col.type'),
          t('col.volume'),
          t('col.filled'),
          t('col.status'),
          t('col.trail'),
        ]}
      >
        {rows.map((order) => (
          <OrderRowWithTrail
            key={order.id}
            order={order}
            open={openOrder === order.id}
            onToggle={() => setOpenOrder((now) => (now === order.id ? null : order.id))}
          />
        ))}
      </Table>
    </>
  );
}

/**
 * "No orders yet" is a claim about the account, and it was made while the
 * list was still loading — and when it had failed to load. Both now say what
 * they are.
 */
function notYetKnown(
  query: { isError: boolean; data: unknown },
  t: (key: MessageKey) => string,
): React.ReactElement | null {
  if (query.isError) return <EmptyState>{t('common.retry')}</EmptyState>;
  if (query.data === undefined) return <EmptyState>{t('common.loading')}</EmptyState>;
  return null;
}

/**
 * One order, and — opened — everything that happened to it, from the
 * server's own trail (`GET /orders/:id/events`): when it was placed, checked,
 * triggered, changed, filled, refused or cancelled, and why. The Orders tab
 * shows where each order ended; the trail answers how it got there, which is
 * the question a trader asks about the order that did not fill.
 */
function OrderRowWithTrail({
  order,
  open,
  onToggle,
}: {
  order: OrderRow;
  open: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  return (
    <>
      <tr className="border-t border-terminal-border/60">
        <Cell muted>{utcTime(order.createdAt)}</Cell>
        <Cell>
          <SymbolMark code={order.symbol} />
        </Cell>
        <td className="px-2 py-1.5">
          <SideBadge side={order.side} />
        </td>
        <Cell muted>{wordsFor(ORDER_TYPE_WORDS, order.type, t)}</Cell>
        <Cell right>{formatVolume(order.volume)}</Cell>
        <Cell right muted>
          {formatVolume(order.filledVolume)}
        </Cell>
        <td className="px-2 py-1.5">
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-label',
              order.status === 'FILLED'
                ? 'bg-terminal-long/15 text-terminal-long'
                : order.status === 'REJECTED' || order.status === 'CANCELLED'
                  ? 'bg-terminal-short/15 text-terminal-short'
                  : 'bg-terminal-raised text-terminal-muted',
            )}
          >
            {wordsFor(ORDER_STATUS_WORDS, order.status, t)}
          </span>
        </td>
        <td className="py-1.5 ps-2 pe-3 text-end">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? `trail-${order.id}` : undefined}
            aria-label={t(open ? 'history.hideTrail' : 'history.showTrail', {
              symbol: order.symbol,
              time: utcTime(order.createdAt),
            })}
            onClick={onToggle}
            className="tp-ctl-sm border border-terminal-border text-terminal-text hover:bg-terminal-raised"
          >
            {open ? t('history.hide') : t('col.trail')}
          </button>
        </td>
      </tr>
      {open ? <TrailRow orderId={order.id} /> : null}
    </>
  );
}

function TrailRow({ orderId }: { orderId: string }) {
  const events = useOrderEvents(orderId);
  const t = useT();
  return (
    <tr id={`trail-${orderId}`} className="bg-terminal-raised/40">
      <td colSpan={8} className="px-3 py-2">
        {events.isError ? (
          <span className="text-caption text-terminal-muted">{t('history.trailError')}</span>
        ) : events.data === undefined ? (
          <span className="text-caption text-terminal-muted">{t('history.trailLoading')}</span>
        ) : events.data.length === 0 ? (
          <span className="text-caption text-terminal-muted">{t('history.trailEmpty')}</span>
        ) : (
          <ol className="space-y-0.5" data-testid="order-trail">
            {trailLines(events.data, t).map((line, index) => (
              <li key={index} className="flex flex-wrap items-baseline gap-x-3 text-caption">
                <span className="numeric text-terminal-muted">{utcTime(line.at)}</span>
                <span className="font-medium text-terminal-text">{line.label}</span>
                {line.facts === '' ? null : (
                  <span className="text-terminal-muted">{line.facts}</span>
                )}
                {line.reason === null ? null : (
                  <span className="text-terminal-warning">{line.reason}</span>
                )}
              </li>
            ))}
          </ol>
        )}
      </td>
    </tr>
  );
}

const TRADE_COLUMNS = [
  'entryTime',
  'exitTime',
  'symbol',
  'side',
  'volume',
  'entryPrice',
  'exitPrice',
  'grossPnl',
  'entryCommission',
  'exitCommission',
  'commission',
  'swap',
  'netPnl',
  'closeReason',
  'tradeId',
];

function tradeToRow(trade: TradeRow): readonly string[] {
  return [
    trade.entryTime,
    trade.exitTime,
    trade.symbol,
    trade.side,
    trade.volume,
    trade.entryPrice,
    trade.exitPrice,
    trade.grossPnl,
    trade.entryCommission,
    trade.exitCommission,
    trade.commission,
    trade.swap,
    trade.netPnl,
    trade.closeReason ?? '',
    trade.id,
  ];
}

const POSITION_COLUMNS = [
  'openedAt',
  'closedAt',
  'symbol',
  'side',
  'initialVolume',
  'entryPrice',
  'margin',
  'commission',
  'swap',
  'realizedPnl',
  'closeReason',
  'positionId',
];

function positionToRow(position: PositionRow): readonly string[] {
  return [
    position.openedAt,
    position.closedAt ?? '',
    position.symbol,
    position.side,
    position.initialVolume,
    position.entryPrice,
    position.margin,
    position.commission,
    position.swap,
    position.realizedPnl,
    position.closeReason ?? '',
    position.id,
  ];
}

const ORDER_COLUMNS = [
  'createdAt',
  'symbol',
  'side',
  'type',
  'status',
  'volume',
  'filledVolume',
  'positionId',
  'orderId',
];

function orderToRow(order: OrderRow): readonly string[] {
  return [
    order.createdAt,
    order.symbol,
    order.side,
    order.type,
    order.status,
    order.volume,
    order.filledVolume,
    order.positionId ?? '',
    order.id,
  ];
}

function Table({ head, children }: { head: readonly string[]; children: React.ReactNode }) {
  return (
    <table className="w-full border-collapse text-xs">
      <thead className="sticky top-0 z-10 bg-terminal-surface">
        <tr className="text-start text-label text-terminal-muted">
          {head.map((label, index) => (
            <th
              key={label}
              className={cn(
                'px-2 py-1.5 font-medium',
                index === 0 && 'ps-3',
                index === head.length - 1 && 'pe-3 text-end',
              )}
            >
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

function Cell({
  children,
  right,
  muted,
}: {
  children: React.ReactNode;
  right?: boolean;
  muted?: boolean;
}) {
  return (
    <td
      className={cn(
        'numeric whitespace-nowrap px-2 py-1.5',
        right === true && 'text-end',
        muted === true ? 'text-terminal-muted' : 'text-terminal-text',
      )}
    >
      {children}
    </td>
  );
}
