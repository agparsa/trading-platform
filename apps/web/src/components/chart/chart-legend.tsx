'use client';

import { useLayoutEffect, useRef } from 'react';
import { cn } from '@tp/ui';
import { InstrumentIcon } from '../instrument-icon';

export interface LegendBar {
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
  readonly volume: string | null;
  /** Close against open: the bar's own move, sign included, and the same in percent. */
  readonly change: string;
  readonly changePercent: string;
  readonly up: boolean;
}

export interface LegendStudy {
  readonly id: string;
  readonly label: string;
  readonly colour: string;
  readonly values: readonly string[];
}

/**
 * The chart's legend, top left, as TradingView prints it: the instrument and
 * timeframe, then the open, high, low and close of the bar under the
 * crosshair — or of the newest bar when the pointer is elsewhere — and the
 * studies' values beneath, each beside a swatch of its line's colour.
 *
 * Words and figures in the theme's text colours, so they read on the chart
 * in either theme; the study colours appear only as swatches. Pointer events
 * pass through to the chart.
 */
export function ChartLegend({
  code,
  description,
  timeframe,
  bar,
  studies,
  badges,
}: {
  code: string;
  description: string;
  timeframe: string;
  bar: LegendBar | null;
  studies: readonly LegendStudy[];
  badges?: React.ReactNode;
}) {
  const tone =
    bar === null ? 'text-terminal-text' : bar.up ? 'text-terminal-long' : 'text-terminal-short';
  /**
   * Its height, published to the chart panel as `--tp-legend-h`, so what
   * floats under it — the quick-trade box — starts below it however many
   * studies it lists.
   */
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = root.current;
    const panel = element?.closest<HTMLElement>('[data-testid="chart-panel"]');
    if (element === null || panel === null || panel === undefined) return;
    const publish = () => panel.style.setProperty('--tp-legend-h', `${element.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={root}
      className="pointer-events-none absolute start-2 top-1.5 z-[4] flex max-w-[calc(100%-6rem)] flex-col gap-0.5 text-caption"
      data-testid="chart-legend"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="flex items-center gap-1.5">
          <InstrumentIcon code={code} size={16} />
          <span className="font-semibold text-terminal-text">{code}</span>
          <span className="text-terminal-muted">·</span>
          <span className="numeric text-terminal-muted">{timeframe}</span>
          <span className="hidden text-terminal-muted 2xl:inline">· {description}</span>
        </span>
        {bar === null ? null : (
          <span className="numeric flex flex-wrap items-center gap-x-2">
            <Value label="O" value={bar.open} tone={tone} />
            <Value label="H" value={bar.high} tone={tone} />
            <Value label="L" value={bar.low} tone={tone} />
            <Value label="C" value={bar.close} tone={tone} />
            <span className={tone}>
              {bar.change} ({bar.changePercent})
            </span>
          </span>
        )}
        {badges === undefined ? null : (
          <span className="pointer-events-auto flex items-center gap-1">{badges}</span>
        )}
      </div>
      {studies.map((study) => (
        <div key={study.id} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="h-0.5 w-3 rounded-full"
            style={{ background: study.colour }}
          />
          <span className="text-terminal-muted">{study.label}</span>
          {study.values.map((value, index) => (
            <span key={index} className={cn('numeric', 'text-terminal-text')}>
              {value}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function Value({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <span>
      <span className="text-terminal-muted">{label}</span> <span className={tone}>{value}</span>
    </span>
  );
}
