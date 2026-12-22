'use client';

import { useEffect, useMemo, useState } from 'react';
import { cn } from '@tp/ui';
import { AccountSelect } from '@/components/account-select';
import { HistorySummary } from '@/components/history-summary';
import { InstrumentIcon } from '@/components/instrument-icon';
import { AppShell } from '@/components/shell/app-shell';
import type { MessageKey } from '@/lib/messages';
import { useT } from '@/lib/use-locale';
import { HistoryPanel, type HistoryTab } from '@/components/history-panel';
import { EmptyState, Panel, Tabs } from '@/components/primitives';
import { useAccounts, useSymbols, useTrades } from '@/lib/queries';

const TABS: readonly { id: HistoryTab; label: string; labelKey: MessageKey }[] = [
  { id: 'trades', label: 'Trades', labelKey: 'history.tab.trades' },
  { id: 'closed', label: 'Closed positions', labelKey: 'history.tab.closed' },
  { id: 'orders', label: 'Orders', labelKey: 'history.tab.orders' },
];

/**
 * Completed activity, with room to read it.
 *
 * The same component the terminal puts in its bottom strip. There it shares a
 * screen with the chart and the book and gets a few rows; here it gets the page,
 * which is what somebody reconciling a statement actually needs. One
 * implementation, because two would eventually disagree about what a trade is.
 */
export default function HistoryPage() {
  const accounts = useAccounts();
  const t = useT();
  const symbols = useSymbols();
  const rows = accounts.data ?? [];
  const [accountId, setAccountId] = useState<string | null>(null);
  const [tab, setTab] = useState<HistoryTab>('trades');

  useEffect(() => {
    if (accountId === null && rows.length > 0) setAccountId(rows[0]?.id ?? null);
  }, [accountId, rows]);

  const account = rows.find((row) => row.id === accountId);
  const trades = useTrades(accountId);
  /** One instrument's trades, or everything. */
  const [symbol, setSymbol] = useState<string | null>(null);
  const traded = useMemo(
    () => [...new Set((trades.data ?? []).map((trade) => trade.symbol))].sort(),
    [trades.data],
  );
  const listed = useMemo(
    () => (trades.data ?? []).filter((trade) => symbol === null || trade.symbol === symbol),
    [trades.data, symbol],
  );

  return (
    <AppShell title={t('nav.history')} description={t('history.description')}>
      {accounts.isLoading ? (
        <EmptyState>{t('common.loading')}</EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState>{t('common.noAccounts')}</EmptyState>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Tabs<HistoryTab> active={tab} onChange={setTab} tabs={TABS} />
            <AccountSelect accounts={rows} value={accountId} onChange={setAccountId} />
          </div>

          {tab === 'trades' && traded.length > 1 ? (
            <div
              role="group"
              aria-label={t('col.symbol')}
              className="flex flex-wrap items-center gap-1.5"
            >
              {[null, ...traded].map((code) => (
                <button
                  key={code ?? 'all'}
                  type="button"
                  aria-pressed={symbol === code}
                  onClick={() => setSymbol(code)}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-caption font-medium transition-colors',
                    symbol === code
                      ? 'border-terminal-text bg-terminal-text text-terminal-surface'
                      : 'border-terminal-border bg-terminal-surface text-terminal-muted hover:border-terminal-muted hover:text-terminal-text',
                  )}
                >
                  {code === null ? null : <InstrumentIcon code={code} size={16} />}
                  {code ?? t('wl.all')}
                </button>
              ))}
            </div>
          ) : null}

          {tab === 'trades' ? (
            <HistorySummary trades={listed} currency={account?.currency ?? 'USD'} />
          ) : null}

          <Panel className="min-h-[24rem] overflow-auto">
            <HistoryPanel
              symbol={symbol}
              tab={tab}
              accountId={accountId}
              symbols={symbols.data ?? []}
              currency={account?.currency ?? 'USD'}
            />
          </Panel>
        </div>
      )}
    </AppShell>
  );
}
