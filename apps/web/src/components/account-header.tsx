'use client';

import type { ReactNode } from 'react';
import { cn } from '@tp/ui';
import { accountView } from '@/lib/account-view';
import { money, percent, signedMoney, toneClass, toneOf, utcTime } from '@/lib/format';
import { ACCOUNT_STATUS_WORDS } from '@/lib/server-words';
import { wordsFor } from '@/lib/messages';
import { useAccountSettings, useAccountState, type AccountSummary } from '@/lib/queries';
import { useRealtime } from '@/lib/realtime-store';
import { useT } from '@/lib/use-locale';
import { AccountTypeBadge } from './account-type-badge';
import { MarginMeter } from './margin-meter';
import { PnlValue } from './pnl-value';
import { Panel } from './primitives';

/** No socket on the account page: the state is read again on this schedule. */
const REFRESH_MS = 5_000;

/**
 * The account, as its page opens on it: what it is worth now, how much of that
 * is holding positions open, and how far it is from a margin call.
 *
 * Every figure here is produced by the server's valuation, either in the REST
 * snapshot or in an `account.updated` frame — the two come from the same code
 * path (`accountView`). Nothing is derived in the browser: equity that the
 * trader can see but the server never computed is a number nobody can
 * reconcile after a dispute. The bar's two lengths are drawing, not figures.
 */
export function AccountHeader({
  accountId,
  account,
  openPositions,
  openOrders,
}: {
  accountId: string | null;
  account: AccountSummary | undefined;
  /** Undefined until the list has loaded — an em dash, never a zero. */
  openPositions: number | undefined;
  openOrders: number | undefined;
}) {
  const t = useT();
  const snapshot = useAccountState(accountId, REFRESH_MS);
  const live = useRealtime((state) => state.account);
  const settings = useAccountSettings(accountId);
  const state = accountView(accountId, snapshot.data, live);
  const currency = state?.currency ?? account?.currency ?? 'USD';
  const limits = settings.data;
  const used = state?.marginUtilisation == null ? 0 : Number(state.marginUtilisation);
  const inUse = Number.isFinite(used) ? Math.min(Math.max(used, 0), 100) : 0;
  const limit = (value: string | null | undefined, as: (value: string) => string) =>
    value === undefined ? '—' : value === null ? t('account.noLimit') : as(value);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]">
      <Panel>
        <div className="flex h-full flex-col justify-between p-5" data-testid="account-overview">
          <div className="flex flex-wrap items-center gap-2 text-caption text-terminal-muted">
            <span className="numeric text-sm font-semibold text-terminal-text">
              {account === undefined ? '—' : `#${account.number}`}
            </span>
            <AccountTypeBadge type={account?.type} />
            {account === undefined ? null : (
              <span>{wordsFor(ACCOUNT_STATUS_WORDS, account.status, t)}</span>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
            <div>
              <p className="text-caption text-terminal-muted">{t('account.equity')}</p>
              <p className="numeric text-4xl font-semibold leading-tight text-terminal-text">
                {money(state?.equity, currency)}
              </p>
            </div>
            <dl className="flex flex-wrap gap-x-8 gap-y-3 pb-1">
              <Fact label={t('account.balance')}>{money(state?.balance, currency)}</Fact>
              <Fact label={t('account.floating')}>
                <PnlValue value={state?.floatingPnl} currency={currency} />
              </Fact>
              <Fact
                label={t('account.realizedToday')}
                tone={toneClass[toneOf(state?.realizedPnlToday ?? null)]}
                title={
                  state?.realizedSince === undefined
                    ? undefined
                    : t('account.realizedTitle', {
                        since: new Date(state.realizedSince)
                          .toISOString()
                          .replace('T', ' ')
                          .slice(0, 16),
                      })
                }
              >
                {/* An em dash is "not loaded yet", never "zero". */}
                {state?.realizedPnlToday === undefined
                  ? '—'
                  : signedMoney(state.realizedPnlToday, currency)}
              </Fact>
            </dl>
          </div>

          {/* The equity, split into what holds positions open and what is free. */}
          <div className="mt-6">
            <div
              aria-hidden
              className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-terminal-raised"
            >
              <span
                className="block h-full bg-terminal-accent transition-all duration-500"
                style={{ width: `${inUse === 0 ? 0 : Math.max(inUse, 1)}%` }}
              />
              <span className="block h-full flex-1 bg-terminal-accent/20" />
            </div>
            <dl className="mt-2 flex flex-wrap justify-between gap-3">
              <Fact label={t('account.usedMargin')} mark="bg-terminal-accent">
                {money(state?.usedMargin, currency)}
                <span className="ms-1.5 text-caption font-normal text-terminal-muted">
                  {state?.marginUtilisation == null ? '' : percent(state.marginUtilisation)}
                </span>
              </Fact>
              <Fact label={t('account.freeMargin')} mark="bg-terminal-accent/20" end>
                {money(state?.freeMargin, currency)}
              </Fact>
            </dl>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-t border-terminal-border pt-4">
            <div className="-ms-3">
              <MarginMeter
                bare
                level={state?.marginLevel}
                marginCall={limits?.marginCallLevelPercent ?? null}
                stopOut={limits?.stopOutLevelPercent ?? null}
              />
            </div>
            <dl className="flex flex-wrap gap-x-8 gap-y-3">
              <Fact label={t('account.exposure')} title={t('account.exposureTitle')}>
                {money(state?.grossExposure, currency)}
              </Fact>
              {/* Counts, from the same lists the terminal's tables render. */}
              <Fact label={t('account.positions')} title={t('account.positionsTitle')}>
                {openPositions === undefined ? '—' : String(openPositions)}
              </Fact>
              <Fact label={t('account.orders')} title={t('account.ordersTitle')}>
                {openOrders === undefined ? '—' : String(openOrders)}
              </Fact>
            </dl>
          </div>
        </div>
      </Panel>

      <Panel page title={t('account.terms')}>
        <dl className="divide-y divide-terminal-border/60 px-4 text-sm">
          <Term label={t('account.leverage')}>
            {account === undefined ? '—' : `1:${String(account.leverage)}`}
          </Term>
          <Term label={t('account.currency')}>{account?.currency ?? '—'}</Term>
          <Term label={t('account.marginCall')}>
            {limit(limits?.marginCallLevelPercent, (value) => percent(value, 0))}
          </Term>
          <Term label={t('account.stopOut')}>
            {limit(limits?.stopOutLevelPercent, (value) => percent(value, 0))}
          </Term>
          <Term label={t('account.maxPositions')}>
            {limits === undefined
              ? '—'
              : limits.maxOpenPositions === null
                ? t('account.noLimit')
                : String(limits.maxOpenPositions)}
          </Term>
          <Term label={t('account.maxVolume')}>
            {limit(limits?.maxPositionVolume, (value) => t('account.lots', { lots: value }))}
          </Term>
          <Term label={t('account.maxNotional')}>
            {limit(limits?.maxGrossNotional, (value) => money(value, currency))}
          </Term>
          <Term label={t('account.opened')}>
            {account === undefined ? '—' : utcTime(account.createdAt).slice(0, 10)}
          </Term>
        </dl>
      </Panel>
    </div>
  );
}

function Fact({
  label,
  tone,
  title,
  mark,
  end = false,
  children,
}: {
  label: string;
  tone?: string | undefined;
  title?: string | undefined;
  /** The swatch that ties a figure to its part of the bar. */
  mark?: string;
  end?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn('min-w-0', end && 'text-end')} title={title}>
      <dt className="flex items-center gap-1.5 text-caption text-terminal-muted">
        {mark === undefined ? null : (
          <span aria-hidden className={cn('h-2 w-2 rounded-full', mark)} />
        )}
        {label}
      </dt>
      <dd className={cn('numeric mt-0.5 text-base font-semibold', tone ?? 'text-terminal-text')}>
        {children}
      </dd>
    </div>
  );
}

function Term({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-caption text-terminal-muted">{label}</dt>
      <dd className="numeric text-end font-medium text-terminal-text">{children}</dd>
    </div>
  );
}
