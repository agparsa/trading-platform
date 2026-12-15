'use client';

import { cn } from '@tp/ui';
import { accountView } from '@/lib/account-view';
import { money, percent, signedMoney, toneClass, toneOf } from '@/lib/format';
import { useAccountSettings, useAccountState, type AccountSummary } from '@/lib/queries';
import { useRealtime } from '@/lib/realtime-store';
import { useT } from '@/lib/use-locale';
import { PnlValue } from './pnl-value';

/**
 * The terminal's account strip, along the foot of the screen as a trading
 * platform's status bar: the figures a trader glances at between orders, in a
 * single line that never moves.
 *
 * The same figures as the account header, from the same valuation — the REST
 * snapshot under the socket's frames, field by field (`accountView`). Nothing
 * is computed here but the meter's geometry, which is drawing, not money.
 */
export function AccountStrip({
  accountId,
  account,
  openPositions,
  openOrders,
}: {
  accountId: string | null;
  account: AccountSummary | undefined;
  openPositions: number | undefined;
  openOrders: number | undefined;
}) {
  const t = useT();
  const snapshot = useAccountState(accountId);
  const live = useRealtime((state) => state.account);
  const settings = useAccountSettings(accountId);
  const state = accountView(accountId, snapshot.data, live);
  const currency = state?.currency ?? account?.currency ?? 'USD';

  return (
    <footer
      aria-label={t('strip.label')}
      data-testid="account-strip"
      className="flex shrink-0 items-stretch overflow-x-auto border-t border-terminal-border bg-terminal-surface text-caption"
    >
      <Figure label={t('account.balance')} value={money(state?.balance, currency)} />
      <Figure label={t('account.equity')} value={money(state?.equity, currency)} strong />
      <Figure
        label={t('account.floating')}
        value={<PnlValue value={state?.floatingPnl} currency={currency} className="px-0.5" />}
      />
      <Figure
        label={t('account.realizedToday')}
        value={
          state?.realizedPnlToday === undefined
            ? '—'
            : signedMoney(state.realizedPnlToday, currency)
        }
        tone={toneClass[toneOf(state?.realizedPnlToday ?? null)]}
      />
      <Figure label={t('account.usedMargin')} value={money(state?.usedMargin, currency)} />
      <Figure label={t('account.freeMargin')} value={money(state?.freeMargin, currency)} />
      <MarginMeter
        level={state?.marginLevel}
        marginCall={settings.data?.marginCallLevelPercent ?? null}
        stopOut={settings.data?.stopOutLevelPercent ?? null}
      />
      <span className="flex-1" />
      <Figure
        label={t('account.positions')}
        value={openPositions === undefined ? '—' : String(openPositions)}
      />
      <Figure
        label={t('account.orders')}
        value={openOrders === undefined ? '—' : String(openOrders)}
      />
    </footer>
  );
}

function Figure({
  label,
  value,
  tone,
  strong = false,
}: {
  label: string;
  value: React.ReactNode;
  tone?: string;
  strong?: boolean;
}) {
  return (
    <div className="flex shrink-0 items-baseline gap-2 border-e border-terminal-border px-3 py-2">
      <span className="whitespace-nowrap text-terminal-muted">{label}</span>
      <span
        className={cn(
          'numeric whitespace-nowrap',
          strong ? 'font-semibold' : null,
          tone ?? 'text-terminal-text',
        )}
      >
        {value}
      </span>
    </div>
  );
}

/**
 * Margin level as a gauge rather than a number alone: the account's own
 * margin-call and stop-out levels are marked on it, so how close the account
 * is to either reads at a glance. The scale runs from 0 to three times the
 * margin-call level; anything beyond fills it. `null` is no margin in use —
 * an empty gauge, not a warning.
 */
export function MarginMeter({
  level,
  marginCall,
  stopOut,
}: {
  level: string | null | undefined;
  marginCall: string | null;
  stopOut: string | null;
}) {
  const t = useT();
  const call = marginCall === null ? null : Number(marginCall);
  const out = stopOut === null ? null : Number(stopOut);
  const scale = call !== null && Number.isFinite(call) && call > 0 ? call * 3 : 300;
  const value = level === null || level === undefined ? null : Number(level);
  const known = value !== null && Number.isFinite(value);
  const fill = known ? Math.min(Math.max(value / scale, 0), 1) : 0;
  const at = (mark: number | null) =>
    mark === null || !Number.isFinite(mark) ? null : `${Math.min((mark / scale) * 100, 100)}%`;
  const tone = !known
    ? 'bg-terminal-raised'
    : out !== null && value <= out
      ? 'bg-terminal-short'
      : call !== null && value <= call
        ? 'bg-terminal-warning'
        : 'bg-terminal-long';
  const text = !known
    ? 'text-terminal-muted'
    : out !== null && value <= out
      ? 'text-terminal-short font-semibold'
      : call !== null && value <= call
        ? 'text-terminal-warning'
        : 'text-terminal-text';
  const shown = level === undefined ? '—' : level === null ? t('strip.noMargin') : percent(level);

  return (
    <div
      className="flex shrink-0 items-center gap-2 border-e border-terminal-border px-3 py-2"
      title={
        call === null || out === null
          ? undefined
          : t('account.marginLevelTitle', { call: marginCall ?? '', stopOut: stopOut ?? '' })
      }
    >
      <span className="whitespace-nowrap text-terminal-muted">{t('account.marginLevel')}</span>
      <span
        role="meter"
        aria-label={t('account.marginLevel')}
        aria-valuemin={0}
        aria-valuemax={scale}
        aria-valuenow={known ? Math.min(value, scale) : 0}
        aria-valuetext={
          call === null || out === null
            ? shown
            : t('strip.marginMeter', {
                level: shown,
                call: marginCall ?? '',
                stopOut: stopOut ?? '',
              })
        }
        className="relative h-1.5 w-32 overflow-visible rounded-full bg-terminal-raised"
      >
        <span
          className={cn(
            'absolute inset-y-0 start-0 rounded-full transition-all duration-500',
            tone,
          )}
          style={{ width: `${fill * 100}%` }}
        />
        {[
          { mark: at(out), colour: 'bg-terminal-short' },
          { mark: at(call), colour: 'bg-terminal-warning' },
        ].map((tick, index) =>
          tick.mark === null ? null : (
            <span
              key={index}
              aria-hidden
              className={cn('absolute -bottom-1 -top-1 w-px', tick.colour)}
              style={{ insetInlineStart: tick.mark }}
            />
          ),
        )}
      </span>
      <span className={cn('numeric whitespace-nowrap', text)}>{shown}</span>
    </div>
  );
}
