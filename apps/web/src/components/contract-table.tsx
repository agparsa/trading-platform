'use client';

import type { AccountSummary } from '@/lib/queries';
import { Fragment, useState } from 'react';
import Link from 'next/link';
import {
  commissionPerLotFor,
  marginTerms,
  plain,
  tickValuePerLot,
  weeklyHours,
} from '@tp/trading-core';
import { cn } from '@tp/ui';
import { price, signedChange, toneClass, toneOf } from '@/lib/format';
import { marketNotice } from '@/lib/market-state';
import {
  useSymbolDetail,
  type MarketStatsRow,
  type QuoteRow,
  type SymbolRow,
  type TradingSession,
} from '@/lib/queries';
import { InstrumentIcon } from './instrument-icon';
import { EmptyState } from './primitives';

/**
 * Every instrument this firm offers, on the terms it offers it.
 *
 * The terms are `GET /symbols` — the firm's own where it has set them, the
 * platform's where it has not — which is what the engine prices, margins and
 * charges with. Before this screen a trader could only learn an instrument's
 * commission or swap by trading it and reading the ledger.
 *
 * Margin is shown twice when the account's leverage binds: the instrument's
 * rate, and the rate this account is actually charged, which is the larger of
 * that and one over the leverage.
 */
export function ContractTable({
  symbols,
  leverage,
  commission,
  quotes = [],
  stats = [],
}: {
  symbols: readonly SymbolRow[];
  /** The selected account's leverage; absent, only the instrument's rate is shown. */
  leverage: number | undefined;
  /** The selected account's fee schedule, when it is on one: its commission is the account's. */
  commission?: AccountSummary['commission'];
  /** The server's prices now, and the day's change. */
  quotes?: readonly QuoteRow[];
  stats?: readonly MarketStatsRow[];
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (symbols.length === 0) return <EmptyState>No instruments are enabled.</EmptyState>;

  return (
    <table className="w-full border-collapse text-sm" data-testid="contract-table">
      <thead className="sticky top-0 z-10 bg-terminal-surface">
        <tr className="text-start text-caption text-terminal-muted">
          <th className="py-2.5 ps-4 pe-2 font-medium">Instrument</th>
          <th className="px-2 py-2.5 text-end font-medium">Bid / Ask</th>
          <th className="px-2 py-2.5 text-end font-medium">Contract</th>
          <th
            className="px-2 py-2.5 text-end font-medium"
            title="Tick size, and what one tick is worth on one lot"
          >
            Tick
          </th>
          <th className="px-2 py-2.5 text-end font-medium">Volume</th>
          <th className="px-2 py-2.5 text-end font-medium">Margin</th>
          <th
            className="px-2 py-2.5 text-end font-medium"
            title="Per lot, charged when a position opens and again when it closes"
          >
            Commission
          </th>
          <th className="px-2 py-2.5 text-end font-medium" title="Per lot, per night held">
            Swap long / short
          </th>
          <th className="py-2.5 ps-2 pe-4 text-end font-medium">Hours</th>
        </tr>
      </thead>
      <tbody>
        {symbols.map((symbol) => {
          const margin = marginTerms(symbol, leverage);
          const expanded = open === symbol.code;
          return (
            <Fragment key={symbol.code}>
              <tr className="border-t border-terminal-border/60 align-top">
                <td className="py-2.5 ps-4 pe-2">
                  <div className="flex items-center gap-3">
                    <InstrumentIcon code={symbol.code} size={30} />
                    <div className="min-w-0">
                      <Link
                        href={`/terminal?symbol=${symbol.code}`}
                        className="text-sm font-semibold text-terminal-text hover:text-terminal-accent"
                        title={`Open ${symbol.code} in the terminal`}
                      >
                        {symbol.code}
                      </Link>
                      <div className="whitespace-nowrap text-caption text-terminal-muted">
                        {symbol.description}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="whitespace-nowrap px-2 py-2.5 text-end">
                  <Price
                    symbol={symbol}
                    quote={quotes.find((row) => row.symbol === symbol.code)}
                    stats={stats.find((row) => row.symbol === symbol.code)}
                  />
                </td>
                <td className="numeric whitespace-nowrap px-2 py-2.5 text-end text-terminal-text">
                  {plain(symbol.contractSize)}
                  <div className="font-sans text-caption text-terminal-muted">
                    quoted in {symbol.quoteCurrency}
                  </div>
                </td>
                <td className="numeric whitespace-nowrap px-2 py-2.5 text-end text-terminal-text">
                  {plain(symbol.tickSize)}
                  <div className="font-sans text-caption text-terminal-muted">
                    {tickValuePerLot(symbol)} {symbol.quoteCurrency} a lot
                  </div>
                </td>
                <td className="numeric whitespace-nowrap px-2 py-2.5 text-end text-terminal-text">
                  {plain(symbol.minVolume)} – {plain(symbol.maxVolume)}
                  <div className="font-sans text-caption text-terminal-muted">
                    step {plain(symbol.volumeStep)}
                  </div>
                </td>
                <td className="numeric whitespace-nowrap px-2 py-2.5 text-end text-terminal-text">
                  {margin.charged ?? margin.instrument}
                  {margin.leverageBinds ? (
                    <div className="ms-auto max-w-40 whitespace-normal font-sans text-caption text-terminal-muted">
                      instrument {margin.instrument}; your leverage sets it
                    </div>
                  ) : null}
                </td>
                <td className="numeric whitespace-nowrap px-2 py-2.5 text-end text-terminal-text">
                  {plain(commissionPerLotFor(symbol, { commission: commission ?? null }))}{' '}
                  {symbol.quoteCurrency}
                  {commissionPerLotFor(symbol, { commission: commission ?? null }) !==
                  symbol.commissionPerLot ? (
                    <div className="font-sans text-caption text-terminal-muted">
                      your rate; standard {plain(symbol.commissionPerLot)}
                    </div>
                  ) : null}
                </td>
                <td className="numeric whitespace-nowrap px-2 py-2.5 text-end">
                  <span className={toneClass[toneOf(symbol.swapLongPerLot)]}>
                    {plain(symbol.swapLongPerLot)}
                  </span>
                  <span className="text-terminal-muted"> / </span>
                  <span className={toneClass[toneOf(symbol.swapShortPerLot)]}>
                    {plain(symbol.swapShortPerLot)}
                  </span>
                </td>
                <td className="py-2.5 ps-2 pe-4 text-end">
                  <div className="flex items-center justify-end gap-3 whitespace-nowrap">
                    <span className="flex items-center gap-1.5 text-caption text-terminal-muted">
                      <span
                        aria-hidden
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          symbol.sessionOpen ? 'bg-terminal-long' : 'bg-terminal-muted',
                        )}
                      />
                      {symbol.market === undefined
                        ? symbol.sessionOpen
                          ? 'Open'
                          : 'Closed'
                        : marketNotice(symbol.market, symbol.code).label}
                    </span>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={expanded ? `hours-${symbol.code}` : undefined}
                      aria-label={`${expanded ? 'Hide hours' : 'Hours'} for ${symbol.code}`}
                      onClick={() => setOpen(expanded ? null : symbol.code)}
                      className="tp-ctl-sm border border-terminal-border text-terminal-text hover:bg-terminal-raised"
                    >
                      {expanded ? 'Hide' : 'Hours'}
                    </button>
                  </div>
                </td>
              </tr>
              {expanded ? <HoursRow code={symbol.code} /> : null}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

/** The bid and the ask as the server last quoted them, and how far the day has moved. */
function Price({
  symbol,
  quote,
  stats,
}: {
  symbol: SymbolRow;
  quote: QuoteRow | undefined;
  stats: MarketStatsRow | undefined;
}) {
  const change = signedChange(stats?.changePercent);
  return (
    <>
      <span className="numeric text-sm font-semibold text-terminal-text">
        {price(quote?.bid, symbol.pricePrecision)}
        <span className="font-normal text-terminal-muted"> / </span>
        {price(quote?.ask, symbol.pricePrecision)}
      </span>
      <div
        className={cn(
          'numeric text-caption font-medium',
          change.direction === 'up'
            ? 'text-terminal-long'
            : change.direction === 'down'
              ? 'text-terminal-short'
              : 'text-terminal-muted',
        )}
      >
        {change.text}
      </div>
    </>
  );
}

/**
 * The week's hours, asked for only when somebody opens them: the list
 * endpoint leaves sessions out, and most visitors do not need eight.
 */
function HoursRow({ code }: { code: string }) {
  const detail = useSymbolDetail(code);
  return (
    <tr id={`hours-${code}`} className="bg-terminal-raised/40">
      <td colSpan={9} className="px-4 py-3 text-caption">
        {detail.isError ? (
          <span className="text-terminal-muted">The trading hours could not be loaded.</span>
        ) : detail.data === undefined ? (
          <span className="text-terminal-muted">Loading the trading hours…</span>
        ) : (
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-terminal-muted">
              Trading hours ({detail.data.session.timezone}):
            </span>
            {hoursInWords(detail.data.session).map((line) => (
              <span key={line} className="numeric text-terminal-text">
                {line}
              </span>
            ))}
          </div>
        )}
      </td>
    </tr>
  );
}

/** The hours as lines, or the one sentence there is when they are not a list. */
function hoursInWords(session: TradingSession): readonly string[] {
  const hours = weeklyHours(session);
  if (hours === 'none') return ['No trading hours are configured'];
  if (hours === 'always') return ['Around the clock, every day'];
  return hours;
}
