'use client';

import { useEffect, useState } from 'react';
import { cn } from '@tp/ui';
import { RANGES, type RangeId, type ScaleMode } from '@/lib/chart-workspace';
import { useT } from '@/lib/use-locale';
import { toolButton } from './chart-toolbar';

/**
 * The chart's foot, as TradingView draws it: ranges on the left (each picks
 * a timeframe that shows it in one screenful), the time in UTC on the right —
 * every time on this platform is UTC, and the clock says so — then the
 * price-scale switches: percent, logarithmic, and fit-to-bars.
 */
export function RangeBar({
  range,
  onRange,
  scale,
  onScale,
  autoScale,
  onAutoScale,
}: {
  range: RangeId | null;
  onRange: (range: RangeId) => void;
  scale: ScaleMode;
  onScale: (scale: ScaleMode) => void;
  autoScale: boolean;
  onAutoScale: () => void;
}) {
  const t = useT();
  const toggle = (on: boolean) =>
    on
      ? 'bg-terminal-accent/10 text-terminal-accent'
      : 'text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text';
  return (
    <div className="flex h-8 shrink-0 items-center gap-0.5 overflow-x-auto border-t border-terminal-border px-2 [scrollbar-width:none]">
      <div role="group" aria-label={t('chart.range')} className="flex items-center gap-0.5">
        {RANGES.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => onRange(preset.id)}
            aria-pressed={preset.id === range}
            title={
              preset.id === 'ALL'
                ? t('chart.range.ALL')
                : t('chart.rangeTitle', { range: preset.id })
            }
            className={cn(toolButton, 'h-6 px-2 text-label', toggle(preset.id === range))}
          >
            {preset.id === 'ALL' ? t('chart.range.ALL') : preset.id}
          </button>
        ))}
      </div>
      <span className="flex-1" />
      <UtcClock />
      <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-terminal-border" />
      <button
        type="button"
        onClick={() => onScale(scale === 'percent' ? 'normal' : 'percent')}
        aria-pressed={scale === 'percent'}
        title={t('chart.scale.percent')}
        aria-label={t('chart.scale.percent')}
        className={cn(toolButton, 'h-6 w-7 text-label', toggle(scale === 'percent'))}
      >
        %
      </button>
      <button
        type="button"
        onClick={() => onScale(scale === 'log' ? 'normal' : 'log')}
        aria-pressed={scale === 'log'}
        title={t('chart.scale.log')}
        aria-label={t('chart.scale.log')}
        className={cn(toolButton, 'h-6 px-1.5 text-label', toggle(scale === 'log'))}
      >
        log
      </button>
      <button
        type="button"
        onClick={onAutoScale}
        aria-pressed={autoScale}
        title={t('chart.scale.auto')}
        aria-label={t('chart.scale.auto')}
        className={cn(toolButton, 'h-6 px-1.5 text-label', toggle(autoScale))}
      >
        auto
      </button>
    </div>
  );
}

/**
 * The time in UTC, to the second. A clock, not a poll: each tick is set for
 * the start of the next second, so it never drifts off the wall clock.
 */
function UtcClock() {
  const t = useT();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const date = new Date();
      setNow(date);
      timer = setTimeout(tick, 1_000 - date.getMilliseconds());
    };
    tick();
    return () => clearTimeout(timer);
  }, []);
  return (
    <span
      className="numeric shrink-0 px-1.5 text-label text-terminal-muted"
      title={t('chart.utcTitle')}
    >
      {now === null ? '--:--:--' : now.toISOString().slice(11, 19)} {t('chart.utc')}
    </span>
  );
}
