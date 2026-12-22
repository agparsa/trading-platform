'use client';

import Link from 'next/link';
import { cn } from '@tp/ui';
import { InstrumentIcon } from '@/components/instrument-icon';
import { price, signedChange } from '@/lib/format';
import { useMarketStats, useQuoteSnapshot, useSymbols } from '@/lib/queries';
import { useT } from '@/lib/use-locale';

/** No socket on these pages, so the strip asks. Slower than a tick, quick enough to glance at. */
const REFRESH_MS = 5_000;

/**
 * The markets, along the top of every page that is not the terminal.
 *
 * The server's own bid and the day's change for each instrument; pressing one
 * opens it in the terminal. A market that is shut is quieter, and one with no
 * price says so with a dash rather than being left out.
 */
export function MarketStrip() {
  const t = useT();
  const symbols = useSymbols();
  const quotes = useQuoteSnapshot(REFRESH_MS);
  const stats = useMarketStats();
  const rows = (symbols.data ?? []).filter((symbol) => symbol.enabled);
  if (rows.length === 0) return null;
  return (
    <nav
      aria-label={t('strip.markets')}
      data-testid="market-strip"
      className="tp-fade-x hidden min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] md:block"
    >
      <ul className="flex items-center gap-1 pe-6">
        {rows.map((symbol) => {
          const quote = quotes.data?.find((row) => row.symbol === symbol.code);
          const change = signedChange(
            stats.data?.find((row) => row.symbol === symbol.code)?.changePercent,
          );
          return (
            <li key={symbol.code}>
              <Link
                href={`/terminal?symbol=${symbol.code}`}
                className={cn(
                  'tp-ctl-md gap-2 px-2 transition-colors hover:bg-terminal-surface',
                  symbol.sessionOpen ? '' : 'opacity-70',
                )}
              >
                <InstrumentIcon code={symbol.code} size={18} />
                <span className="text-caption font-semibold text-terminal-text">{symbol.code}</span>
                <span className="numeric text-caption text-terminal-text">
                  {price(quote?.bid, symbol.pricePrecision)}
                </span>
                <span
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
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
