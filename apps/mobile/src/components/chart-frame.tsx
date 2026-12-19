import React, { useEffect, useRef } from 'react';
import { WebView } from 'react-native-webview';
import type { ChartBar } from '@tp/chart-core';
import {
  CLEAR_PREVIEW_SCRIPT,
  momentScript,
  setBarsScript,
  setLevelsScript,
  updateBarScript,
  setQuoteScript,
  type ChartLevel,
  type ChartMoment,
} from '../lib/chart-html';
import type { DraggedLevel } from '../lib/chart-drag';
import { theme, themedStyles } from '../lib/theme';

/**
 * The chart page, in a WebView, fed its bars once it says it is ready.
 * `chart-frame.web.tsx` is the browser preview's stand-in.
 */
export function ChartFrame({
  html,
  bars,
  levels = [],
  ready,
  onReady,
  onError,
  onLevel,
  clearPreview = 0,
  liveBar = null,
  quote = null,
  onClose,
  moment = null,
}: {
  /** A moment to play over the chart: a position opened, a target, a stop. */
  moment?: ChartMoment | null;
  /** The live bid and ask, drawn as labelled lines on the price scale. */
  quote?: { bid: string; ask: string } | null;
  /** The cross on a position's label: the screen asks, then closes it. */
  onClose?: (positionId: string) => void;
  /** The in-progress bar from the socket, drawn over the loaded history. */
  liveBar?: ChartBar | null;
  /** A line dropped by the trader: a stop or target to ask about. */
  onLevel?: (level: DraggedLevel) => void;
  /** Bumped to take the drag preview away once the trader has answered. */
  clearPreview?: number;
  html: string;
  bars: readonly ChartBar[] | null;
  /** The open positions' entry, stop and target lines. */
  levels?: readonly ChartLevel[];
  ready: boolean;
  onReady: () => void;
  onError: () => void;
}): React.ReactElement {
  const webview = useRef<WebView>(null);

  // Fed only once the page says it is ready; an injection before then reaches a
  // document with no `__setBars` on it and is silently lost.
  useEffect(() => {
    if (!ready || bars === null) return;
    webview.current?.injectJavaScript(setBarsScript(bars));
  }, [ready, bars]);

  // After the bars, so the lines land on a series that exists. Keyed by the
  // lines' content, so a P&L tick that changes nothing drawn sends nothing.
  const levelsKey = JSON.stringify(levels);
  useEffect(() => {
    if (!ready || bars === null) return;
    webview.current?.injectJavaScript(setLevelsScript(JSON.parse(levelsKey) as ChartLevel[]));
  }, [ready, bars, levelsKey]);

  // After the history, and again whenever it is reloaded: the live bar is newer
  // than anything the history holds.
  useEffect(() => {
    if (!ready || bars === null || liveBar === null) return;
    webview.current?.injectJavaScript(updateBarScript(liveBar));
  }, [ready, bars, liveBar]);

  const bid = quote?.bid ?? null;
  const ask = quote?.ask ?? null;
  useEffect(() => {
    if (!ready || bars === null || bid === null || ask === null) return;
    webview.current?.injectJavaScript(setQuoteScript(bid, ask));
  }, [ready, bars, bid, ask]);

  useEffect(() => {
    if (clearPreview > 0) webview.current?.injectJavaScript(CLEAR_PREVIEW_SCRIPT);
  }, [clearPreview]);

  // Once per moment, and only onto a chart that has its bars to place it by.
  const momentRef = useRef(moment);
  momentRef.current = moment;
  const momentId = moment?.id ?? null;
  useEffect(() => {
    const current = momentRef.current;
    if (!ready || bars === null || momentId === null || current === null) return;
    webview.current?.injectJavaScript(momentScript(current));
  }, [ready, bars === null, momentId]);

  return (
    <WebView
      ref={webview}
      originWhitelist={['*']}
      source={{ html }}
      /**
       * No navigation out of the chart.
       *
       * The page is ours and has nothing to navigate to. A WebView that will
       * follow a link is a WebView that can be taken somewhere else, and this
       * one sits inside an app holding a trading session.
       */
      onShouldStartLoadWithRequest={(request) => request.url === 'about:blank'}
      javaScriptEnabled
      scrollEnabled={false}
      onMessage={(event) => {
        try {
          const message = JSON.parse(event.nativeEvent.data) as { type?: string };
          if (message.type === 'ready') onReady();
          if (message.type === 'error') onError();
          const asked = message as { type?: string; positionId?: unknown };
          if (asked.type === 'close' && typeof asked.positionId === 'string') {
            onClose?.(asked.positionId);
          }
          const dropped = message as Partial<DraggedLevel> & { type?: string };
          if (
            dropped.type === 'level' &&
            typeof dropped.positionId === 'string' &&
            (dropped.kind === 'STOP_LOSS' || dropped.kind === 'TAKE_PROFIT') &&
            typeof dropped.price === 'string'
          ) {
            onLevel?.({ positionId: dropped.positionId, kind: dropped.kind, price: dropped.price });
          }
        } catch {
          // A message we do not understand is not worth crashing over.
        }
      }}
      style={styles.webview}
    />
  );
}

const styles = themedStyles(() => ({
  webview: { backgroundColor: theme.colors.background },
}));
