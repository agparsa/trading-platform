'use client';

import { cn } from '@tp/ui';
import { signedMoney, toneClass, toneOf } from '@/lib/format';
import { useTrades } from '@/lib/queries';
import { resultsBySymbol } from '@/lib/trade-results';
import { useT } from '@/lib/use-locale';
import { SymbolMark } from './instrument-icon';
import { Panel } from './primitives';

/** Which instruments made the money and which gave it back, largest gain first. */
export function ResultsBySymbol({
  accountId,
  currency,
}: {
  accountId: string | null;
  currency: string;
}) {
  const t = useT();
  const trades = useTrades(accountId);
  const rows = resultsBySymbol(trades.data ?? []);
  const most = Math.max(1, ...rows.map((row) => Math.abs(Number(row.net))));
  return (
    <Panel page title={t('journal.bySymbol')}>
      <ul className="divide-y divide-terminal-border/60" data-testid="results-by-symbol">
        {rows.map((row) => (
          <li key={row.symbol} className="px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <SymbolMark code={row.symbol} size={20} />
              <span className={cn('numeric text-sm font-semibold', toneClass[toneOf(row.net)])}>
                {signedMoney(row.net, currency)}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <span
                aria-hidden
                className="h-1.5 flex-1 overflow-hidden rounded-full bg-terminal-raised"
              >
                <span
                  className={cn(
                    'block h-full rounded-full',
                    row.net.startsWith('-') ? 'bg-terminal-short' : 'bg-terminal-long',
                  )}
                  style={{ width: `${Math.max((Math.abs(Number(row.net)) / most) * 100, 1)}%` }}
                />
              </span>
              <span className="numeric text-caption text-terminal-muted">
                {t('journal.wonOf', { won: row.won, total: row.trades })}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
