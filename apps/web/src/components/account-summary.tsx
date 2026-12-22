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
 * The account at the foot of the order column, under the ticket that spends
 * from it: equity and open P&L in large type, then the balance, the margin in
 * use, what is still free, and the margin level against the account's own
 * call and stop-out marks. A short screen keeps the first line and leaves the
 * height to the ticket.
 *
 * The same figures as the account page, from the same valuation: the REST
 * snapshot under the socket's frames, field by field (`accountView`).
 * Nothing is computed here but the meter's geometry, which is drawing.
 */
export function AccountSummaryCard({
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
  const tall = '[@media(max-height:819px)]:hidden';

  return (
    <section
      aria-label={t('strip.label')}
      data-testid="account-summary"
      className="shrink-0 border-t border-terminal-border px-3 py-2.5"
    >
      <dl className="flex items-start justify-between gap-3">
        <div className="leading-tight">
          <dt className="text-label text-terminal-muted">{t('account.equity')}</dt>
          <dd className="numeric mt-0.5 text-base font-semibold text-terminal-text">
            {money(state?.equity, currency)}
          </dd>
        </div>
        <div className="text-end leading-tight">
          <dt className="text-label text-terminal-muted">{t('summary.pnl')}</dt>
          <dd className="mt-0.5 text-base font-semibold">
            <PnlValue value={state?.floatingPnl} currency={currency} />
          </dd>
        </div>
      </dl>
      <dl className={cn('mt-2 space-y-1 text-caption', tall)}>
        <Line label={t('account.balance')}>{money(state?.balance, currency)}</Line>
        <Line label={t('summary.margin')}>{money(state?.usedMargin, currency)}</Line>
        <Line label={t('summary.available')}>{money(state?.freeMargin, currency)}</Line>
      </dl>
      <div className={cn('mt-2', tall)}>
        <MarginMeter
          wide
          level={state?.marginLevel}
          marginCall={settings.data?.marginCallLevelPercent ?? null}
          stopOut={settings.data?.stopOutLevelPercent ?? null}
        />
      </div>
    </section>
  );
}

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-terminal-muted">{label}</dt>
      <dd className="numeric font-medium text-terminal-text">{children}</dd>
    </div>
  );
}
