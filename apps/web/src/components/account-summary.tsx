'use client';

import { cn } from '@tp/ui';
import { accountView } from '@/lib/account-view';
import { money } from '@/lib/format';
import { useAccountSettings, useAccountState, type AccountSummary as Account } from '@/lib/queries';
import { useRealtime } from '@/lib/realtime-store';
import { useT } from '@/lib/use-locale';
import { MarginMeter } from './margin-meter';
import { PnlValue } from './pnl-value';

/**
 * The account at a glance, on the right of the activity tabs — where
 * TradeLocker keeps it: balance, open P&L, equity, the margin in use, what is
 * still available, and the margin level against the account's own call and
 * stop-out marks. Narrower screens keep the first three.
 *
 * The same figures as the account page, from the same valuation: the REST
 * snapshot under the socket's frames, field by field (`accountView`).
 * Nothing is computed here but the meter's geometry, which is drawing.
 */
export function AccountSummaryBar({
  accountId,
  account,
}: {
  accountId: string | null;
  account: Account | undefined;
}) {
  const t = useT();
  const snapshot = useAccountState(accountId);
  const live = useRealtime((state) => state.account);
  const settings = useAccountSettings(accountId);
  const state = accountView(accountId, snapshot.data, live);
  const currency = state?.currency ?? account?.currency ?? 'USD';

  return (
    <dl
      aria-label={t('strip.label')}
      data-testid="account-summary"
      className="flex shrink-0 items-center divide-x divide-terminal-border text-caption"
    >
      <Figure label={t('account.balance')}>{money(state?.balance, currency)}</Figure>
      <Figure label={t('summary.pnl')}>
        <PnlValue value={state?.floatingPnl} currency={currency} className="px-0.5" />
      </Figure>
      <Figure label={t('account.equity')} strong>
        {money(state?.equity, currency)}
      </Figure>
      <Figure label={t('summary.margin')} className="hidden xl:block">
        {money(state?.usedMargin, currency)}
      </Figure>
      <Figure label={t('summary.available')} className="hidden xl:block">
        {money(state?.freeMargin, currency)}
      </Figure>
      <div className="hidden px-3 2xl:block">
        <MarginMeter
          compact
          level={state?.marginLevel}
          marginCall={settings.data?.marginCallLevelPercent ?? null}
          stopOut={settings.data?.stopOutLevelPercent ?? null}
        />
      </div>
    </dl>
  );
}

function Figure({
  label,
  strong = false,
  className,
  children,
}: {
  label: string;
  strong?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('px-3 leading-tight', className)}>
      <dt className="whitespace-nowrap text-micro font-medium uppercase tracking-wide text-terminal-muted">
        {label}
      </dt>
      <dd
        className={cn(
          'numeric mt-0.5 whitespace-nowrap text-caption text-terminal-text',
          strong ? 'font-bold' : 'font-semibold',
        )}
      >
        {children}
      </dd>
    </div>
  );
}
