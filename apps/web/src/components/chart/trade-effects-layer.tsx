'use client';

import { useState } from 'react';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { cn } from '@tp/ui';
import { signedMoney } from '@/lib/format';
import { useTradeEffects, type TradeEffect } from '@/lib/trade-effects';
import type { MessageKey } from '@/lib/messages';
import { useT } from '@/lib/use-locale';

/**
 * The chart's moments, drawn over the instrument they happened on: a light
 * running along the entry when a position opens, sparks and the result
 * rising when a target is reached, a jolt when a stop is hit.
 *
 * Every moment is a server frame (`lib/trade-effects.ts`), so nothing here
 * celebrates a fill the server has not made. Decoration only: hidden from
 * screen readers — the toast beside it says the same in words — and not shown
 * at all to anyone who asked for less motion (`.tp-fx` in globals.css).
 */
export function TradeEffectsLayer({
  chartRef,
  seriesRef,
  symbol,
  currency,
}: {
  chartRef: React.RefObject<IChartApi | null>;
  seriesRef: React.RefObject<ISeriesApi<'Candlestick'> | null>;
  symbol: string;
  currency: string;
}) {
  const effects = useTradeEffects((state) => state.effects);
  const here = effects.filter((effect) => effect.symbol === symbol && effect.price !== null);
  if (here.length === 0) return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-[25] overflow-hidden"
      data-testid="trade-effects"
    >
      {here.map((effect) => (
        <Moment
          key={effect.id}
          effect={effect}
          chartRef={chartRef}
          seriesRef={seriesRef}
          currency={currency}
        />
      ))}
    </div>
  );
}

const LABEL: Readonly<Record<TradeEffect['kind'], MessageKey>> = {
  opened: 'fx.opened',
  target: 'fx.target',
  stop: 'fx.stop',
  trail: 'fx.trail',
  liquidated: 'fx.liquidated',
};

/** Twelve sparks round a circle, at two reaches, for a target. */
const SPARKS = Array.from({ length: 12 }, (_, index) => {
  const angle = (index / 12) * Math.PI * 2;
  const reach = index % 2 === 0 ? 64 : 42;
  return { dx: Math.round(Math.cos(angle) * reach), dy: Math.round(Math.sin(angle) * reach) };
});

function Moment({
  effect,
  chartRef,
  seriesRef,
  currency,
}: {
  effect: TradeEffect;
  chartRef: React.RefObject<IChartApi | null>;
  seriesRef: React.RefObject<ISeriesApi<'Candlestick'> | null>;
  currency: string;
}) {
  const t = useT();
  const done = useTradeEffects((state) => state.done);
  /**
   * Placed once, as it begins: the whole moment is shorter than a pan, and a
   * label that chased the scale would only jitter. A price off the visible
   * range is drawn at the nearest edge, so the moment is still seen.
   */
  const [place] = useState(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (series === null || chart === null || effect.price === null) return null;
    const height = chart.panes()[0]?.getHeight() ?? 0;
    const width = chart.timeScale().width();
    if (height <= 0 || width <= 0) return null;
    const raw = series.priceToCoordinate(Number(effect.price));
    const y = Math.min(Math.max(raw ?? height / 2, 28), height - 28);
    return { y, width };
  });
  if (place === null) return null;

  const winning =
    effect.kind === 'target' ||
    (effect.kind === 'trail' && effect.pnl !== null && !effect.pnl.startsWith('-')) ||
    (effect.kind === 'opened' && effect.side !== 'SELL');
  const colour = winning ? 'var(--color-terminal-candle-up)' : 'var(--color-terminal-candle-down)';
  const fx = { '--fx': colour } as React.CSSProperties;
  const origin = place.width - 84;
  const label =
    effect.kind === 'opened'
      ? t('fx.opened', {
          side: effect.side ?? '',
          volume: effect.volume ?? '',
          price: effect.price ?? '',
        })
      : t(LABEL[effect.kind]);

  return (
    <>
      {effect.kind === 'opened' ? (
        <>
          <div
            className="tp-fx tp-fx-sweep"
            style={{ ...fx, top: place.y, left: 0, width: place.width }}
          />
          <div className="tp-fx tp-fx-ring" style={{ ...fx, top: place.y, left: origin }} />
          <div
            className="tp-fx tp-fx-ring tp-fx-ring-late"
            style={{ ...fx, top: place.y, left: origin }}
          />
        </>
      ) : (
        <div
          className="tp-fx tp-fx-band"
          style={{ ...fx, top: place.y, left: 0, width: place.width }}
        />
      )}
      {effect.kind === 'target' || (effect.kind === 'trail' && winning) ? (
        <>
          <div className="tp-fx tp-fx-ring" style={{ ...fx, top: place.y, left: origin }} />
          {SPARKS.map((spark, index) => (
            <div
              key={index}
              className="tp-fx tp-fx-spark"
              style={
                {
                  ...fx,
                  top: place.y,
                  left: origin,
                  '--dx': `${spark.dx}px`,
                  '--dy': `${spark.dy}px`,
                  animationDelay: `${(index % 3) * 40}ms`,
                } as React.CSSProperties
              }
            />
          ))}
        </>
      ) : null}
      <div
        className={cn(
          'tp-fx tp-float flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-1.5 text-caption font-bold',
          effect.kind === 'opened' ? 'tp-fx-rise' : winning ? 'tp-fx-rise' : 'tp-fx-jolt',
          effect.kind === 'opened'
            ? 'border border-terminal-border bg-terminal-surface text-terminal-text'
            : winning
              ? 'bg-terminal-profit text-terminal-bg'
              : 'bg-terminal-short text-terminal-bg',
        )}
        style={{ top: place.y, left: place.width / 2 }}
        onAnimationEnd={() => done(effect.id)}
        data-kind={effect.kind}
      >
        <Glyph kind={effect.kind} winning={winning} />
        <span>{label}</span>
        {effect.pnl === null ? null : (
          <span className="numeric rounded-full bg-terminal-text/15 px-2 py-0.5">
            {signedMoney(effect.pnl, currency)}
          </span>
        )}
      </div>
    </>
  );
}

function Glyph({ kind, winning }: { kind: TradeEffect['kind']; winning: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className="h-3.5 w-3.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === 'opened' ? (
        <path d="M8 2.5v11M2.5 8h11" />
      ) : winning ? (
        <path d="m3 8.5 3.2 3L13 4.5" />
      ) : (
        <path d="M8 2.5 14 13H2Z M8 6.5v3M8 11.3v.2" />
      )}
    </svg>
  );
}
