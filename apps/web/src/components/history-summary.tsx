'use client';

import { useMemo } from 'react';
import { cn } from '@tp/ui';
import { signedMoney, toneClass, toneOf } from '@/lib/format';
import type { TradeRow } from '@/lib/queries';
import { heldText, summarise } from '@/lib/trade-results';
import { useT } from '@/lib/use-locale';
import { Panel } from './primitives';

const W = 600;
const H = 72;

/**
 * The trades listed below, added up: what they came to, and the line they
 * drew getting there. It follows the list — filter to one instrument and this
 * is that instrument's.
 */
export function HistorySummary({
  trades,
  currency,
}: {
  trades: readonly TradeRow[];
  currency: string;
}) {
  const t = useT();
  const all = useMemo(() => summarise(trades), [trades]);
  if (all.trades === 0) return null;
  return (
    <Panel>
      <div
        className="grid items-center gap-x-8 gap-y-4 p-4 lg:grid-cols-[auto_minmax(8rem,1fr)_auto]"
        data-testid="history-summary"
      >
        <div>
          <p className="text-caption text-terminal-muted">
            {t('history.summary.net', {
              trades: t(all.trades === 1 ? 'journal.trade' : 'journal.trades', {
                count: all.trades,
              }),
            })}
          </p>
          <p
            className={cn(
              'numeric text-3xl font-semibold leading-tight',
              toneClass[toneOf(all.net)],
            )}
          >
            {signedMoney(all.net, currency)}
          </p>
        </div>
        <Running points={all.running} label={t('history.summary.line')} />
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          <Fact label={t('dash.perf.winRate')}>
            {`${Math.round((all.won * 100) / all.trades)}%`}
          </Fact>
          <Fact label={t('history.summary.best')} tone={toneClass[toneOf(all.best)]}>
            {signedMoney(all.best, currency)}
          </Fact>
          <Fact label={t('history.summary.worst')} tone={toneClass[toneOf(all.worst)]}>
            {signedMoney(all.worst, currency)}
          </Fact>
          <Fact label={t('history.summary.held')}>{heldText(all.heldMinutes)}</Fact>
        </dl>
      </div>
    </Panel>
  );
}

function Fact({
  label,
  tone,
  children,
}: {
  label: string;
  tone?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-caption text-terminal-muted">{label}</dt>
      <dd className={cn('numeric mt-0.5 text-sm font-semibold', tone ?? 'text-terminal-text')}>
        {children}
      </dd>
    </div>
  );
}

/** The running total, with the line it started from: above it is money made. */
function Running({ points, label }: { points: readonly number[]; label: string }) {
  if (points.length < 2) return <span />;
  const line = [0, ...points];
  const low = Math.min(...line);
  const range = Math.max(...line) - low || 1;
  const y = (value: number) => 4 + (H - 8) * (1 - (value - low) / range);
  const path = line
    .map(
      (value, i) =>
        `${i === 0 ? 'M' : 'L'}${((i * W) / (line.length - 1)).toFixed(1)} ${y(value).toFixed(1)}`,
    )
    .join(' ');
  const up = (line.at(-1) ?? 0) >= 0;
  const colour = up ? 'var(--color-terminal-long)' : 'var(--color-terminal-short)';
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      className="h-16 w-full"
    >
      <path d={`${path} L${W} ${y(0)} L0 ${y(0)} Z`} fill={colour} opacity="0.12" />
      <line
        x1="0"
        x2={W}
        y1={y(0)}
        y2={y(0)}
        stroke="var(--color-terminal-muted)"
        strokeDasharray="3 4"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={path}
        fill="none"
        stroke={colour}
        strokeWidth="2"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
