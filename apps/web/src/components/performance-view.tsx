'use client';

import { useState, type ReactNode } from 'react';
import { cn } from '@tp/ui';
import { signedMoney, toneClass, toneOf } from '@/lib/format';
import { usePerformance, type PerformanceRow } from '@/lib/queries';
import type { MessageKey } from '@/lib/messages';
import { useT } from '@/lib/use-locale';
import { EmptyState, Panel, segment, segmentGroup } from './primitives';

const PERIODS: ReadonlyArray<{ id: PerformanceRow['period']; label: MessageKey }> = [
  { id: '3M', label: 'perf.period.3M' },
  { id: '1Y', label: 'perf.period.1Y' },
  { id: 'ALL', label: 'perf.period.ALL' },
];

/** `12.50` → `+12.50%`; null stays a dash with its reason beside it. */
function percent(value: string | null): string {
  if (value === null) return '—';
  return `${value.startsWith('-') ? '' : '+'}${value}%`;
}

function share(part: number, whole: number): string {
  return whole === 0 ? '0%' : `${Math.round((part / whole) * 100)}%`;
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: string | null }) {
  return (
    <div>
      <div className="text-caption text-terminal-muted">{label}</div>
      <div
        className={cn(
          'numeric mt-0.5 text-lg font-semibold text-terminal-text',
          tone ? toneClass[toneOf(tone)] : null,
        )}
      >
        {value}
      </div>
    </div>
  );
}

function Split({
  label,
  profitable,
  losing,
  total,
}: {
  label: MessageKey;
  profitable: number;
  losing: number;
  total: number;
}) {
  const t = useT();
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between gap-3 text-caption text-terminal-muted">
        <span>{t(label, { total, profitable, losing })}</span>
        <span className="numeric font-semibold text-terminal-text">
          {t('perf.won', { share: share(profitable, total) })}
        </span>
      </div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-terminal-raised" aria-hidden>
        <div className="bg-terminal-long" style={{ width: share(profitable, total) }} />
        <div className="bg-terminal-short" style={{ width: share(losing, total) }} />
      </div>
    </div>
  );
}

/**
 * The account's performance over a chosen period. Every figure is the
 * server's (`GET /accounts/:id/performance`); this only lays them out. A
 * figure that cannot honestly be given — a profit factor with no losing
 * trade, a return with no balance to measure it against — is a dash with
 * the reason, never a zero.
 */
export function PerformanceView({
  accountId,
  picker,
}: {
  accountId: string | null;
  /** The account to show, chosen beside the period. */
  picker?: ReactNode;
}) {
  const [period, setPeriod] = useState<PerformanceRow['period']>('3M');
  const result = usePerformance(accountId, period);
  const data = result.data;
  const t = useT();

  return (
    <div className="space-y-4" data-testid="performance">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="radiogroup" aria-label={t('perf.period')} className={segmentGroup}>
          {PERIODS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={period === option.id}
              onClick={() => setPeriod(option.id)}
              className={segment(period === option.id)}
            >
              {t(option.label)}
            </button>
          ))}
        </div>
        {picker}
      </div>

      {accountId === null ? (
        <EmptyState>{t('empty.noAccount')}</EmptyState>
      ) : result.isError ? (
        <EmptyState>{t('perf.error')}</EmptyState>
      ) : data === undefined ? (
        <EmptyState>{t('perf.loading')}</EmptyState>
      ) : data.trades.total === 0 ? (
        <Panel>
          <EmptyState art="positions">{t('perf.empty')}</EmptyState>
        </Panel>
      ) : (
        <>
          <Panel>
            <div className="grid gap-x-8 gap-y-6 p-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <div>
                <p className="text-caption text-terminal-muted">{t('perf.netResult')}</p>
                <p
                  className={cn(
                    'numeric text-4xl font-semibold leading-tight',
                    toneClass[toneOf(data.netPnl)],
                  )}
                >
                  {signedMoney(data.netPnl, data.currency)}
                </p>
                <Balance profit={data.grossProfit} loss={data.grossLoss} currency={data.currency} />
              </div>
              <div className="grid grid-cols-2 content-center gap-x-6 gap-y-5 sm:grid-cols-3">
                <Figure label={t('perf.trades')} value={String(data.trades.total)} />
                <Figure
                  label={t('dash.perf.winRate')}
                  value={share(
                    data.trades.buys.profitable + data.trades.sells.profitable,
                    data.trades.total,
                  )}
                />
                <Figure
                  label={t('perf.averageWin')}
                  value={
                    data.averageWin === null ? '—' : signedMoney(data.averageWin, data.currency)
                  }
                  tone={data.averageWin}
                />
                <Figure
                  label={t('perf.averageLoss')}
                  value={
                    data.averageLoss === null ? '—' : signedMoney(data.averageLoss, data.currency)
                  }
                  tone={data.averageLoss}
                />
                <Figure label={t('perf.profitFactor')} value={data.profitFactor ?? '—'} />
                <Figure
                  label={t('perf.return')}
                  value={percent(data.returnPercent)}
                  tone={data.returnPercent}
                />
              </div>
            </div>
            {data.returnPercent === null || data.profitFactor === null ? (
              <p className="border-t border-terminal-border px-5 py-2.5 text-caption text-terminal-muted">
                {data.returnPercent === null ? `${t('perf.noReturn')} ` : ''}
                {data.profitFactor === null ? t('perf.noProfitFactor') : ''}
              </p>
            ) : null}
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel page title={t('perf.howOften')}>
              <div className="space-y-4 p-4">
                <Split label="perf.split.buys" {...data.trades.buys} />
                <Split label="perf.split.sells" {...data.trades.sells} />
                <Split label="perf.split.days" {...data.days} />
                <p className="text-caption text-terminal-muted">
                  {t('perf.byDay', { zone: data.timeZone })}
                </p>
              </div>
            </Panel>
            <Panel page title={t('perf.byMonth')}>
              <Months months={data.months} currency={data.currency} />
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

/** What was won against what was lost, to one scale: the net is what is left. */
function Balance({ profit, loss, currency }: { profit: string; loss: string; currency: string }) {
  const t = useT();
  const won = Math.abs(Number(profit));
  const lost = Math.abs(Number(loss));
  const most = Math.max(won, lost, 1);
  return (
    <dl className="mt-4 space-y-2 text-caption">
      {[
        { label: t('perf.grossProfit'), value: profit, size: won, colour: 'bg-terminal-long' },
        { label: t('perf.grossLoss'), value: loss, size: lost, colour: 'bg-terminal-short' },
      ].map((row) => (
        <div key={row.label}>
          <div className="flex justify-between gap-3">
            <dt className="text-terminal-muted">{row.label}</dt>
            <dd className={cn('numeric font-semibold', toneClass[toneOf(row.value)])}>
              {signedMoney(row.value, currency)}
            </dd>
          </div>
          <span
            aria-hidden
            className={cn('mt-1 block h-2 rounded-full', row.colour)}
            style={{ width: `${Math.max((row.size / most) * 100, row.size === 0 ? 0 : 1)}%` }}
          />
        </div>
      ))}
    </dl>
  );
}

/**
 * The months, each with a bar from the middle: right for a month that made
 * money, left for one that lost it.
 */
function Months({ months, currency }: { months: PerformanceRow['months']; currency: string }) {
  const t = useT();
  const most = Math.max(1, ...months.map((month) => Math.abs(Number(month.netPnl))));
  return (
    <table className="w-full border-collapse text-caption" data-testid="performance-months">
      <thead>
        <tr className="text-terminal-muted">
          <th className="py-2 pe-2 ps-4 font-medium">{t('perf.month')}</th>
          <th className="px-2 py-2 text-end font-medium">{t('perf.trades')}</th>
          <th className="w-2/5 px-2 py-2" aria-hidden />
          <th className="py-2 pe-4 ps-2 text-end font-medium">{t('perf.netResult')}</th>
        </tr>
      </thead>
      <tbody>
        {months.map((row) => {
          const size = `${(Math.abs(Number(row.netPnl)) / most) * 50}%`;
          const loss = row.netPnl.startsWith('-');
          return (
            <tr key={row.month} className="border-t border-terminal-border/60">
              <td className="py-2 pe-2 ps-4 text-terminal-text">
                <span className="numeric">{row.month}</span>
              </td>
              <td className="numeric px-2 py-2 text-end text-terminal-muted">{row.trades}</td>
              <td className="px-2 py-2" aria-hidden>
                <span dir="ltr" className="relative block h-2.5">
                  <span className="absolute inset-y-0 left-1/2 w-px bg-terminal-border" />
                  <span
                    className={cn(
                      'absolute inset-y-0',
                      loss ? 'rounded-s-full bg-terminal-short' : 'rounded-e-full bg-terminal-long',
                    )}
                    style={loss ? { right: '50%', width: size } : { left: '50%', width: size }}
                  />
                </span>
              </td>
              <td
                className={cn(
                  'py-2 pe-4 ps-2 text-end font-semibold',
                  toneClass[toneOf(row.netPnl)],
                )}
                title={row.netPnl}
              >
                <span className="numeric">{signedMoney(row.netPnl, currency)}</span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
