'use client';

import { useEffect, useState } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { useT } from '@/lib/use-locale';
import { AccountHeader } from '@/components/account-header';
import { FinancePanel } from '@/components/finance-panel';
import { EmptyState, Panel, segment, segmentGroup } from '@/components/primitives';
import { useAccounts, usePendingOrders, usePositions } from '@/lib/queries';

/**
 * One account, in full, at an address.
 *
 * What it is worth, what is holding positions open, how far it is from a margin
 * call, and the terms and limits it trades on. The figures are the terminal's
 * own, from the same valuation (`accountView`).
 *
 * And the balance history: the account's ledger, the same component as the
 * terminal's Finance tab. The wallet page lists the wallet's own movements;
 * this lists the account's, which include every fill, commission and swap.
 */
export default function AccountPage() {
  const accounts = useAccounts();
  const t = useT();
  const rows = accounts.data ?? [];
  const [accountId, setAccountId] = useState<string | null>(null);

  useEffect(() => {
    if (accountId === null && rows.length > 0) setAccountId(rows[0]?.id ?? null);
  }, [accountId, rows]);

  const account = rows.find((row) => row.id === accountId);
  const openPositions = usePositions(accountId, false);
  // Resting orders: `/orders` answers with every order there ever was.
  const pending = usePendingOrders(accountId);

  return (
    <AppShell title={t('nav.account')} description={t('account.description')}>
      {accounts.isLoading ? (
        <EmptyState>{t('common.loading')}</EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState>{t('common.noAccounts')}</EmptyState>
      ) : (
        <div className="space-y-4">
          {rows.length > 1 ? (
            <div className={segmentGroup}>
              {rows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => setAccountId(row.id)}
                  aria-pressed={row.id === accountId}
                  className={segment(row.id === accountId)}
                >
                  #{row.number}
                </button>
              ))}
            </div>
          ) : null}

          <AccountHeader
            accountId={accountId}
            account={account}
            openPositions={openPositions.data?.length}
            openOrders={pending.data?.length}
          />

          {account === undefined ? null : (
            <Panel title={t('account.balanceHistory')} className="max-h-[32rem]">
              <FinancePanel accountId={account.id} />
            </Panel>
          )}
        </div>
      )}
    </AppShell>
  );
}
