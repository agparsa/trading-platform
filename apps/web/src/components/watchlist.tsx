'use client';

import { InstrumentIcon } from './instrument-icon';
import { marketNotice } from '../lib/market-state';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { entrySideOf } from '@tp/financial-core';
import { cn } from '@tp/ui';
import { price as formatPrice, signedChange } from '@/lib/format';
import { useMarketStats, useQuoteSnapshot, type SymbolRow } from '@/lib/queries';
import { useRealtime, type Quote } from '@/lib/realtime-store';
import {
  TOP_MOVERS,
  categoriesOf,
  loadFavourites,
  saveFavourites,
  toggleFavourite,
  topMovers,
  viewFor,
} from '@/lib/watchlist-prefs';
import { inlineStartVolume, stepVolume, volumeProblem } from '@/lib/ticket';
import { markFor } from '@/lib/instrument-marks';
import { useTickDirection } from '@/lib/use-tick-direction';
import { EmptyState, inputClass } from './primitives';
import { useT } from '@/lib/use-locale';

/**
 * Live instrument list.
 *
 * Quotes arrive over the socket. The REST snapshot exists only so the list is
 * populated before the first tick — otherwise a trader opening the terminal on a
 * quiet market would stare at empty rows and reasonably conclude the platform
 * was broken.
 *
 * The change column comes from the server too, from `GET /market/stats`, and
 * that is deliberate. A browser subtracting the price it remembers from the
 * price it has produces a number that depends on when it connected: two traders
 * would see different changes for the same instrument at the same moment, and
 * neither could say what theirs was measured against.
 *
 * Categories and "Top movers" are views of the same rows, nothing more: the
 * groups are the platform's own (`category` on `GET /symbols`), and the
 * ranking is that same server change, so it moves once a minute rather than
 * on every tick under the trader's cursor.
 *
 * A row opens a ticket of its own — a volume for that instrument and its two
 * prices — and that ticket stages, exactly as the bare prices do. It never
 * sends: the order still goes through the one ticket that checks and asks.
 */
export function Watchlist({
  symbols,
  selected,
  onSelect,
  onTrade,
  defaultVolume = '0.10',
  icons = false,
}: {
  symbols: readonly SymbolRow[];
  selected: string | null;
  onSelect: (code: string) => void;
  /**
   * Stage a market order in the ticket from this row's bid (sell) or ask
   * (buy). The watchlist never sends: the ticket asks, names the order, and
   * applies the same checks as every other order. Absent, the prices are plain.
   */
  onTrade?: (code: string, side: 'BUY' | 'SELL', volume?: string) => void;
  /** The trader's default volume, which a row's ticket opens on where it can. */
  defaultVolume?: string;
  /** Instrument icons on every row — on a phone, where the list has the width. */
  icons?: boolean;
}) {
  const t = useT();
  const snapshot = useQuoteSnapshot();
  const stats = useMarketStats();
  const quotes = useRealtime((state) => state.quotes);

  const [search, setSearch] = useState('');
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [favourites, setFavourites] = useState<string[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [movers, setMovers] = useState(false);
  /** The one row whose own ticket is open. One, so the list stays a list. */
  const [opened, setOpened] = useState<string | null>(null);

  // Read once on mount, not during render: the server has no `window`, and a
  // value read during render would differ between the server pass and the
  // first client pass.
  useEffect(() => {
    setFavourites(loadFavourites(typeof window === 'undefined' ? undefined : window.localStorage));
  }, []);

  const star = useCallback((code: string) => {
    setFavourites((current) => {
      const next = toggleFavourite(current, code);
      saveFavourites(typeof window === 'undefined' ? undefined : window.localStorage, next);
      return next;
    });
  }, []);

  const seeded = useMemo(() => {
    const merged: Record<string, Quote> = {};
    for (const quote of snapshot.data ?? []) merged[quote.symbol] = quote;
    return { ...merged, ...quotes };
  }, [snapshot.data, quotes]);

  const changes = useMemo(
    () => Object.fromEntries((stats.data ?? []).map((row) => [row.symbol, row])),
    [stats.data],
  );

  const categories = useMemo(() => categoriesOf(symbols), [symbols]);
  // A category chosen earlier that the list no longer has — the last
  // instrument in it was disabled — is no filter at all, not an empty list
  // with no visible reason.
  const activeCategory = category !== null && categories.includes(category) ? category : null;

  const view = useMemo(
    () => viewFor(symbols, favourites, search, favouritesOnly, activeCategory),
    [symbols, favourites, search, favouritesOnly, activeCategory],
  );

  const rows = useMemo(() => {
    if (!movers) return [...view.favourites, ...view.others];
    // Ranked from the platform's order, not favourites-first, so a tie keeps
    // the place it has in the full list.
    const shown = new Set([...view.favourites, ...view.others].map((item) => item.code));
    return topMovers(
      symbols.filter((item) => shown.has(item.code)),
      changes,
    );
  }, [movers, view, symbols, changes]);

  if (symbols.length === 0) {
    return <EmptyState>{t('empty.instruments')}</EmptyState>;
  }

  const emptyMessage = movers
    ? stats.isError
      ? t('wl.changesUnavailable')
      : stats.data === undefined
        ? t('wl.changesLoading')
        : t('wl.nothingMoved')
    : favouritesOnly && favourites.length === 0
      ? t('wl.noFavourites')
      : t('wl.noMatch');

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 px-2 pb-1.5 pt-2">
        <label className="relative min-w-0 flex-1">
          <svg
            aria-hidden
            viewBox="0 0 20 20"
            className="pointer-events-none absolute start-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-terminal-muted"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <circle cx="8.5" cy="8.5" r="5.5" />
            <path d="m13 13 4 4" />
          </svg>
          <input
            className={cn(
              inputClass,
              'rounded-md border-transparent bg-terminal-raised py-1.5 ps-8 font-sans text-caption focus:border-terminal-accent',
            )}
            placeholder={t('wl.search')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('wl.searchLabel')}
          />
        </label>
        <button
          type="button"
          onClick={() => setFavouritesOnly((on) => !on)}
          aria-pressed={favouritesOnly}
          title={favouritesOnly ? t('wl.favouritesOn') : t('wl.favouritesOff')}
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-caption transition-colors',
            favouritesOnly
              ? 'bg-terminal-warning/10 text-terminal-warning'
              : 'text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text',
          )}
        >
          ★
        </button>
        <button
          type="button"
          onClick={() => setMovers((on) => !on)}
          aria-pressed={movers}
          title={movers ? t('wl.moversOn', { count: TOP_MOVERS }) : t('wl.moversOff')}
          className={cn(
            'h-7 shrink-0 rounded-md px-2 text-caption font-medium transition-colors',
            movers
              ? 'bg-terminal-accent/10 text-terminal-accent'
              : 'text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text',
          )}
        >
          {t('wl.movers')}
        </button>
      </div>

      {categories.length > 0 && (
        <div
          role="group"
          aria-label={t('wl.category')}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-terminal-border px-2 pb-2 [scrollbar-width:none]"
        >
          {[null, ...categories].map((name) => {
            const on = name === activeCategory;
            return (
              <button
                key={name ?? 'all'}
                type="button"
                onClick={() => setCategory(name)}
                aria-pressed={on}
                className={cn(
                  'shrink-0 rounded-full border px-2.5 py-0.5 text-caption font-medium transition-colors',
                  on
                    ? 'border-terminal-text bg-terminal-text text-terminal-surface'
                    : 'border-terminal-border text-terminal-muted hover:border-terminal-muted hover:text-terminal-text',
                )}
              >
                {name ?? t('wl.all')}
              </button>
            );
          })}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto" data-testid="watchlist-rows">
        {rows.length === 0 ? (
          <EmptyState art="search">{emptyMessage}</EmptyState>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-terminal-surface">
              <tr className="border-b border-terminal-border text-start text-label text-terminal-muted">
                <th className="py-1.5 ps-2 pe-1 font-medium">{t('col.symbol')}</th>
                <th className="px-1 py-1.5 text-end font-medium">{t('col.bid')}</th>
                <th className="px-1 py-1.5 text-end font-medium">{t('col.ask')}</th>
                <th className="py-1.5 ps-1 pe-2 text-end font-medium" title={t('wl.changeTitle')}>
                  {t('wl.change')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((symbol) => (
                <WatchlistRow
                  key={symbol.code}
                  symbol={symbol}
                  quote={seeded[symbol.code]}
                  stats={changes[symbol.code]}
                  starred={favourites.includes(symbol.code)}
                  selected={symbol.code === selected}
                  onSelect={onSelect}
                  onStar={star}
                  onTrade={onTrade}
                  opened={symbol.code === opened}
                  onToggle={(code) => setOpened((now) => (now === code ? null : code))}
                  defaultVolume={defaultVolume}
                  icons={icons}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

interface DailyStatsRow {
  symbol: string;
  change: string | null;
  changePercent: string | null;
  reference: string | null;
  referenceKind: 'PREVIOUS_CLOSE' | 'SESSION_OPEN' | 'NONE';
  high: string | null;
  low: string | null;
}

/**
 * The instrument's mark.
 *
 * Eight six-letter codes in one weight is a wall of text — XAUUSD, XAGUSD and
 * AUDUSD are the same shape to an eye that is scanning rather than reading. The
 * badge is what the eye lands on; the code beside it is what confirms.
 *
 * `aria-hidden`, because the code is right there in the same cell and a screen
 * reader announcing "Gold XAUUSD" would be reading the row twice. Dropped below
 * `xl`, where the panel is too narrow for it and the four numbers at once.
 */
function WatchlistRow({
  symbol,
  quote,
  stats,
  starred,
  selected,
  onSelect,
  onStar,
  onTrade,
  opened,
  onToggle,
  defaultVolume,
  icons,
}: {
  symbol: SymbolRow;
  quote: Quote | undefined;
  stats: DailyStatsRow | undefined;
  starred: boolean;
  selected: boolean;
  onSelect: (code: string) => void;
  onStar: (code: string) => void;
  onTrade?: (code: string, side: 'BUY' | 'SELL', volume?: string) => void;
  opened: boolean;
  onToggle: (code: string) => void;
  defaultVolume: string;
  icons: boolean;
}) {
  // A closed market or a missing quote has no price to deal at; the cell stays
  // a price, not a button that the server would only refuse.
  const tradeable = onTrade !== undefined && symbol.sessionOpen && quote !== undefined;
  const bidTick = useTickDirection(quote?.bid, 600);
  const askTick = useTickDirection(quote?.ask, 600);
  const t = useT();
  const changePercent = stats?.changePercent ?? null;
  // Fewer decimals as the move grows, so the column keeps one width: "+0.01%",
  // "+20.6%", "+168%". The last column is the one a narrow panel cuts off.
  const changeSize = Math.abs(Number(changePercent ?? 0));
  const change = signedChange(changePercent, changeSize >= 100 ? 0 : changeSize >= 10 ? 1 : 2);
  const changeTone =
    change.direction === 'up'
      ? 'bg-terminal-long/10 text-terminal-long'
      : change.direction === 'down'
        ? 'bg-terminal-short/10 text-terminal-short'
        : 'bg-terminal-raised text-terminal-muted';

  const ticketId = `row-ticket-${symbol.code}`;

  return (
    <Fragment>
      <tr
        onClick={() => onSelect(symbol.code)}
        aria-selected={selected}
        className={cn(
          'cursor-pointer border-b border-terminal-border/60 transition-colors duration-150',
          selected
            ? 'bg-terminal-accent/5 shadow-[inset_2px_0_0_var(--color-terminal-accent)]'
            : 'hover:bg-terminal-raised',
        )}
      >
        {/* Tight padding throughout, because every column must fit the panel:
          the change column is last, and when it was cut off the number
          "Movers" ranks by sat behind a scroll bar. A session label wraps
          under the code rather than widening the column. */}
        <td className="py-1.5 ps-2 pe-1 2xl:py-2">
          <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <button
                type="button"
                onClick={(event) => {
                  // The row selects an instrument; the star does not.
                  event.stopPropagation();
                  onStar(symbol.code);
                }}
                aria-pressed={starred}
                aria-label={t(starred ? 'wl.unstar' : 'wl.star', { code: symbol.code })}
                /**
                 * The resting star is `muted`, not `border`.
                 *
                 * It was `text-terminal-border` — #232a35 on a #12161d row, which
                 * is **1.26:1**. The intent was "subtle until hovered" and the
                 * effect was invisible: the only way to favourite an instrument
                 * was a control most people cannot see is there. axe never said
                 * so, because the row background is semi-transparent and it files
                 * those as undetermined rather than failing them.
                 *
                 * `muted` is the token this UI already uses for secondary text, so
                 * the star stays quiet against the instrument code beside it while
                 * clearing 4.5:1. The three states remain distinct: quiet, brighter
                 * on hover, warning-coloured when set.
                 */
                className={cn(
                  'text-caption leading-none transition-colors',
                  starred
                    ? 'text-terminal-warning'
                    : 'text-terminal-muted hover:text-terminal-text',
                )}
              >
                ★
              </button>
              {icons ? (
                <InstrumentIcon code={symbol.code} size={18} />
              ) : (
                // On a desktop panel the icon appears where it fits: it was
                // a text badge, hidden below xl for the same reason.
                <span className="hidden xl:inline-flex">
                  <InstrumentIcon code={symbol.code} size={20} />
                </span>
              )}
              <span className="flex flex-col leading-tight">
                <span className="font-semibold text-terminal-text">{symbol.code}</span>
                <span className="hidden max-w-20 truncate text-micro text-terminal-muted 2xl:block">
                  {markFor(symbol.code).label}
                </span>
              </span>
              {onTrade === undefined ? null : (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggle(symbol.code);
                  }}
                  aria-expanded={opened}
                  // Only while there is something to point at.
                  aria-controls={opened ? ticketId : undefined}
                  aria-label={t(opened ? 'wl.ticketClose' : 'wl.ticketOpen', { code: symbol.code })}
                  title={opened ? t('wl.ticketCloseTitle') : t('wl.ticketOpenTitle')}
                  className={cn(
                    'text-label leading-none transition-colors',
                    opened
                      ? 'text-terminal-accent'
                      : 'text-terminal-muted hover:text-terminal-text',
                  )}
                >
                  {opened ? '▾' : '▸'}
                </button>
              )}
            </span>
            {/* One word in a column with no room for more; the title carries the
              reason and, where the platform knows it, the opening time. */}
            {symbol.sessionOpen ? null : (
              <span
                className="rounded bg-terminal-raised px-1 text-micro text-terminal-muted"
                title={
                  symbol.market === undefined
                    ? t('wl.outsideSession')
                    : (marketNotice(symbol.market, symbol.code).detail ?? t('wl.outsideSession'))
                }
              >
                {symbol.market === undefined
                  ? t('wl.closed')
                  : marketNotice(symbol.market, symbol.code).label}
              </span>
            )}
          </div>
        </td>
        {/* The bid sells and the ask buys, in the sides' own colours as the
            ticket's buttons are; a tick washes the cell the way it moved. */}
        <td className="numeric px-1 py-1.5 text-end font-medium text-terminal-short 2xl:text-body">
          <TickWash tick={bidTick}>
            {tradeable ? (
              <PriceButton
                side="SELL"
                code={symbol.code}
                price={formatPrice(quote.bid, symbol.pricePrecision)}
                onTrade={onTrade}
              />
            ) : quote === undefined ? (
              <span className="text-terminal-muted">—</span>
            ) : (
              formatPrice(quote.bid, symbol.pricePrecision)
            )}
          </TickWash>
        </td>
        <td className="numeric px-1 py-1.5 text-end font-medium text-terminal-long 2xl:text-body">
          <TickWash tick={askTick}>
            {tradeable ? (
              <PriceButton
                side="BUY"
                code={symbol.code}
                price={formatPrice(quote.ask, symbol.pricePrecision)}
                onTrade={onTrade}
              />
            ) : quote === undefined ? (
              <span className="text-terminal-muted">—</span>
            ) : (
              formatPrice(quote.ask, symbol.pricePrecision)
            )}
          </TickWash>
        </td>
        <td
          className="py-1.5 ps-1 pe-2 text-end"
          title={
            stats === undefined || stats.reference === null
              ? t('wl.noReference')
              : t(
                  stats.referenceKind === 'PREVIOUS_CLOSE'
                    ? 'wl.changeFromClose'
                    : 'wl.changeFromOpen',
                  { change: stats.change ?? '—', reference: stats.reference },
                )
          }
        >
          {/* An em dash, never a zero. "No reference yet" and "unchanged" are
            different claims and only one of them is ever true here. */}
          <span
            className={cn(
              'numeric inline-block min-w-10 rounded px-1 py-0.5 text-center text-label font-semibold',
              changeTone,
            )}
          >
            {change.text}
          </span>
        </td>
      </tr>
      {opened && onTrade !== undefined ? (
        <RowTicket
          id={ticketId}
          symbol={symbol}
          quote={quote}
          defaultVolume={defaultVolume}
          onTrade={onTrade}
        />
      ) : null}
    </Fragment>
  );
}

/**
 * A ticket inside a watchlist row: a volume for this instrument, and its bid
 * and ask to sell or buy that volume at.
 *
 * The volume is chosen *here* because the bare prices cannot choose one —
 * they stage whatever the main ticket held, which was picked for whichever
 * instrument it showed before. The row knows its own instrument's lot step,
 * minimum and maximum, and refuses a volume the server would refuse before
 * offering to stage it.
 *
 * Pressing a price stages; it does not send. The main ticket switches to
 * this instrument and this volume and asks "Send SELL 0.20 XAUUSD at
 * market?", with every check it applies to any other order.
 */
function RowTicket({
  id,
  symbol,
  quote,
  defaultVolume,
  onTrade,
}: {
  id: string;
  symbol: SymbolRow;
  quote: Quote | undefined;
  defaultVolume: string;
  onTrade: (code: string, side: 'BUY' | 'SELL', volume?: string) => void;
}) {
  const [volume, setVolume] = useState(() => inlineStartVolume(symbol, defaultVolume));
  const t = useT();
  const problem = volumeProblem(symbol, volume);
  const closedReason = !symbol.sessionOpen
    ? t('wl.marketClosed')
    : quote === undefined
      ? t('wl.noPrice')
      : null;
  const ready = problem === null && closedReason === null && quote !== undefined;
  const lots = volume.trim();

  return (
    <tr id={id} className="tp-enter border-b border-terminal-border/60 bg-terminal-raised/60">
      <td colSpan={4} className="px-2 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setVolume(stepVolume(symbol, volume, -1))}
            aria-label={t('wl.decrease', { code: symbol.code })}
            className="shrink-0 rounded border border-terminal-border px-1.5 py-0.5 text-terminal-text hover:bg-terminal-raised"
          >
            −
          </button>
          <input
            className={cn(inputClass, 'numeric min-w-0 py-0.5 text-center text-xs')}
            value={volume}
            inputMode="decimal"
            aria-label={t('wl.volume', { code: symbol.code })}
            aria-invalid={problem !== null}
            aria-describedby={problem === null ? undefined : `${id}-problem`}
            onChange={(event) => setVolume(event.target.value)}
          />
          <button
            type="button"
            onClick={() => setVolume(stepVolume(symbol, volume, 1))}
            aria-label={t('wl.increase', { code: symbol.code })}
            className="shrink-0 rounded border border-terminal-border px-1.5 py-0.5 text-terminal-text hover:bg-terminal-raised"
          >
            +
          </button>
        </div>
        {problem === null ? null : (
          <p id={`${id}-problem`} className="mt-1 text-caption text-terminal-short">
            {problem}
          </p>
        )}
        <div className="mt-1 flex gap-1">
          {(['SELL', 'BUY'] as const).map((side) => {
            const at =
              quote === undefined
                ? null
                : formatPrice(quote[entrySideOf(side)], symbol.pricePrecision);
            return (
              <button
                key={side}
                type="button"
                disabled={!ready}
                onClick={() => onTrade(symbol.code, side, lots)}
                // The name starts with exactly what the button shows — "Sell
                // 0.71580" — and then says what it is for. A name that put the
                // lots first did not contain the visible text, which a person
                // using voice control reads off the screen to say.
                aria-label={`${t(side === 'BUY' ? 'wl.buy' : 'wl.sell')}${
                  at === null ? '' : ` ${at}`
                }${t('wl.rowTicketFor', { lots, code: symbol.code })}`}
                title={t('wl.stagesTitle')}
                // Solid, as the main ticket's buttons are: the tinted version
                // put the short colour on its own tint at 4.2:1, which the
                // terminal's accessibility audit refused.
                className={cn(
                  'tp-btn flex-1 rounded px-1 py-1 text-caption font-medium disabled:cursor-not-allowed disabled:opacity-50',
                  side === 'BUY'
                    ? 'tp-glow-long bg-terminal-long text-terminal-bg hover:brightness-95'
                    : 'tp-glow-short bg-terminal-short text-terminal-bg hover:brightness-95',
                )}
              >
                {t(side === 'BUY' ? 'wl.buy' : 'wl.sell')}
                {at === null ? null : (
                  <>
                    {' '}
                    <span className="numeric">{at}</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
        {closedReason === null ? null : (
          <p className="mt-1 text-caption text-terminal-muted">{closedReason}</p>
        )}
      </td>
    </tr>
  );
}

/**
 * A price that stages an order: the bid sells, the ask buys — the price each
 * side would actually deal at. It looks like the price it replaces until
 * hovered or focused, so the list reads as a list, and its accessible name
 * says what pressing it does rather than reading out a number.
 */
function PriceButton({
  side,
  code,
  price,
  onTrade,
}: {
  side: 'BUY' | 'SELL';
  code: string;
  price: string;
  onTrade: (code: string, side: 'BUY' | 'SELL') => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      aria-label={t(side === 'BUY' ? 'wl.buyAt' : 'wl.sellAt', { code, price }, false)}
      title={t(side === 'BUY' ? 'wl.buyAtAsk' : 'wl.sellAtBid')}
      onClick={(event) => {
        // The row selects; the price stages an order (which selects too).
        event.stopPropagation();
        onTrade(code, side);
      }}
      className={cn(
        'numeric rounded px-0.5 transition-colors',
        side === 'BUY'
          ? 'hover:bg-terminal-long/20 focus-visible:bg-terminal-long/20'
          : 'hover:bg-terminal-short/20 focus-visible:bg-terminal-short/20',
      )}
    >
      {price}
    </button>
  );
}

/**
 * A price cell's wash: the cell flashes the way the price just moved, and
 * replays on every move — two identical animations, swapped per tick, so the
 * element is never remounted and a focused price button keeps its focus.
 */
function TickWash({
  tick,
  children,
}: {
  tick: { direction: 'up' | 'down' | null; tick: number };
  children: React.ReactNode;
}) {
  const parity = tick.tick % 2 === 0 ? '' : '-alt';
  return (
    <span
      className={cn(
        'inline-block rounded xl:px-0.5',
        tick.direction === 'up'
          ? `tp-tick-up${parity}`
          : tick.direction === 'down'
            ? `tp-tick-down${parity}`
            : null,
      )}
    >
      {children}
    </span>
  );
}
