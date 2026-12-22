'use client';

import { useEffect, useState } from 'react';
import { AccountSelect } from '@/components/account-select';
import { AppShell } from '@/components/shell/app-shell';
import { useT } from '@/lib/use-locale';
import { ContractTable } from '@/components/contract-table';
import { EmptyState, Panel, segment, segmentGroup } from '@/components/primitives';
import { useAccounts, useMarketStats, useQuoteSnapshot, useSymbols } from '@/lib/queries';

/**
 * The contract specifications: what each instrument is, and the terms this
 * firm trades it on — contract size, tick value, volume limits, margin,
 * commission, swap and trading hours.
 *
 * The margin column is measured against one account's leverage, because
 * that is what the engine charges; with more than one account the trader
 * chooses which.
 */
export default function InstrumentsPage() {
  const symbols = useSymbols();
  const t = useT();
  const accounts = useAccounts();
  const rows = accounts.data ?? [];
  const [accountId, setAccountId] = useState<string | null>(null);

  useEffect(() => {
    if (accountId === null && rows.length > 0) setAccountId(rows[0]?.id ?? null);
  }, [accountId, rows]);

  const account = rows.find((row) => row.id === accountId);
  const enabled = (symbols.data ?? []).filter((symbol) => symbol.enabled);
  const quotes = useQuoteSnapshot(5_000);
  const stats = useMarketStats();
  const [category, setCategory] = useState<string | null>(null);
  const categories = [
    ...new Set(enabled.flatMap((symbol) => (symbol.category ? [symbol.category] : []))),
  ].sort();

  return (
    <AppShell title={t('nav.instruments')} description={t('instruments.description')}>
      {symbols.isLoading ? (
        <EmptyState>{t('common.loading')}</EmptyState>
      ) : symbols.isError ? (
        <EmptyState>{t('instruments.error')}</EmptyState>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {categories.length < 2 ? (
              <span />
            ) : (
              <div role="group" aria-label={t('wl.category')} className={segmentGroup}>
                {[null, ...categories].map((name) => (
                  <button
                    key={name ?? 'all'}
                    type="button"
                    aria-pressed={category === name}
                    onClick={() => setCategory(name)}
                    className={segment(category === name)}
                  >
                    {name ?? t('wl.all')}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2 text-caption text-terminal-muted">
              {account === undefined
                ? null
                : t('instruments.marginForOne', {
                    number: account.number,
                    leverage: account.leverage,
                  })}
              <AccountSelect accounts={rows} value={accountId} onChange={setAccountId} leverage />
            </div>
          </div>
          <Panel className="overflow-auto">
            <ContractTable
              symbols={enabled.filter(
                (symbol) => category === null || symbol.category === category,
              )}
              quotes={quotes.data ?? []}
              stats={stats.data ?? []}
              leverage={account?.leverage}
              commission={account?.commission ?? null}
            />
          </Panel>
        </div>
      )}
    </AppShell>
  );
}
