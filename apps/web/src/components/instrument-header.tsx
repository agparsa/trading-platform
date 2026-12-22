'use client';

import { useEffect, useState } from 'react';
import { cn } from '@tp/ui';
import { markFor } from '@/lib/instrument-marks';
import { effectiveLeverage } from '@/lib/leverage';
import { countdown, marketNotice } from '@/lib/market-state';
import { price as formatPrice, signedChange } from '@/lib/format';
import { useMarketStats, type AccountSummary, type SymbolRow } from '@/lib/queries';
import { useRealtime } from '@/lib/realtime-store';
import { useTickDirection } from '@/lib/use-tick-direction';
import { useT } from '@/lib/use-locale';
import { InstrumentIcon } from './instrument-icon';

/**
 * The instrument across the top of the chart, as an exchange's trading page
 * opens: its mark and name, the price in large type, today's move, and the
 * facts a trader checks before an order — today's range, the spread, the
 * swap each way, the contract, the leverage, and how long until the session
 * shuts (or opens).
 *
 * Every figure is the server's: the quote from the socket, the day's change
 * and range from `/market/stats`, the rest from the instrument. The leverage
 * is the rate the margin is actually taken at — the instrument's own when it
 * is stricter than the account's — from the same formula the server uses.
 */
export function InstrumentHeader({
  symbol,
  account,
}: {
  symbol: SymbolRow | undefined;
  account: AccountSummary | undefined;
}) {
  const t = useT();
  const quote = useRealtime((state) =>
    symbol === undefined ? undefined : state.quotes[symbol.code],
  );
  const stats = useMarketStats();
  const today =
    symbol === undefined ? undefined : stats.data?.find((row) => row.symbol === symbol.code);
  const { direction, tick } = useTickDirection(quote?.bid, 700);
  const now = useMinuteClock();

  if (symbol === undefined) {
    return <div className="h-14 shrink-0 border-b border-terminal-border bg-terminal-surface" />;
  }

  const precision = symbol.pricePrecision;
  const change = signedChange(today?.changePercent ?? null, 2);
  const changeTone =
    change.direction === 'up'
      ? 'text-terminal-long'
      : change.direction === 'down'
        ? 'text-terminal-short'
        : 'text-terminal-muted';
  const priceTone =
    direction === 'up'
      ? 'text-terminal-long'
      : direction === 'down'
        ? 'text-terminal-short'
        : changeTone === 'text-terminal-muted'
          ? 'text-terminal-text'
          : changeTone;

  const market = symbol.market;
  const open = market === undefined ? symbol.sessionOpen : market.state === 'OPEN';
  const until =
    market === undefined
      ? null
      : open
        ? market.closesAt === null
          ? null
          : countdown(market.closesAt, now)
        : market.opensAt === null
          ? null
          : countdown(market.opensAt, now);
  const notice = market === undefined ? null : marketNotice(market, symbol.code, now);

  return (
    <div
      className="flex h-14 shrink-0 items-center gap-4 overflow-x-auto border-b border-terminal-border bg-terminal-surface px-4 [scrollbar-width:none]"
      data-testid="instrument-header"
    >
      <div className="flex shrink-0 items-center gap-2.5">
        <InstrumentIcon code={symbol.code} size={30} />
        <div className="leading-tight">
          <p className="text-sm font-bold tracking-tight text-terminal-text">{symbol.code}</p>
          <p className="hidden max-w-40 truncate text-label text-terminal-muted xl:block">
            {markFor(symbol.code).label}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-col leading-tight">
        <span
          key={tick}
          className={cn(
            'numeric -mx-1 rounded px-1 text-xl font-semibold leading-6 tracking-tight transition-colors duration-300',
            priceTone,
            direction === 'up' ? 'tp-tick-up' : direction === 'down' ? 'tp-tick-down' : null,
          )}
          title={t('ih.bidTitle')}
        >
          {quote === undefined ? '—' : formatPrice(quote.bid, precision)}
        </span>
        <span
          className={cn('numeric text-label font-semibold', changeTone)}
          title={
            today === undefined || today.reference === null
              ? t('wl.noReference')
              : t(
                  today.referenceKind === 'PREVIOUS_CLOSE'
                    ? 'wl.changeFromClose'
                    : 'wl.changeFromOpen',
                  { change: today.change ?? '—', reference: today.reference },
                )
          }
        >
          {today?.change === null || today?.change === undefined
            ? change.text
            : `${today.change.startsWith('-') ? '' : '+'}${formatPrice(today.change, precision)}  ${change.text}`}
        </span>
      </div>

      <span aria-hidden className="h-8 w-px shrink-0 bg-terminal-border" />

      <dl className="flex shrink-0 items-center gap-4 text-caption">
        <Fact label={t('ih.high')}>
          {today?.high == null ? '—' : formatPrice(today.high, precision)}
        </Fact>
        <Fact label={t('ih.low')}>
          {today?.low == null ? '—' : formatPrice(today.low, precision)}
        </Fact>
        <Fact label={t('ih.spread')} title={t('ticket.spreadTitle')} className="hidden xl:block">
          {quote === undefined ? '—' : formatPrice(quote.spread, precision)}
        </Fact>
        <Fact
          label={t('ih.swap')}
          title={t('ih.swapTitle', { currency: symbol.quoteCurrency })}
          className="hidden 2xl:block"
        >
          <span className={signTone(symbol.swapLongPerLot)}>{symbol.swapLongPerLot}</span>
          <span className="text-terminal-muted"> / </span>
          <span className={signTone(symbol.swapShortPerLot)}>{symbol.swapShortPerLot}</span>
        </Fact>
        <Fact label={t('ih.contract')} className="hidden 2xl:block">
          {symbol.contractSize}
        </Fact>
        <Fact label={t('ih.leverage')} title={t('ih.leverageTitle')} className="hidden xl:block">
          {effectiveLeverage(symbol, account?.leverage)}
        </Fact>
        <Fact label={open ? t('ih.closesIn') : t('ih.opensIn')} title={notice?.detail ?? undefined}>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="relative flex h-1.5 w-1.5">
              {open ? (
                <span className="tp-ping absolute inline-flex h-full w-full rounded-full bg-terminal-long" />
              ) : null}
              <span
                className={cn(
                  'relative inline-flex h-1.5 w-1.5 rounded-full',
                  open ? 'bg-terminal-long' : 'bg-terminal-warning',
                )}
              />
            </span>
            {until ?? notice?.label ?? (open ? t('ih.open') : t('wl.closed'))}
          </span>
        </Fact>
      </dl>
    </div>
  );
}

function Fact({
  label,
  title,
  className,
  children,
}: {
  label: string;
  title?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('shrink-0 leading-tight', className)} title={title}>
      <dt className="text-label text-terminal-muted">{label}</dt>
      <dd className="numeric mt-0.5 font-medium text-terminal-text">{children}</dd>
    </div>
  );
}

function signTone(value: string): string {
  return value.trim().startsWith('-') ? 'text-terminal-short' : 'text-terminal-text';
}

/** The time now, refreshed each minute: a countdown in minutes needs no more. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const date = Date.now();
      setNow(date);
      timer = setTimeout(tick, 60_000 - (date % 60_000));
    };
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000));
    return () => clearTimeout(timer);
  }, []);
  return now;
}
