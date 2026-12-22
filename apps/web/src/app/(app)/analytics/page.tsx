'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { AccountSelect } from '@/components/account-select';
import { PerformanceView } from '@/components/performance-view';
import { ResultsBySymbol } from '@/components/results-by-symbol';
import { ResultsCalendar } from '@/components/results-calendar';
import { useAccounts, usePerformance, useTrades } from '@/lib/queries';
import { useT } from '@/lib/use-locale';

/**
 * How the trading has gone: results, averages and the split by side, day and
 * month, from the account's closed trades — the server's figures, not the
 * browser's. See `@tp/trading-core`'s `performance.ts` for what each word
 * means here.
 *
 * Under them the journal: the month as a calendar, and the instruments. Those
 * two are sums of the trades themselves, which the trader can open and check.
 */
export default function AnalyticsPage() {
  const accounts = useAccounts();
  const t = useT();
  const rows = accounts.data ?? [];
  const [accountId, setAccountId] = useState<string | null>(null);
  const trades = useTrades(accountId);
  // The server's own zone: a day here is the day its reset draws.
  const zone = usePerformance(accountId, '3M').data?.timeZone;

  useEffect(() => {
    if (accountId === null && rows.length > 0) setAccountId(rows[0]?.id ?? null);
  }, [accountId, rows]);

  const currency = rows.find((row) => row.id === accountId)?.currency ?? 'USD';

  return (
    <AppShell title={t('nav.analytics')} description={t('perf.description')}>
      <div className="space-y-4">
        <PerformanceView
          accountId={accountId}
          picker={<AccountSelect accounts={rows} value={accountId} onChange={setAccountId} />}
        />
        {(trades.data ?? []).length === 0 || zone === undefined ? null : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <ResultsCalendar accountId={accountId} currency={currency} timeZone={zone} />
            <ResultsBySymbol accountId={accountId} currency={currency} />
          </div>
        )}
      </div>
    </AppShell>
  );
}
