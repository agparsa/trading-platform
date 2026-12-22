'use client';

import { cn } from '@tp/ui';
import { percent } from '@/lib/format';
import { useT } from '@/lib/use-locale';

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
  compact = false,
  bare = false,
}: {
  level: string | null | undefined;
  marginCall: string | null;
  stopOut: string | null;
  /** Label over gauge and figure, for the activity bar; inline otherwise. */
  compact?: boolean;
  /** Without the rule at its end, on a page of its own rather than in a strip. */
  bare?: boolean;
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

  const title =
    call === null || out === null
      ? undefined
      : t('account.marginLevelTitle', { call: marginCall ?? '', stopOut: stopOut ?? '' });
  const gauge = (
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
      className={cn(
        'relative overflow-visible rounded-full bg-terminal-raised',
        compact ? 'h-1 w-20' : bare ? 'h-2 w-40 xl:w-56' : 'h-1.5 w-32',
      )}
    >
      <span
        className={cn('absolute inset-y-0 start-0 rounded-full transition-all duration-500', tone)}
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
  );

  if (compact) {
    return (
      <div className="leading-tight" title={title}>
        <span className="block whitespace-nowrap text-micro font-medium text-terminal-muted">
          {t('account.marginLevel')}
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span className={cn('numeric whitespace-nowrap text-caption font-semibold', text)}>
            {shown}
          </span>
          {gauge}
        </span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-2 px-3 py-2',
        bare ? 'text-caption' : 'border-e border-terminal-border',
      )}
      title={title}
    >
      <span className="whitespace-nowrap text-terminal-muted">{t('account.marginLevel')}</span>
      {gauge}
      <span className={cn('numeric whitespace-nowrap', text)}>{shown}</span>
    </div>
  );
}
