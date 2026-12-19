import React, { useEffect, useRef } from 'react';
import type { ChartBar } from '@tp/chart-core';
import type { ChartLevel, ChartMoment } from '../lib/chart-html';
import type { DraggedLevel } from '../lib/chart-drag';

/**
 * The browser preview's chart: the same page in an iframe. The phone uses
 * `chart-frame.tsx`; there is no WebView in a browser.
 */
export function ChartFrame({
  html,
  bars,
  levels = [],
  ready,
  onReady,
  onLevel,
  clearPreview = 0,
  liveBar = null,
  quote = null,
  onClose,
  moment = null,
}: {
  moment?: ChartMoment | null;
  /** The live bid and ask, drawn as labelled lines on the price scale. */
  quote?: { bid: string; ask: string } | null;
  /** The cross on a position's label: the screen asks, then closes it. */
  onClose?: (positionId: string) => void;
  liveBar?: ChartBar | null;
  onLevel?: (level: DraggedLevel) => void;
  clearPreview?: number;
  html: string;
  bars: readonly ChartBar[] | null;
  /** The open positions' lines — the native frame's, drawn the same way. */
  levels?: readonly ChartLevel[];
  ready: boolean;
  onReady: () => void;
  onError: () => void;
}): React.ReactElement {
  const frame = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (!ready || bars === null) return;
    const target = frame.current?.contentWindow as
      (Window & { __setBars?: (b: readonly ChartBar[]) => void }) | null | undefined;
    target?.__setBars?.(bars);
  }, [ready, bars]);

  const levelsKey = JSON.stringify(levels);
  useEffect(() => {
    if (!ready || bars === null) return;
    const target = frame.current?.contentWindow as
      (Window & { __setLevels?: (l: readonly ChartLevel[]) => void }) | null | undefined;
    target?.__setLevels?.(JSON.parse(levelsKey) as ChartLevel[]);
  }, [ready, bars, levelsKey]);

  useEffect(() => {
    if (!ready || bars === null || liveBar === null) return;
    const target = frame.current?.contentWindow as
      (Window & { __updateBar?: (b: ChartBar) => void }) | null | undefined;
    target?.__updateBar?.(liveBar);
  }, [ready, bars, liveBar]);

  const bid = quote?.bid ?? null;
  const ask = quote?.ask ?? null;
  useEffect(() => {
    if (!ready || bars === null || bid === null || ask === null) return;
    const target = frame.current?.contentWindow as
      (Window & { __setQuote?: (b: string, a: string) => void }) | null | undefined;
    target?.__setQuote?.(bid, ask);
  }, [ready, bars, bid, ask]);

  // The page posts to its parent when it is not inside a native WebView.
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || typeof event.data !== 'string') return;
      try {
        const dropped = JSON.parse(event.data) as Partial<DraggedLevel> & {
          type?: string;
          positionId?: unknown;
        };
        if (dropped.type === 'close' && typeof dropped.positionId === 'string') {
          onClose?.(dropped.positionId);
          return;
        }
        if (
          dropped.type === 'level' &&
          typeof dropped.positionId === 'string' &&
          (dropped.kind === 'STOP_LOSS' || dropped.kind === 'TAKE_PROFIT') &&
          typeof dropped.price === 'string'
        ) {
          onLevel?.({ positionId: dropped.positionId, kind: dropped.kind, price: dropped.price });
        }
      } catch {
        // Not ours.
      }
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [onLevel, onClose]);

  const momentRef = useRef(moment);
  momentRef.current = moment;
  const momentId = moment?.id ?? null;
  useEffect(() => {
    const current = momentRef.current;
    if (!ready || bars === null || momentId === null || current === null) return;
    const target = frame.current?.contentWindow as
      (Window & { __moment?: (m: ChartMoment) => void }) | null | undefined;
    target?.__moment?.(current);
  }, [ready, bars === null, momentId]);

  useEffect(() => {
    if (clearPreview === 0) return;
    const target = frame.current?.contentWindow as
      (Window & { __clearPreview?: () => void }) | null | undefined;
    target?.__clearPreview?.();
  }, [clearPreview]);

  return (
    <iframe
      ref={frame}
      srcDoc={html}
      title="chart"
      style={{ border: 0, width: '100%', height: '100%' }}
      onLoad={() => {
        const poll = (tries: number) => {
          const target = frame.current?.contentWindow as (Window & { __setBars?: unknown }) | null;
          if (typeof target?.__setBars === 'function') onReady();
          else if (tries > 0) setTimeout(() => poll(tries - 1), 200);
        };
        poll(25);
      }}
    />
  );
}
