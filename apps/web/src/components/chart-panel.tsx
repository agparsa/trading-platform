'use client';

import { PnlValue } from './pnl-value';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  createTextWatermark,
  type AutoscaleInfo,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ITextWatermarkPluginApi,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { cn } from '@tp/ui';
import { mayHaveHappened } from '@tp/api-client';
import { toDecimal } from '@tp/financial-core';
import type { MessageKey } from '@/lib/messages';
import { markFor } from '@/lib/instrument-marks';
import { price as formatPrice, signedMoney, toneClass, toneOf } from '@/lib/format';
import {
  RESOLUTIONS,
  RESOLUTION_LABEL,
  isResolution,
  mergeBars,
  rangeOf,
  resolutionMs,
  type ChartBar,
} from '@tp/chart-core';
import {
  LevelKind,
  levelIdentity,
  draftLevel,
  editChanges,
  editErrors,
  editFrom,
  halfVolume,
  kindFromEntryDrag,
  levelsFor,
  riskReward,
  showsSimulatedBars,
  stackChips,
  positionNumbers,
  outcomeAt,
  pendingLevelsFor,
  priceFromDrag,
  priceFromPendingDrag,
  type ChartLevel,
  type LevelEdit,
} from '@/lib/chart-levels';
import { useTradingCommands } from '@/lib/chart-commands';
import { documentPalette, levelColour, withAlpha, type ChartPalette } from '@/lib/chart-theme';
import {
  DEFAULT_WORKSPACE,
  ONE_POINT_TOOLS,
  STUDY_PERIOD,
  rangeResolution,
  rangeSpan,
  readDrawings,
  toggleStudy,
  writeDrawings,
  type ChartWorkspace,
  type Drawing,
  type DrawingTool,
  type RangeId,
  type StudyId,
} from '@/lib/chart-workspace';
import { bitycleMarket } from '@/lib/bitycle-chart';
import { bollinger, ema, rsi, sma } from '@/lib/indicators';
import { useThemeVersion } from '@/lib/use-theme';
import {
  useCandles,
  useChartDrawings,
  useResolutions,
  useSaveChartDrawings,
  type PendingOrderRow,
  type PositionRow,
  type SymbolRow,
  useClosePosition,
  useModifyPosition,
} from '@/lib/queries';
import { barKey, useRealtime } from '@/lib/realtime-store';
import { EmptyState } from './primitives';
import { useT } from '@/lib/use-locale';
import { stepPrice } from '@/lib/price-step';
import { useOutcome } from '@/lib/error-words';
import { useStale } from '@/lib/use-stale';
import { useToasts } from '@/lib/toasts';
import { playTradeSound } from '@/lib/trade-sounds';
import { BitycleChart } from './chart/bitycle-chart';
import { ChartToolbar, STUDY_LABEL, type ChartSource } from './chart/chart-toolbar';
import { DrawToolbar, type PointerTool } from './chart/draw-toolbar';
import { RangeBar } from './chart/range-bar';
import { ChartLegend, type LegendBar, type LegendStudy } from './chart/chart-legend';
import { DrawingsPrimitive, type Measure } from './chart/drawings-primitive';
import { TradeEffectsLayer } from './chart/trade-effects-layer';

/**
 * Price history, as a trading platform's chart workspace.
 *
 * Bars come from the server's own candles, with the in-progress bar merged in
 * from the `candle.update` stream. Nothing here is synthesised: when the server
 * has no bars for a window the panel says so rather than drawing a plausible
 * line.
 *
 * Around the chart, TradingView's arrangement: timeframes, chart type, studies,
 * a picture and full screen along the top; drawing tools down the left; the
 * bar under the crosshair top left; ranges, the UTC clock and the price-scale
 * switches along the foot. The studies and drawings are display only — chart
 * coordinates, never prices that reach an order.
 *
 * Rendered with `lightweight-charts` (Apache-2.0), behind the datafeed boundary
 * in `@tp/chart-core`. TradingView Advanced Charts is licensed and not in this
 * repository; its adapter is written and tested in
 * `lib/tradingview-datafeed.ts` and drops in without an engine, API or
 * WebSocket change. See docs/charting.md.
 */
export function ChartPanel({
  symbol,
  resolution,
  onResolutionChange,
  positions,
  pendingOrders,
  accountId,
  currency,
  compact = false,
  overlay = null,
  workspace = DEFAULT_WORKSPACE,
  onWorkspaceChange,
}: {
  /** Drawn over the chart's plot, such as the quick-trade box. */
  overlay?: React.ReactNode;
  /**
   * The phone's chart: the screen's own header already names the instrument,
   * so this one shows the range on screen and the timeframes, which scroll,
   * and leaves out the drawing tools a fingertip cannot place.
   */
  compact?: boolean;
  symbol: SymbolRow | undefined;
  resolution: string;
  onResolutionChange: (resolution: string) => void;
  positions: readonly PositionRow[];
  pendingOrders: readonly PendingOrderRow[];
  accountId: string | null;
  currency: string;
  /** Chart type, studies and price scale: the trader's, saved with the layout. */
  workspace?: ChartWorkspace;
  onWorkspaceChange?: (workspace: ChartWorkspace) => void;
}) {
  const history = useCandles(symbol?.code ?? null, resolution);
  const served = useResolutions();
  const t = useT();
  const liveBars = useRealtime((state) =>
    symbol === undefined ? undefined : state.bars[barKey(symbol.code, resolution)],
  );
  const quote = useRealtime((state) =>
    symbol === undefined ? undefined : state.quotes[symbol.code],
  );
  const stale = useStale(quote?.timestamp, quote !== undefined && symbol?.sessionOpen === true);

  const bars = useMemo(
    () => mergeBars((history.data ?? []) as ChartBar[], liveBars as Record<number, ChartBar>),
    [history.data, liveBars],
  );
  const resolutions = served.data ?? RESOLUTIONS;

  const empty = !history.isLoading && bars.length === 0;
  const simulated = useMemo(() => showsSimulatedBars(bars as Array<{ source?: string }>), [bars]);
  const simulatedBadge = simulated ? (
    <span
      className="shrink-0 rounded bg-terminal-warning/10 px-1.5 py-0.5 text-micro font-medium text-terminal-warning"
      title={t('chart.simulatedTitle')}
      data-testid="chart-simulated"
    >
      {t('chart.simulated')}
    </span>
  ) : null;
  const staleBadge = stale ? (
    <span
      className="shrink-0 rounded bg-terminal-warning/10 px-1.5 py-0.5 text-micro font-medium text-terminal-warning"
      title={t('quote.staleTitle')}
      data-testid="quote-stale"
    >
      {t('quote.stale')}
    </span>
  ) : null;
  const range = useMemo(() => (compact ? rangeOf(bars) : null), [compact, bars]);

  // ─── The workspace around the chart ─────────────────────────────────────

  const [tool, setTool] = useState<PointerTool>('cursor');
  const [shownRange, setShownRange] = useState<{ id: RangeId; at: number } | null>(null);
  const [autoScale, setAutoScale] = useState(true);
  const [source, setSource] = useState<ChartSource>('ours');
  const bitycle = compact || symbol === undefined ? null : bitycleMarket(symbol.code);
  /** The market whose Bitycle chart is on screen, or `null` for our own. */
  const framed = source === 'bitycle' ? bitycle : null;
  const [fullscreen, setFullscreen] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const commandsRef = useRef<ChartCommands | null>(null);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  const changeResolution = useCallback(
    (next: string) => {
      setShownRange(null);
      onResolutionChange(next);
    },
    [onResolutionChange],
  );

  const showRange = (id: RangeId) => {
    const next = rangeResolution(id, resolutions, resolution);
    if (next !== resolution) onResolutionChange(next);
    setShownRange({ id, at: Date.now() });
  };

  const setWorkspace = (next: Partial<ChartWorkspace>) =>
    onWorkspaceChange?.({ ...workspace, ...next });

  // ─── Drawings, per instrument, saved as they change ─────────────────────

  const code = symbol?.code ?? null;
  const stored = useChartDrawings(compact ? null : code);
  const saveDrawings = useSaveChartDrawings();
  const [drawings, setDrawings] = useState<readonly Drawing[]>([]);
  const [hidden, setHidden] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  /**
   * Whose drawings are on screen. One effect for both cases, in order: a new
   * instrument clears the last one's lines at once, and its own appear as
   * soon as they are here — straight away when they were loaded before.
   */
  const loadedFor = useRef<string | null>(null);
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    if (shownFor.current !== code) {
      shownFor.current = code;
      loadedFor.current = null;
      setConfirmClear(false);
      setDrawings([]);
    }
    if (code === null || stored.data === undefined || loadedFor.current === code) return;
    loadedFor.current = code;
    setDrawings(readDrawings(stored.data.content));
  }, [code, stored.data]);

  /**
   * Saved a moment after the last change, per instrument. A change still
   * waiting when the trader moves to another instrument — or leaves the page —
   * is sent then rather than dropped.
   */
  const pendingSave = useRef<{ symbol: string; content: unknown } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mutateDrawings = saveDrawings.mutate;
  const flushDrawings = useCallback(() => {
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const waiting = pendingSave.current;
    pendingSave.current = null;
    if (waiting !== null) mutateDrawings(waiting);
  }, [mutateDrawings]);
  useEffect(() => flushDrawings, [code, flushDrawings]);
  const commitDrawings = useCallback(
    (next: readonly Drawing[]) => {
      setDrawings(next);
      if (code === null) return;
      if (saveTimer.current !== null) clearTimeout(saveTimer.current);
      pendingSave.current = { symbol: code, content: writeDrawings(next) };
      saveTimer.current = setTimeout(flushDrawings, 600);
    },
    [code, flushDrawings],
  );

  const timeframe = isResolution(resolution) ? RESOLUTION_LABEL[resolution] : resolution;

  return (
    <div
      ref={frameRef}
      className="tp-fullscreen flex h-full min-h-0 flex-col bg-terminal-surface"
      data-testid="chart-panel"
    >
      {compact ? (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-terminal-border px-3 py-1.5">
          <span className="numeric shrink-0 text-caption" data-testid="chart-range">
            {range === null ? null : (
              <>
                <span className="text-terminal-muted">{t('chart.high')} </span>
                <span className="text-terminal-long">{range.high}</span>
                <span className="text-terminal-muted"> {t('chart.low')} </span>
                <span className="text-terminal-short">{range.low}</span>
              </>
            )}
            {simulatedBadge === null ? null : <> {simulatedBadge}</>}
          </span>
          <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
            {resolutions.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => changeResolution(value)}
                aria-pressed={value === resolution}
                className={cn(
                  'tp-ctl-sm px-2 font-medium transition-colors',
                  value === resolution
                    ? 'bg-terminal-accent/10 text-terminal-accent'
                    : 'text-terminal-muted hover:text-terminal-text',
                )}
              >
                {RESOLUTION_LABEL[value]}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ChartToolbar
          resolutions={resolutions}
          resolution={resolution}
          onResolutionChange={changeResolution}
          chartType={workspace.chartType}
          onChartType={(chartType) => setWorkspace({ chartType })}
          studies={workspace.studies}
          onToggleStudy={(id) => setWorkspace({ studies: toggleStudy(workspace.studies, id) })}
          onSnapshot={() =>
            commandsRef.current?.snapshot(
              `${symbol?.code ?? 'chart'}-${timeframe}-${new Date().toISOString().slice(0, 16).replace(':', '')}.png`,
            )
          }
          fullscreen={fullscreen}
          onFullscreen={() => {
            if (document.fullscreenElement !== null) void document.exitFullscreen();
            else void frameRef.current?.requestFullscreen();
          }}
          source={
            bitycle === null
              ? null
              : { value: framed === null ? 'ours' : 'bitycle', onChange: setSource }
          }
          badges={
            // Notes about our data, so not beside somebody else's.
            framed !== null ? null : (
              <>
                {simulatedBadge}
                {staleBadge}
              </>
            )
          }
        />
      )}

      <div className="flex min-h-0 flex-1">
        {compact || framed !== null ? null : (
          <DrawToolbar
            tool={tool}
            onTool={setTool}
            hidden={hidden}
            onHidden={setHidden}
            count={drawings.length}
            onClear={() => setConfirmClear(true)}
          />
        )}
        <div className="relative min-h-0 min-w-0 flex-1">
          {symbol === undefined ? (
            <EmptyState>{t('ticket.selectOne')}</EmptyState>
          ) : framed !== null ? (
            <BitycleChart code={symbol.code} market={framed} onBack={() => setSource('ours')} />
          ) : (
            <>
              <Candles
                bars={bars}
                spec={symbol}
                positions={positions}
                pendingOrders={pendingOrders}
                accountId={accountId}
                currency={currency}
                workspace={compact ? DEFAULT_WORKSPACE : workspace}
                resolution={resolution}
                timeframe={timeframe}
                tool={compact ? 'cursor' : tool}
                onToolDone={() => setTool('cursor')}
                drawings={drawings}
                hidden={hidden}
                onDrawingsChange={commitDrawings}
                range={shownRange}
                commandsRef={commandsRef}
                onAutoScale={setAutoScale}
                legend={!compact}
              />
              {overlay}
              {confirmClear ? (
                <div
                  role="alertdialog"
                  aria-label={t('chart.clearDrawings', { count: drawings.length })}
                  className="tp-menu-in tp-float absolute start-2 top-2 z-30 flex items-center gap-2 rounded-xl border border-terminal-border bg-terminal-surface px-3 py-2 text-caption"
                >
                  <span className="text-terminal-text">
                    {t('chart.clearAsk', { count: drawings.length })}
                  </span>
                  <button
                    type="button"
                    className="tp-btn tp-glow-short tp-ctl-sm bg-terminal-short font-semibold text-terminal-bg hover:brightness-95"
                    onClick={() => {
                      commitDrawings([]);
                      setConfirmClear(false);
                    }}
                  >
                    {t('chart.clear')}
                  </button>
                  <button
                    type="button"
                    className="tp-ctl-sm text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text"
                    onClick={() => setConfirmClear(false)}
                  >
                    {t('wallet.cancel')}
                  </button>
                </div>
              ) : null}
              {history.isLoading ? (
                <LoadingBars label={t('chart.loading')} />
              ) : empty ? (
                <Overlay>
                  {t('chart.noBars', {
                    code: symbol.code,
                    resolution: timeframe,
                  })}
                </Overlay>
              ) : null}
            </>
          )}
        </div>
      </div>

      {compact || framed !== null ? null : (
        <RangeBar
          range={shownRange?.id ?? null}
          onRange={showRange}
          scale={workspace.scale}
          onScale={(scale) => setWorkspace({ scale })}
          autoScale={autoScale}
          onAutoScale={() => commandsRef.current?.autoScale()}
        />
      )}
    </div>
  );
}

/** What the panel's controls ask of the chart itself. */
interface ChartCommands {
  snapshot: (filename: string) => void;
  autoScale: () => void;
}

/** Below this, stretching the series to fill the panel misrepresents the market. */
const MIN_BARS_TO_FIT = 60;
const DEFAULT_BAR_SPACING = 8;

/** The studies' line colours, TradingView's defaults: drawn on the canvas, shown as swatches. */
const STUDY_COLOUR: Readonly<Record<StudyId, string>> = {
  ma: '#2962ff',
  ema: '#f57c00',
  bb: '#9c27b0',
  volume: '#787b86',
  rsi: '#7e57c2',
};

function Overlay({ children }: { children: React.ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-terminal-surface/80 text-center text-xs text-terminal-muted">
      {children}
    </div>
  );
}

/** While the bars load: a row of placeholder candles with a sheen running over them. */
function LoadingBars({ label }: { label: string }) {
  const heights = [38, 52, 44, 66, 58, 74, 62, 80, 70, 56, 64, 48, 60, 72, 54];
  return (
    <div
      className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-terminal-surface/85"
      role="status"
    >
      <div aria-hidden className="flex h-24 items-end gap-1.5">
        {heights.map((height, index) => (
          <span
            key={index}
            className="tp-skeleton w-2"
            style={{ height: `${height}%`, animationDelay: `${index * 60}ms` }}
          />
        ))}
      </div>
      <span className="text-caption text-terminal-muted">{label}</span>
    </div>
  );
}

/**
 * The chart surface.
 *
 * Created once and then fed. Recreating it on every data change would throw away
 * the trader's pan and zoom on every tick, which on a live chart is the
 * difference between a tool and a slideshow.
 */
function Candles({
  bars,
  spec,
  positions,
  pendingOrders,
  accountId,
  currency,
  workspace,
  resolution,
  timeframe,
  tool,
  onToolDone,
  drawings,
  hidden,
  onDrawingsChange,
  range,
  commandsRef,
  onAutoScale,
  legend,
}: {
  bars: readonly ChartBar[];
  spec: SymbolRow;
  positions: readonly PositionRow[];
  pendingOrders: readonly PendingOrderRow[];
  accountId: string | null;
  currency: string;
  workspace: ChartWorkspace;
  resolution: string;
  timeframe: string;
  tool: PointerTool;
  onToolDone: () => void;
  drawings: readonly Drawing[];
  hidden: boolean;
  onDrawingsChange: (drawings: readonly Drawing[]) => void;
  range: { id: RangeId; at: number } | null;
  commandsRef: React.MutableRefObject<ChartCommands | null>;
  onAutoScale: (on: boolean) => void;
  legend: boolean;
}) {
  const t = useT();
  const onThisChart = useMemo(
    () => positions.filter((position) => position.symbol === spec.code),
    [positions, spec.code],
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  /**
   * The candles. Always on the chart, whatever the chart type: every level,
   * chip and drawing is placed against this series, and the other types are
   * drawn over it while its own bodies are made transparent.
   */
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const altRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const studiesRef = useRef<Partial<Record<StudyId, ISeriesApi<SeriesType>[]>>>({});
  const primitiveRef = useRef<DrawingsPrimitive | null>(null);
  const watermarkRef = useRef<ITextWatermarkPluginApi<Time> | null>(null);
  // Which series is on screen, so a symbol or resolution change resets the view
  // and a new bar does not.
  const seriesKeyRef = useRef<string>('');

  /**
   * The theme changed: repaint in its colours. The chart draws on a canvas and
   * cannot see the stylesheet, so it is told.
   */
  const themeVersion = useThemeVersion();
  const palette = useMemo(
    () => documentPalette(),
    // Re-read when the theme changes; the version is the only signal.
    [themeVersion],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;

    const colours = documentPalette();
    const chart = createChart(container, chartOptions(colours));
    const series = chart.addSeries(CandlestickSeries, {
      ...candleColours(colours, true),
      borderVisible: false,
      // The bid and ask lines carry the market's price on the axis.
      lastValueVisible: false,
      priceLineVisible: false,
    });
    const primitive = new DrawingsPrimitive();
    series.attachPrimitive(primitive);
    const firstPane = chart.panes()[0];
    watermarkRef.current =
      firstPane === undefined
        ? null
        : createTextWatermark(firstPane, { horzAlign: 'center', vertAlign: 'center', lines: [] });

    chartRef.current = chart;
    seriesRef.current = series;
    primitiveRef.current = primitive;

    commandsRef.current = {
      snapshot: (filename) => {
        const shot = chart.takeScreenshot(true, false);
        // The chart's background is the panel's, which a picture does not
        // have: painted in, so the file reads on its own.
        const canvas = document.createElement('canvas');
        canvas.width = shot.width;
        canvas.height = shot.height;
        const context = canvas.getContext('2d');
        if (context === null) return;
        context.fillStyle = documentPalette().surface;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(shot, 0, 0);
        canvas.toBlob((blob) => {
          if (blob === null) return;
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = filename;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1_000);
        }, 'image/png');
      },
      autoScale: () => {
        chart.priceScale('right').applyOptions({ autoScale: true });
        onAutoScaleRef.current(true);
      },
    };

    return () => {
      commandsRef.current = null;
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      altRef.current = null;
      studiesRef.current = {};
      primitiveRef.current = null;
      watermarkRef.current = null;
      seriesKeyRef.current = '';
    };
    // Made once; everything after is applied to it.
  }, []);
  const onAutoScaleRef = useRef(onAutoScale);
  onAutoScaleRef.current = onAutoScale;

  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (chart === null || series === null) return;
    chart.applyOptions(chartOptions(palette));
    series.applyOptions(candleColours(palette, workspace.chartType === 'candles'));
    applyAltColours(altRef.current, workspace.chartType, palette);
  }, [palette, workspace.chartType]);

  // The instrument's name, faintly, behind the bars.
  useEffect(() => {
    watermarkRef.current?.applyOptions({
      lines: [
        {
          text: spec.code,
          color: withAlpha(palette.text, 0.09),
          fontSize: 56,
          fontStyle: '700',
          fontFamily: "'Inter Variable', ui-sans-serif, sans-serif",
        },
        {
          text: `${markFor(spec.code).label} · ${timeframe}`,
          color: withAlpha(palette.text, 0.11),
          fontSize: 15,
          fontStyle: '500',
          fontFamily: "'Inter Variable', ui-sans-serif, sans-serif",
        },
      ],
    });
  }, [spec.code, timeframe, palette]);

  // Price formatting follows the instrument, so gold does not render to five
  // decimals and a currency pair does not round away four of them.
  useEffect(() => {
    const format = {
      priceFormat: {
        type: 'price' as const,
        precision: spec.pricePrecision,
        minMove: Number(spec.tickSize),
      },
    };
    seriesRef.current?.applyOptions(format);
    altRef.current?.applyOptions(format);
    for (const id of ['ma', 'ema', 'bb'] as const) {
      for (const line of studiesRef.current[id] ?? []) line.applyOptions(format);
    }
  }, [spec.pricePrecision, spec.tickSize, spec.code, workspace.chartType, workspace.studies]);

  /**
   * The chart type. The candles stay (see `seriesRef`); a bar, line or area
   * series is laid over them when one of those is chosen.
   */
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null) return;
    if (altRef.current !== null) {
      chart.removeSeries(altRef.current);
      altRef.current = null;
    }
    const quiet = { lastValueVisible: false, priceLineVisible: false };
    if (workspace.chartType === 'bars') {
      altRef.current = chart.addSeries(BarSeries, { ...quiet, thinBars: false });
    } else if (workspace.chartType === 'line') {
      altRef.current = chart.addSeries(LineSeries, { ...quiet, lineWidth: 2 });
    } else if (workspace.chartType === 'area') {
      altRef.current = chart.addSeries(AreaSeries, { ...quiet, lineWidth: 2 });
    }
    applyAltColours(altRef.current, workspace.chartType, documentPalette());
    altRef.current?.applyOptions({
      priceFormat: {
        type: 'price',
        precision: spec.pricePrecision,
        minMove: Number(spec.tickSize),
      },
    });
    seriesRef.current?.applyOptions(
      candleColours(documentPalette(), workspace.chartType === 'candles'),
    );
    // Bars are set by the data effect below, which this change also re-runs.
  }, [workspace.chartType]);

  /** The studies: added and removed as they are switched, fed by the data effect. */
  const studyKey = workspace.studies.join(',');
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null) return;
    const current = studiesRef.current;
    for (const id of Object.keys(current) as StudyId[]) {
      if (workspace.studies.includes(id)) continue;
      for (const series of current[id] ?? []) chart.removeSeries(series);
      delete current[id];
    }
    const line = (colour: string, style: LineStyle = LineStyle.Solid) => ({
      color: colour,
      lineWidth: 1 as const,
      lineStyle: style,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    for (const id of workspace.studies) {
      if (current[id] !== undefined) continue;
      if (id === 'ma' || id === 'ema') {
        current[id] = [chart.addSeries(LineSeries, line(STUDY_COLOUR[id]))];
      } else if (id === 'bb') {
        current[id] = [
          chart.addSeries(LineSeries, line(STUDY_COLOUR.bb)),
          chart.addSeries(LineSeries, line(STUDY_COLOUR.bb, LineStyle.Dashed)),
          chart.addSeries(LineSeries, line(STUDY_COLOUR.bb)),
        ];
      } else if (id === 'volume') {
        const volume = chart.addSeries(HistogramSeries, {
          priceScaleId: 'volume',
          priceFormat: { type: 'volume' },
          lastValueVisible: false,
          priceLineVisible: false,
        });
        chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
        current[id] = [volume];
      } else if (id === 'rsi') {
        const strength = chart.addSeries(
          LineSeries,
          {
            ...line(STUDY_COLOUR.rsi),
            priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
            // The whole 0–100 range, so 70 and 30 are always where they read.
            autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
          },
          1,
        );
        for (const level of [70, 30]) {
          strength.createPriceLine({
            price: level,
            color: withAlpha(documentPalette().text, 0.6),
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: false,
            title: '',
          });
        }
        chart.panes()[1]?.setHeight(110);
        current[id] = [strength];
      }
    }
    // Keyed by the joined list; the array itself is new on every render.
  }, [studyKey]);

  /** Every study's values, index for index with the bars. Display only. */
  const studyValues = useMemo(() => {
    const closes = bars.map((bar) => Number(bar.close));
    return {
      ma: workspace.studies.includes('ma') ? sma(closes, STUDY_PERIOD.ma) : null,
      ema: workspace.studies.includes('ema') ? ema(closes, STUDY_PERIOD.ema) : null,
      bb: workspace.studies.includes('bb') ? bollinger(closes, STUDY_PERIOD.bb, 2) : null,
      rsi: workspace.studies.includes('rsi') ? rsi(closes, STUDY_PERIOD.rsi) : null,
    };
    // Keyed by the joined list; the array itself is new on every render.
  }, [bars, studyKey]);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (series === null || chart === null) return;

    const candles = bars.map(toCandlestickData);
    series.setData(candles);
    const alt = altRef.current;
    if (alt !== null) {
      alt.setData(
        workspace.chartType === 'bars'
          ? candles
          : candles.map((bar) => ({ time: bar.time, value: bar.close })),
      );
    }

    const times = candles.map((bar) => bar.time);
    const lineOf = (values: readonly (number | null)[]) =>
      values.flatMap((value, index) => (value === null ? [] : [{ time: times[index]!, value }]));
    const studies = studiesRef.current;
    if (studyValues.ma !== null) studies.ma?.[0]?.setData(lineOf(studyValues.ma));
    if (studyValues.ema !== null) studies.ema?.[0]?.setData(lineOf(studyValues.ema));
    if (studyValues.bb !== null) {
      const bands = studyValues.bb;
      studies.bb?.[0]?.setData(lineOf(bands.map((band) => band?.upper ?? null)));
      studies.bb?.[1]?.setData(lineOf(bands.map((band) => band?.middle ?? null)));
      studies.bb?.[2]?.setData(lineOf(bands.map((band) => band?.lower ?? null)));
    }
    if (studyValues.rsi !== null) studies.rsi?.[0]?.setData(lineOf(studyValues.rsi));
    studies.volume?.[0]?.setData(
      bars.map((bar, index) => ({
        time: times[index]!,
        value: Number(bar.volume),
        color: withAlpha(Number(bar.close) >= Number(bar.open) ? palette.up : palette.down, 0.32),
      })),
    );

    const key = `${spec.code}:${bars.length === 0 ? '' : String(bars[0]?.time)}`;
    if (seriesKeyRef.current === key) return;
    seriesKeyRef.current = key;

    // `fitContent` spreads whatever exists across the full width, so a fresh
    // instance with three bars draws three enormous blocks and reads as a market
    // that moves in steps. Below a screenful, hold a normal bar width and sit at
    // the right edge instead — the same view, honestly scaled, with room for the
    // bars still to come.
    if (bars.length >= MIN_BARS_TO_FIT) {
      chart.timeScale().fitContent();
    } else {
      chart.timeScale().applyOptions({ barSpacing: DEFAULT_BAR_SPACING });
      chart.timeScale().scrollToRealTime();
    }
  }, [bars, spec.code, studyValues, workspace.chartType, palette, studyKey]);

  /** A range from the foot bar, once its timeframe's bars are here. */
  const shownRangeAt = useRef(0);
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || range === null || range.at === shownRangeAt.current) return;
    if (bars.length === 0) return;
    shownRangeAt.current = range.at;
    const span = rangeSpan(range.id);
    const last = Math.floor(bars[bars.length - 1]!.time / 1000);
    if (span === null) {
      chart.timeScale().fitContent();
      return;
    }
    chart.timeScale().setVisibleRange({
      from: Math.max(Math.floor(bars[0]!.time / 1000), last - span / 1000) as UTCTimestamp,
      to: last as UTCTimestamp,
    });
  }, [range, bars, resolution]);

  // The price scale: normal, percent from the first bar on screen, or logarithmic.
  useEffect(() => {
    chartRef.current?.priceScale('right').applyOptions({
      mode:
        workspace.scale === 'log'
          ? PriceScaleMode.Logarithmic
          : workspace.scale === 'percent'
            ? PriceScaleMode.Percentage
            : PriceScaleMode.Normal,
    });
  }, [workspace.scale]);

  // ─── Legend ────────────────────────────────────────────────────────────────

  /** The bar under the crosshair, by its time in seconds; `null` is the newest. */
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null || !legend) return;
    const onMove = (param: { time?: Time }) => {
      const time = param.time === undefined ? null : Number(param.time);
      setHoverTime((now) => (now === time ? now : time));
    };
    chart.subscribeCrosshairMove(onMove);
    return () => chart.unsubscribeCrosshairMove(onMove);
  }, [legend]);

  const legendData = useMemo(() => {
    if (!legend || bars.length === 0) return { bar: null, studies: [] as LegendStudy[] };
    let index = bars.length - 1;
    if (hoverTime !== null) {
      const found = bars.findIndex((bar) => Math.floor(bar.time / 1000) === hoverTime);
      if (found >= 0) index = found;
    }
    const bar = bars[index]!;
    const precision = spec.pricePrecision;
    let shown: LegendBar | null = null;
    try {
      const open = toDecimal(bar.open);
      const change = toDecimal(bar.close).minus(open);
      const percent = open.isZero() ? null : change.div(open).mul(100);
      const sign = change.isNegative() ? '−' : '+';
      shown = {
        open: formatPrice(bar.open, precision),
        high: formatPrice(bar.high, precision),
        low: formatPrice(bar.low, precision),
        close: formatPrice(bar.close, precision),
        volume: bar.volume,
        change: `${sign}${formatPrice(change.abs().toFixed(precision), precision)}`,
        changePercent: percent === null ? '—' : `${sign}${percent.abs().toFixed(2)}%`,
        up: !change.isNegative(),
      };
    } catch {
      shown = null;
    }
    const value = (number: number | null | undefined) =>
      number === null || number === undefined
        ? '—'
        : formatPrice(number.toFixed(precision), precision);
    const studies: LegendStudy[] = [];
    for (const id of workspace.studies) {
      const label =
        STUDY_PERIOD[id] === 0 ? t(STUDY_LABEL[id]) : `${t(STUDY_LABEL[id])} ${STUDY_PERIOD[id]}`;
      if (id === 'ma' && studyValues.ma !== null) {
        studies.push({
          id,
          label,
          colour: STUDY_COLOUR.ma,
          values: [value(studyValues.ma[index])],
        });
      } else if (id === 'ema' && studyValues.ema !== null) {
        studies.push({
          id,
          label,
          colour: STUDY_COLOUR.ema,
          values: [value(studyValues.ema[index])],
        });
      } else if (id === 'bb' && studyValues.bb !== null) {
        const band = studyValues.bb[index];
        studies.push({
          id,
          label,
          colour: STUDY_COLOUR.bb,
          values: [value(band?.upper), value(band?.middle), value(band?.lower)],
        });
      } else if (id === 'rsi' && studyValues.rsi !== null) {
        const strength = studyValues.rsi[index];
        studies.push({
          id,
          label,
          colour: STUDY_COLOUR.rsi,
          values: [strength === null || strength === undefined ? '—' : strength.toFixed(2)],
        });
      } else if (id === 'volume') {
        studies.push({
          id,
          label,
          colour: STUDY_COLOUR.volume,
          values: [compactVolume(bar.volume)],
        });
      }
    }
    return { bar: shown, studies };
  }, [legend, bars, hoverTime, spec.pricePrecision, workspace.studies, studyValues, t]);

  // ─── Drawings ──────────────────────────────────────────────────────────────

  const [draft, setDraft] = useState<Drawing | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [measure, setMeasure] = useState<Measure | null>(null);
  const measuring = useRef(false);
  const drawState = useRef({ tool, draft, drawings, selected });
  drawState.current = { tool, draft, drawings, selected };

  useEffect(() => {
    primitiveRef.current?.update({
      drawings,
      draft,
      selected,
      hidden,
      measure,
      colours: {
        line: palette.accent,
        selected: palette.accent,
        text: palette.ink,
        surface: palette.surface,
        up: palette.up,
        down: palette.down,
      },
      barSeconds: resolutionMs(resolution) / 1000,
      precision: spec.pricePrecision,
    });
  }, [drawings, draft, selected, hidden, measure, palette, resolution, spec.pricePrecision]);

  // A tool put down or swapped for another leaves nothing half-made.
  useEffect(() => {
    setDraft(null);
    if (tool !== 'measure') {
      measuring.current = false;
      setMeasure(null);
    }
  }, [tool]);
  useEffect(() => {
    if (selected !== null && !drawings.some((drawing) => drawing.id === selected)) {
      setSelected(null);
    }
  }, [drawings, selected]);

  const removeSelected = useCallback(() => {
    const id = drawState.current.selected;
    if (id === null) return;
    onDrawingsChange(drawState.current.drawings.filter((drawing) => drawing.id !== id));
    setSelected(null);
  }, [onDrawingsChange]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target !== null && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'Escape') {
        setDraft(null);
        measuring.current = false;
        setMeasure(null);
        if (drawState.current.tool !== 'cursor') onToolDone();
        setSelected(null);
      } else if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        drawState.current.selected !== null
      ) {
        event.preventDefault();
        removeSelected();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onToolDone, removeSelected]);

  // ─── Levels ────────────────────────────────────────────────────────────────

  /**
   * Trading actions go through the command adapter, not through mutations
   * reached for here.
   *
   * That is the writing half of the seam `lib/tradingview-datafeed.ts` opened
   * for reading: when the licensed library arrives it is handed this same
   * object, and the chart that issues the command changes without the commands
   * themselves changing. See lib/chart-commands.ts.
   */
  const commands = useTradingCommands(accountId);
  const outcome = useOutcome();
  const quote = useRealtime((state) => state.quotes[spec.code]);
  /**
   * A level released and sent, until the server answers. Drawn where it was
   * dropped, marked as waiting; on success the server's own value replaces it,
   * and on refusal it disappears and the confirmed line is where it always was.
   */
  const [pending, setPending] = useState<{ key: string; level: ChartLevel; price: string } | null>(
    null,
  );
  const byId = useMemo(
    () => Object.fromEntries(positions.map((position) => [position.id, position])),
    [positions],
  );
  /**
   * The position whose stop and target are open in the editor, and the values
   * typed or dragged there. Nothing here is sent until Save; until then the
   * chart draws these values in place of the position's own, marked as
   * unsaved, and dragging those lines changes the fields rather than the
   * position.
   */
  const [editing, setEditing] = useState<{ positionId: string; edit: LevelEdit } | null>(null);
  /** Where the edited position's chip is on screen; the editor opens beside it. */
  const [anchor, setAnchor] = useState<ChipAnchor | null>(null);
  const editedPosition = editing === null ? undefined : byId[editing.positionId];
  // A position that has gone takes its editor with it.
  const edit = editedPosition === undefined ? null : (editing?.edit ?? null);
  const dirty =
    editedPosition !== undefined &&
    edit !== null &&
    Object.keys(editChanges(editedPosition, edit)).length > 0;

  const levels = useMemo(() => {
    const confirmed = [
      ...levelsFor(positions, spec.code),
      ...pendingLevelsFor(pendingOrders, spec.code, spec, quote),
    ];
    if (editedPosition === undefined || edit === null) return confirmed;
    const id = editedPosition.id;
    const kept = confirmed.filter(
      (level) =>
        level.positionId !== id ||
        (level.kind !== LevelKind.STOP_LOSS && level.kind !== LevelKind.TAKE_PROFIT),
    );
    const changes = editChanges(editedPosition, edit);
    const drawn: ChartLevel[] = [];
    for (const [kind, field, label] of [
      [LevelKind.STOP_LOSS, 'stopLoss', 'SL'],
      [LevelKind.TAKE_PROFIT, 'takeProfit', 'TP'],
    ] as const) {
      const text = edit[field].trim();
      if (!/^\d+(\.\d+)?$/.test(text)) continue;
      const unsaved = field in changes;
      drawn.push({
        positionId: id,
        orderId: null,
        kind,
        price: text,
        draggable: true,
        trailing: false,
        title: `${label} ${text}${unsaved ? ' •' : ''}`,
        ...(unsaved ? { draft: true as const } : {}),
      });
    }
    return [...kept, ...drawn];
  }, [positions, pendingOrders, spec, quote, editedPosition, edit]);
  const ordersById = useMemo(
    () => Object.fromEntries(pendingOrders.map((order) => [order.orderId, order])),
    [pendingOrders],
  );

  /**
   * The line being dragged, if any, and what it would mean.
   *
   * This is a *preview*. The drawn levels are the server's values and are never
   * moved from here — which is why a rejected modification needs no revert:
   * nothing authoritative was moved to begin with.
   */
  const [drag, setDrag] = useState<DragState | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const linesRef = useRef<Map<string, IPriceLine>>(new Map());
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;

  /**
   * The bid and the ask, each as its own line with its price on the axis, as
   * TradeLocker draws them: the bid in the signal blue, the ask in red. The
   * candles are bid prices — what a sell gets — so without the ask a buy
   * filled above every candle on screen looks like a bad fill, when the gap is
   * the spread. Two lines, moved on every quote rather than redrawn.
   */
  const bidLineRef = useRef<IPriceLine | null>(null);
  const askLineRef = useRef<IPriceLine | null>(null);
  useEffect(() => {
    const series = seriesRef.current;
    if (series === null || quote === undefined) return;
    const line = (price: string, colour: string, title: string) => ({
      price: Number(price),
      color: colour,
      lineWidth: 1 as const,
      lineStyle: LineStyle.Dotted,
      axisLabelVisible: true,
      axisLabelColor: colour,
      axisLabelTextColor: '#ffffff',
      title,
    });
    const bid = line(quote.bid, palette.accent, '');
    const ask = line(quote.ask, palette.down, '');
    if (bidLineRef.current === null) bidLineRef.current = series.createPriceLine(bid);
    else bidLineRef.current.applyOptions(bid);
    if (askLineRef.current === null) askLineRef.current = series.createPriceLine(ask);
    else askLineRef.current.applyOptions(ask);
  }, [quote, palette]);
  useEffect(
    () => () => {
      // Not a stale quote from the last instrument while the next one loads.
      for (const ref of [bidLineRef, askLineRef]) {
        if (ref.current !== null) seriesRef.current?.removePriceLine(ref.current);
        ref.current = null;
      }
    },
    [spec.code],
  );
  const editRef = useRef({ editing, dirty });
  editRef.current = { editing, dirty };
  /** Opens the editor on a position — unless another one has unsaved changes. */
  const openEditor = useCallback(
    (position: PositionRow) => {
      const now = editRef.current;
      if (now.editing !== null && now.dirty && now.editing.positionId !== position.id) return;
      setRefusal(null);
      setEditing((current) =>
        current !== null && current.positionId === position.id
          ? current
          : { positionId: position.id, edit: editFrom(position, spec.pricePrecision) },
      );
    },
    [spec.pricePrecision],
  );

  /**
   * Keep the drawn levels inside the visible price range.
   *
   * A stop drawn off the top or bottom of the chart is a stop the trader can
   * neither see nor grab — and it is precisely the stop they most want to look
   * at, because it is far from the market. The autoscale range is widened to
   * include every level rather than only the bars, so a position's protection
   * is always on screen.
   *
   * The bars' own range is still the floor: this only ever widens.
   */
  useEffect(() => {
    const series = seriesRef.current;
    if (series === null) return;
    const prices = levels.map((level) => Number(level.price)).filter(Number.isFinite);

    series.applyOptions({
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const base = original();
        if (prices.length === 0) return base;
        const candidates = [...prices];
        if (base?.priceRange != null) {
          candidates.push(base.priceRange.minValue, base.priceRange.maxValue);
        }
        return {
          priceRange: { minValue: Math.min(...candidates), maxValue: Math.max(...candidates) },
          ...(base?.margins === undefined ? {} : { margins: base.margins }),
        };
      },
    });
  }, [levels]);

  useEffect(() => {
    const series = seriesRef.current;
    if (series === null) return;

    // Rebuilt wholesale on every change. A price line has no mutable price in
    // this library, and a handful of lines is nothing to redraw — trying to
    // diff them would be more code guarding a smaller cost.
    for (const line of linesRef.current.values()) series.removePriceLine(line);
    linesRef.current.clear();

    for (const level of levels) {
      const position = level.positionId === null ? undefined : byId[level.positionId];
      /**
       * Always the outcome at *this line's own* price.
       *
       * Showing the dragged price's outcome here instead is tempting and wrong:
       * the line would read "TP 4640.98  +$295.90" while 295.90 is what 4647.64
       * would pay. A label whose two halves refer to different prices is how
       * somebody misreads their own risk. The proposed number belongs on the
       * preview, next to the proposed price.
       */
      const outcome =
        position === undefined || level.kind === LevelKind.ENTRY || level.kind === LevelKind.PENDING
          ? null
          : outcomeAt(position, spec, level.price, currency);

      // A position's stop and target carry their words in a tag drawn over
      // the chart (`LevelTags`), so the canvas line keeps only its axis label
      // — the same words twice, one of them in 11px canvas text, is noise.
      const tagged = isTaggedLevel(level);
      linesRef.current.set(
        levelIdentity(level),
        series.createPriceLine({
          price: Number(level.price),
          color: levelColour(level.kind, palette),
          lineWidth: tagged ? 2 : 1,
          lineStyle: level.kind === LevelKind.ENTRY ? LineStyle.Solid : LineStyle.Dashed,
          // A position's entry sits beside the market, so its axis label landed
          // in the same few pixels as the bid and ask and the scale became a
          // stack of overlapping prices. Its chip on the line already names it
          // and its result; the axis keeps the market's own prices readable.
          axisLabelVisible: !(level.kind === LevelKind.ENTRY && level.positionId !== null),
          // A position's entry is named by its chip; its stop and target by
          // their tags — canvas titles of nearby trades would print over each
          // other, so these lines keep only their exact axis price.
          title:
            tagged || (level.kind === LevelKind.ENTRY && level.positionId !== null)
              ? ''
              : outcome === null
                ? level.title
                : `${level.title}  ${signedMoney(outcome, currency)}`,
        }),
      );
    }

    // The preview, drawn beside the real one rather than instead of it, so the
    // trader can see both where the stop is and where they are proposing to put
    // it.
    if (drag !== null && drag.level.kind !== LevelKind.ENTRY) {
      const position = drag.level.positionId === null ? undefined : byId[drag.level.positionId];
      const proposed =
        position === undefined || drag.level.kind === LevelKind.PENDING
          ? null
          : outcomeAt(position, spec, drag.price, currency);
      // With both levels set, what the move does to the trade's shape: the
      // money at risk, the money in view, and their ratio — from the same
      // arithmetic as the line labels, so the three can never disagree.
      const shape =
        position === undefined || drag.level.kind === LevelKind.PENDING
          ? null
          : riskReward(position, spec, drag.level.kind, drag.price, currency);
      // A position's stop or target is described by the drag tag drawn over
      // the chart (`DragTag`); the canvas line keeps only its axis price. A
      // resting order's move keeps its words on the line.
      const described = drag.level.kind !== LevelKind.PENDING && position !== undefined;
      linesRef.current.set(
        'preview',
        series.createPriceLine({
          price: Number(drag.price),
          color:
            drag.error !== null
              ? palette.down
              : drag.level.kind === LevelKind.TAKE_PROFIT
                ? palette.profit
                : drag.level.kind === LevelKind.STOP_LOSS
                  ? palette.stop
                  : palette.pending,
          lineWidth: 2,
          lineStyle: LineStyle.LargeDashed,
          axisLabelVisible: true,
          title: described
            ? ''
            : drag.error !== null
              ? drag.error
              : [
                  `→ ${drag.price}`,
                  proposed === null ? null : signedMoney(proposed, currency),
                  shape === null ? null : `R:R ${shape.ratio}`,
                ]
                  .filter((part) => part !== null)
                  .join('  '),
        }),
      );
    }

    // Sent and not yet answered: where it was dropped, marked as waiting.
    if (pending !== null) {
      linesRef.current.set(
        'pending',
        series.createPriceLine({
          price: Number(pending.price),
          color: palette.pending,
          lineWidth: 2,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title:
            `… ${pending.level.kind === LevelKind.TAKE_PROFIT ? 'TP' : pending.level.kind === LevelKind.STOP_LOSS ? 'SL' : ''} ${pending.price}`.replace(
              '  ',
              ' ',
            ),
        }),
      );
    }

    return () => {
      // The chart itself may already be gone: leaving for Bitycle's, or the page.
      // Touching a removed chart's series makes it paint on a disposed canvas.
      if (seriesRef.current === series) {
        for (const line of linesRef.current.values()) series.removePriceLine(line);
      }
      linesRef.current.clear();
    };
  }, [levels, drag, pending, byId, spec, currency, palette]);

  /**
   * Which level, if any, is under the pointer.
   *
   * Within a few pixels rather than exactly on the line: a 1px hit target is
   * unusable, and a stop that is hard to grab is a stop that gets left where it
   * is.
   */
  /**
   * Is the thing this line describes still there?
   *
   * A position closed by a stop-out, or an order that just filled, leaves its
   * line on screen for the instant between the server acting and the query
   * refetching. Grabbing it in that instant would send a modification for
   * something that no longer exists.
   */
  /**
   * Sends a level — dropped by a drag, or placed from a position's panel.
   *
   * The round trip. Nothing confirmed moves until the server says so: the
   * sent value is drawn as waiting, on success the server's own value
   * arrives through the position query and the `position.updated` frame, and
   * on refusal the waiting line goes and the confirmed one is where it always
   * was — with the server's reason on screen.
   */
  const submitLevel = useCallback(
    (level: ChartLevel, price: string) => {
      const key = levelIdentity(level);
      const sent =
        level.kind === LevelKind.PENDING
          ? level.orderId === null
            ? null
            : commands.movePendingOrder(level.orderId, price)
          : level.positionId === null
            ? null
            : commands.modifyPositionLevel(level.positionId, level.kind, price);
      if (sent === null) return;
      setRefusal(null);
      setPending({ key, level, price });
      sent
        .catch((error: unknown) => {
          playTradeSound('order_rejected', `level-refused:${key}:${Date.now()}`);
          setRefusal(outcome(error, t('chart.refused')));
        })
        .finally(() => setPending(null));
    },
    [commands, t, outcome],
  );

  const hasTarget = useCallback(
    (level: ChartLevel): boolean =>
      level.kind === LevelKind.PENDING
        ? level.orderId !== null && ordersById[level.orderId] !== undefined
        : level.positionId !== null && byId[level.positionId] !== undefined,
    [byId, ordersById],
  );

  const levelUnder = useCallback(
    (offsetY: number, radius: number = GRAB_RADIUS_PX): ChartLevel | null => {
      const series = seriesRef.current;
      if (series === null) return null;
      let nearest: { level: ChartLevel; distance: number } | null = null;
      for (const level of levels) {
        if (!level.draggable) continue;
        const y = series.priceToCoordinate(Number(level.price));
        if (y === null) continue;
        const distance = Math.abs(y - offsetY);
        if (distance <= radius && (nearest === null || distance < nearest.distance)) {
          nearest = { level, distance };
        }
      }
      return nearest?.level ?? null;
    },
    [levels],
  );

  /** The position whose entry line is under the pointer, if any. */
  const entryUnder = useCallback(
    (offsetY: number, radius: number = GRAB_RADIUS_PX): PositionRow | null => {
      const series = seriesRef.current;
      if (series === null) return null;
      let nearest: { position: PositionRow; distance: number } | null = null;
      for (const level of levels) {
        if (level.kind !== LevelKind.ENTRY || level.positionId === null) continue;
        const position = byId[level.positionId];
        const y = series.priceToCoordinate(Number(level.price));
        if (position === undefined || y === null) continue;
        const distance = Math.abs(y - offsetY);
        if (distance <= radius && (nearest === null || distance < nearest.distance)) {
          nearest = { position, distance };
        }
      }
      return nearest?.position ?? null;
    },
    [levels, byId],
  );

  /** Set by the pointer handling below, for a chip to start the same drag from itself. */
  const entryDragRef = useRef<((position: PositionRow, event: React.PointerEvent) => void) | null>(
    null,
  );

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;

    /**
     * Where the pointer is, measured against the chart container.
     *
     * Deliberately not `event.offsetY`, which is relative to whatever element
     * the pointer happens to be over — and the library draws several canvases
     * inside this container. The price scale is one of them, so `offsetY` would
     * silently change origin as the cursor crossed into it and the level under
     * the pointer would be computed from a different zero.
     */
    const yIn = (event: PointerEvent): number =>
      event.clientY - container.getBoundingClientRect().top;

    const priceAt = (y: number): number | null => {
      const value = seriesRef.current?.coordinateToPrice(y);
      return value === null || value === undefined ? null : Number(value);
    };

    /**
     * A press on a position's entry line — or on its chip — and a drag from it
     * sets a level, as TradeLocker and MetaTrader do: toward a loss sets the
     * stop, toward a profit the target (`kindFromEntryDrag`). A press that
     * does not move is a tap, and opens the position's editor as before.
     */
    const beginEntryDrag = (position: PositionRow, clientY: number, pointerId: number) => {
      container.setPointerCapture(pointerId);
      chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
      setRefusal(null);
      setDrag({
        key: `from-entry:${position.id}`,
        level: {
          positionId: position.id,
          orderId: null,
          kind: LevelKind.ENTRY,
          price: position.entryPrice,
          draggable: true,
          trailing: false,
          title: '',
        },
        price: position.entryPrice,
        error: null,
        fromEntry: { startY: clientY - container.getBoundingClientRect().top, moved: false },
      });
    };
    entryDragRef.current = (position, event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      beginEntryDrag(position, event.clientY, event.pointerId);
    };

    const onPointerDown = (event: PointerEvent) => {
      // A fingertip is not a cursor: a line six pixels tall is a target a
      // finger mostly misses, and a missed grab pans the chart instead.
      const radius = event.pointerType === 'touch' ? TOUCH_GRAB_RADIUS_PX : GRAB_RADIUS_PX;
      const level = levelUnder(yIn(event), radius);
      if (level === null) {
        const position = entryUnder(yIn(event), radius);
        if (position !== undefined && position !== null) {
          // Stops the chart panning under the press, as for a level.
          event.preventDefault();
          event.stopPropagation();
          beginEntryDrag(position, event.clientY, event.pointerId);
          return;
        }
        // A tap anywhere else closes an editor with nothing unsaved in it.
        if (editRef.current.editing !== null && !editRef.current.dirty) setEditing(null);
        return;
      }
      // The row behind the line has to still exist. A line whose position or
      // order has just closed is a line about to disappear, and dragging it
      // would send a modification for something that is gone.
      if (!hasTarget(level)) return;

      // Stops the chart panning under the drag; without this the price scale
      // moves with the cursor and the level appears not to follow it.
      event.preventDefault();
      event.stopPropagation();
      container.setPointerCapture(event.pointerId);
      chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
      setRefusal(null);
      setDrag({ key: levelIdentity(level), level, price: level.price, error: null });
    };

    const onPointerMove = (event: PointerEvent) => {
      const current = dragRef.current;
      if (current === null) {
        const y = yIn(event);
        container.style.cursor =
          levelUnder(y) === null && entryUnder(y) === null ? '' : 'ns-resize';
        return;
      }
      const raw = priceAt(yIn(event));
      if (raw === null) return;

      if (current.fromEntry !== undefined) {
        const moved =
          current.fromEntry.moved ||
          Math.abs(yIn(event) - current.fromEntry.startY) >= ENTRY_DRAG_THRESHOLD_PX;
        if (!moved) return;
        const position =
          current.level.positionId === null ? undefined : byId[current.level.positionId];
        if (position === undefined) return;
        const kind = kindFromEntryDrag(position.side, position.entryPrice, raw);
        const fromEntry = { ...current.fromEntry, moved: true };
        if (kind === null) {
          setDrag({
            ...current,
            fromEntry,
            level: { ...current.level, kind: LevelKind.ENTRY },
            price: position.entryPrice,
            error: null,
          });
          return;
        }
        const outcome = priceFromDrag(
          spec,
          position,
          kind,
          raw,
          quote?.bid ?? position.currentPrice,
        );
        setDrag({
          ...current,
          fromEntry,
          key: levelIdentity({ ...current.level, kind }),
          level: { ...current.level, kind, title: kind === LevelKind.STOP_LOSS ? 'SL' : 'TP' },
          price: outcome.price,
          error: outcome.error,
        });
        return;
      }

      if (current.level.kind === LevelKind.PENDING) {
        const order =
          current.level.orderId === null ? undefined : ordersById[current.level.orderId];
        if (order === undefined) return;
        const moved = priceFromPendingDrag(spec, order, raw, quote);
        setDrag({ ...current, price: moved.price, error: moved.error });
        return;
      }

      const position =
        current.level.positionId === null ? undefined : byId[current.level.positionId];
      if (position === undefined) return;
      const outcome = priceFromDrag(
        spec,
        position,
        current.level.kind,
        raw,
        quote?.bid ?? position.currentPrice,
      );
      setDrag({ ...current, price: outcome.price, error: outcome.error });
    };

    const endDrag = (event: PointerEvent) => {
      const current = dragRef.current;
      chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
      if (container.hasPointerCapture(event.pointerId)) {
        container.releasePointerCapture(event.pointerId);
      }
      if (current === null) return;
      setDrag(null);

      if (current.fromEntry !== undefined) {
        const position =
          current.level.positionId === null ? undefined : byId[current.level.positionId];
        if (position === undefined) return;
        // A tap: the editor, as a tap on the line always opened it.
        if (!current.fromEntry.moved) {
          openEditor(position);
          return;
        }
        // Let go back on the entry: nothing to set.
        if (current.level.kind === LevelKind.ENTRY) return;
      }

      if (current.error !== null) {
        setRefusal(current.error);
        return;
      }
      // Unmoved is nothing to send — a draft too: a tap that lands on its
      // line is not a decision to place it there. Its panel button is.
      if (current.price === current.level.price && current.fromEntry === undefined) return;

      // A line of the position being edited moves the editor's field, not
      // the position: Save sends it, with the other field, in one request.
      const open = editRef.current.editing;
      if (
        open !== null &&
        current.level.positionId === open.positionId &&
        (current.level.kind === LevelKind.STOP_LOSS || current.level.kind === LevelKind.TAKE_PROFIT)
      ) {
        const field = current.level.kind === LevelKind.STOP_LOSS ? 'stopLoss' : 'takeProfit';
        setEditing({ ...open, edit: { ...open.edit, [field]: current.price } });
        return;
      }

      submitLevel(current.level, current.price);
    };

    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', endDrag);
    container.addEventListener('pointercancel', endDrag);
    return () => {
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', endDrag);
      container.removeEventListener('pointercancel', endDrag);
    };
  }, [
    levelUnder,
    entryUnder,
    hasTarget,
    byId,
    ordersById,
    spec,
    quote,
    submitLevel,
    levels,
    openEditor,
  ]);

  /**
   * The drawing tools' own pointer handling.
   *
   * Listened for in the capture phase, so it hears a press before the
   * library's canvas and the level drag above do: with a tool in hand, a
   * press places a point and goes no further — the chart does not pan under
   * it and no stop line is grabbed. With the crosshair, a press on a drawing
   * selects it, and anything else carries on to the chart as before.
   */
  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    const local = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    /** Inside the main pane's plot: not the price axis, not the RSI pane, not the time axis. */
    const inPlot = (x: number, y: number) => {
      const chart = chartRef.current;
      if (chart === null) return false;
      const height = chart.panes()[0]?.getHeight() ?? 0;
      const width = container.clientWidth - chart.priceScale('right').width();
      return x >= 0 && x <= width && y >= 0 && y <= height;
    };
    let frame = 0;

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const primitive = primitiveRef.current;
      if (primitive === null) return;
      const { x, y } = local(event);
      if (!inPlot(x, y)) return;
      const { tool: current, draft: pending } = drawState.current;

      if (current === 'cursor') {
        const hit = primitive.hit(x, y);
        if (hit !== null && levelUnder(y) === null) {
          setSelected(hit);
          event.stopPropagation();
          event.preventDefault();
        } else {
          setSelected(null);
        }
        return;
      }

      event.stopPropagation();
      event.preventDefault();
      const point = primitive.pointAt(x, y);
      if (point === null) return;

      if (current === 'measure') {
        if (measuring.current) {
          measuring.current = false;
          setMeasure((now) => (now === null ? now : { ...now, b: point }));
        } else {
          measuring.current = true;
          setMeasure({ a: point, b: point });
        }
        return;
      }

      const drawingTool = current as DrawingTool;
      if (ONE_POINT_TOOLS.includes(drawingTool)) {
        const id = crypto.randomUUID();
        onDrawingsChange([
          ...drawState.current.drawings,
          { id, tool: drawingTool, a: point, b: point },
        ]);
        setSelected(id);
        onToolDone();
        return;
      }
      if (pending === null) {
        setDraft({ id: crypto.randomUUID(), tool: drawingTool, a: point, b: point });
        return;
      }
      const done = { ...pending, b: point };
      onDrawingsChange([...drawState.current.drawings, done]);
      setDraft(null);
      setSelected(done.id);
      onToolDone();
    };

    const onMove = (event: PointerEvent) => {
      const { tool: current, draft: pending } = drawState.current;
      if (current === 'cursor') return;
      if (pending === null && !measuring.current) return;
      const { x, y } = local(event);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const point = primitiveRef.current?.pointAt(x, y) ?? null;
        if (point === null) return;
        if (measuring.current) setMeasure((now) => (now === null ? now : { ...now, b: point }));
        else setDraft((now) => (now === null ? now : { ...now, b: point }));
      });
    };

    // A drag of the price axis turns autoscale off; the foot bar's switch says so.
    const onUp = () => {
      const chart = chartRef.current;
      if (chart !== null) onAutoScaleRef.current(chart.priceScale('right').options().autoScale);
    };

    container.addEventListener('pointerdown', onDown, { capture: true });
    container.addEventListener('pointermove', onMove, { capture: true });
    container.addEventListener('pointerup', onUp);
    return () => {
      cancelAnimationFrame(frame);
      container.removeEventListener('pointerdown', onDown, { capture: true });
      container.removeEventListener('pointermove', onMove, { capture: true });
      container.removeEventListener('pointerup', onUp);
    };
  }, [levelUnder, onDrawingsChange, onToolDone]);

  const selectedDrawing =
    selected === null ? undefined : drawings.find((drawing) => drawing.id === selected);

  return (
    <div className="relative h-full w-full">
      <div
        ref={containerRef}
        className={cn('h-full w-full touch-none', tool === 'cursor' ? null : 'cursor-crosshair')}
        data-tool={tool}
      />
      {legend ? (
        <ChartLegend
          code={spec.code}
          description={markFor(spec.code).label}
          timeframe={timeframe}
          bar={legendData.bar}
          studies={legendData.studies}
        />
      ) : null}
      {selectedDrawing === undefined ? null : (
        <div
          className="tp-menu-in tp-float absolute bottom-8 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-terminal-border bg-terminal-surface py-1 pe-1 ps-3 text-caption"
          data-testid="drawing-selected"
        >
          <span className="text-terminal-text">{t(DRAWING_LABEL[selectedDrawing.tool])}</span>
          <button
            type="button"
            onClick={removeSelected}
            className="tp-ctl-sm ms-1 text-terminal-short transition-colors hover:bg-terminal-short/10"
            title={t('chart.deleteDrawingKey')}
          >
            {t('chart.deleteDrawing')}
          </button>
          <button
            type="button"
            onClick={() => setSelected(null)}
            aria-label={t('wallet.cancel')}
            className="tp-ctl-sm tp-ctl-icon text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-text"
          >
            ×
          </button>
        </div>
      )}
      <LevelTags
        chartRef={chartRef}
        seriesRef={seriesRef}
        levels={levels}
        positions={byId}
        spec={spec}
        currency={currency}
        revision={bars}
      />
      <PositionChips
        chartRef={chartRef}
        seriesRef={seriesRef}
        positions={onThisChart}
        accountId={accountId}
        currency={currency}
        revision={bars}
        editingId={editedPosition?.id ?? null}
        onOpen={openEditor}
        onAnchor={setAnchor}
        onDragStart={(position, event) => entryDragRef.current?.(position, event)}
      />
      {drag !== null &&
      drag.level.positionId !== null &&
      (drag.level.kind === LevelKind.STOP_LOSS || drag.level.kind === LevelKind.TAKE_PROFIT) ? (
        <DragTag
          chartRef={chartRef}
          seriesRef={seriesRef}
          drag={drag}
          position={byId[drag.level.positionId]}
          spec={spec}
          currency={currency}
        />
      ) : null}
      <TradeEffectsLayer
        chartRef={chartRef}
        seriesRef={seriesRef}
        symbol={spec.code}
        currency={currency}
      />
      {editedPosition === undefined || edit === null ? null : (
        <LevelEditor
          key={editedPosition.id}
          position={editedPosition}
          spec={spec}
          edit={edit}
          dirty={dirty}
          reference={quote?.bid ?? editedPosition.currentPrice}
          accountId={accountId}
          currency={currency}
          anchor={anchor}
          onChange={(next) => setEditing({ positionId: editedPosition.id, edit: next })}
          onDone={() => setEditing(null)}
        />
      )}
      {refusal === null ? null : (
        <button
          type="button"
          onClick={() => setRefusal(null)}
          className="absolute left-1/2 top-2 z-10 -translate-x-1/2 tp-ctl-sm border border-terminal-short/50 bg-terminal-surface text-terminal-short"
        >
          {refusal} — {t('pos.dismiss')}
        </button>
      )}
    </div>
  );
}

/**
 * What a drag on the chart is proposing, said where the pointer is: the
 * level and its price, what the position would make or lose there, and the
 * reward-to-risk once both levels are set — over a band from the entry to
 * the level in its own colour, red for a stop, green for a target. A level
 * the engine would refuse says why instead, in red, and is not sent.
 *
 * The same arithmetic as the line labels (`outcomeAt`, `riskReward`), so the
 * tag and the line can never disagree. Pointer events pass through.
 */
function DragTag({
  chartRef,
  seriesRef,
  drag,
  position,
  spec,
  currency,
}: {
  chartRef: React.RefObject<IChartApi | null>;
  seriesRef: React.RefObject<ISeriesApi<'Candlestick'> | null>;
  drag: DragState;
  position: PositionRow | undefined;
  spec: SymbolRow;
  currency: string;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const series = seriesRef.current;
  const chart = chartRef.current;
  if (series === null || chart === null || position === undefined) return null;
  const y = series.priceToCoordinate(Number(drag.price));
  if (y === null) return null;
  const entryY = series.priceToCoordinate(Number(position.entryPrice));
  const scale = chart.priceScale('right').width();
  const target = drag.level.kind === LevelKind.TAKE_PROFIT;
  const refused = drag.error !== null;
  const outcome = refused ? null : outcomeAt(position, spec, drag.price, currency);
  const shape = refused ? null : riskReward(position, spec, drag.level.kind, drag.price, currency);
  const left = tagLeft(layerRef.current, y);
  // Two layers: the band under the floating quick-trade box (z-20), the tag
  // over it — a proposal the trader cannot read is not one they can judge.
  return (
    <>
      {entryY === null ? null : (
        <div aria-hidden className="pointer-events-none absolute inset-0 z-[15] overflow-hidden">
          <div
            className={cn(
              'tp-zone-in absolute left-0 border-y border-dashed',
              refused
                ? 'border-terminal-short/40 bg-terminal-short/5'
                : target
                  ? 'border-terminal-profit/40 bg-terminal-profit/10'
                  : 'border-terminal-short/40 bg-terminal-short/10',
            )}
            style={{ top: Math.min(y, entryY), height: Math.abs(y - entryY), right: scale }}
          />
        </div>
      )}
      <div
        ref={layerRef}
        aria-hidden
        className="pointer-events-none absolute inset-0 z-[26] overflow-hidden"
        data-testid="drag-tag"
        data-kind={drag.level.kind}
      >
        <div
          className={cn(
            'tp-float absolute flex max-w-[calc(100%-6rem)] items-center gap-1.5 whitespace-nowrap rounded-full py-1 pe-1 ps-1.5 text-caption font-semibold text-terminal-bg',
            refused ? 'bg-terminal-short' : target ? 'bg-terminal-profit' : 'bg-terminal-short',
          )}
          style={{ top: y, left, transform: 'translateY(-50%)' }}
        >
          <LevelGlyph kind={drag.level.kind} />
          <span className={cn('min-w-0 truncate', refused ? 'pe-2' : 'numeric')}>
            {refused ? drag.error : `${target ? 'TP' : 'SL'} ${drag.price}`}
          </span>
          {outcome === null ? null : (
            <span className="numeric rounded-full bg-terminal-text/15 px-2 py-0.5">
              {signedMoney(outcome, currency)}
            </span>
          )}
          {shape === null ? null : (
            <span className="numeric rounded-full bg-terminal-text/15 px-2 py-0.5">
              R:R {shape.ratio}
            </span>
          )}
        </div>
      </div>
    </>
  );
}

/** A stop's shield or a target's bullseye, in a small disc on its tag. */
function LevelGlyph({ kind }: { kind: LevelKind }) {
  return (
    <span
      aria-hidden
      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-terminal-bg/25"
    >
      <svg
        viewBox="0 0 12 12"
        className="h-2.5 w-2.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {kind === LevelKind.TAKE_PROFIT ? (
          <>
            <circle cx="6" cy="6" r="4.2" />
            <circle cx="6" cy="6" r="1.4" fill="currentColor" stroke="none" />
          </>
        ) : (
          <path d="M6 1.3 10 3v3c0 2.4-1.7 4-4 4.7C3.7 10 2 8.4 2 6V3Z" />
        )}
      </svg>
    </span>
  );
}

/** A position chip's place on the chart: its centre line, and its gap from the right edge. */
interface ChipAnchor {
  y: number;
  right: number;
}

interface DragState {
  key: string;
  level: ChartLevel;
  price: string;
  error: string | null;
  /**
   * Set for a drag that began on a position's entry line (or its chip): the
   * level it sets is decided by which side of the entry the pointer is on,
   * and a press that never moves is a tap, which opens the editor instead.
   */
  fromEntry?: { startY: number; moved: boolean };
}

/** A press on the entry line becomes a drag past this many pixels; less is a tap. */
const ENTRY_DRAG_THRESHOLD_PX = 4;

/** Within this many pixels counts as grabbing the line. A 1px target is unusable. */
const GRAB_RADIUS_PX = 6;
/** The same, for a finger — about the 44pt minimum touch target, halved. */
const TOUCH_GRAB_RADIUS_PX = 20;

/**
 * Prices become JS numbers here, at the rendering boundary and nowhere else.
 *
 * A chart coordinate is not money: it cannot flow back into an order, and the
 * decimal string it came from is still what any request would carry. The time
 * axis takes seconds, while every bar on the wire is in milliseconds.
 */
function toCandlestickData(bar: ChartBar): CandlestickData<UTCTimestamp> {
  return {
    time: Math.floor(bar.time / 1000) as UTCTimestamp,
    open: Number(bar.open),
    high: Number(bar.high),
    low: Number(bar.low),
    close: Number(bar.close),
  };
}

/** The chart's frame in the theme's colours: TradingView's spacing and type. */
function chartOptions(palette: ChartPalette) {
  return {
    layout: {
      background: { color: 'transparent' },
      textColor: palette.text,
      fontFamily: "'Barlow Semi Condensed', 'Inter Variable', ui-sans-serif, sans-serif",
      fontSize: 12,
      attributionLogo: false,
      panes: {
        separatorColor: palette.border,
        separatorHoverColor: withAlpha(palette.accent, 0.25),
        enableResize: true,
      },
    },
    grid: {
      vertLines: { color: palette.grid },
      horzLines: { color: palette.grid },
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: {
        color: withAlpha(palette.text, 0.7),
        width: 1 as const,
        style: LineStyle.Dashed,
        labelBackgroundColor: palette.ink,
      },
      horzLine: {
        color: withAlpha(palette.text, 0.7),
        width: 1 as const,
        style: LineStyle.Dashed,
        labelBackgroundColor: palette.ink,
      },
    },
    rightPriceScale: { borderColor: palette.border, scaleMargins: { top: 0.1, bottom: 0.08 } },
    timeScale: {
      borderColor: palette.border,
      // Intraday bars are meaningless without the time of day on the axis.
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 6,
    },
    autoSize: true,
  };
}

/** The candles' colours — or none, when another chart type is drawn over them. */
function candleColours(palette: ChartPalette, visible: boolean) {
  const none = 'rgba(0, 0, 0, 0)';
  return {
    upColor: visible ? palette.up : none,
    downColor: visible ? palette.down : none,
    wickUpColor: visible ? palette.up : none,
    wickDownColor: visible ? palette.down : none,
  };
}

function applyAltColours(
  series: ISeriesApi<SeriesType> | null,
  type: ChartWorkspace['chartType'],
  palette: ChartPalette,
): void {
  if (series === null) return;
  if (type === 'bars') series.applyOptions({ upColor: palette.up, downColor: palette.down });
  else if (type === 'line') series.applyOptions({ color: palette.accent });
  else if (type === 'area') {
    series.applyOptions({
      lineColor: palette.accent,
      topColor: withAlpha(palette.accent, 0.28),
      bottomColor: withAlpha(palette.accent, 0.02),
    });
  }
}

/** 1234567 → "1.23M": a volume read at a glance. Display only. */
function compactVolume(volume: string | null | undefined): string {
  const value = Number(volume);
  if (volume === null || volume === undefined || !Number.isFinite(value)) return '—';
  const units: Array<[number, string]> = [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  for (const [size, unit] of units) {
    if (Math.abs(value) >= size) return `${(value / size).toFixed(2)}${unit}`;
  }
  return value.toFixed(value % 1 === 0 ? 0 : 2);
}

const DRAWING_LABEL: Readonly<Record<DrawingTool, MessageKey>> = {
  trend: 'chart.tool.trend',
  ray: 'chart.tool.ray',
  hline: 'chart.tool.hline',
  vline: 'chart.tool.vline',
  rect: 'chart.tool.rect',
  fib: 'chart.tool.fib',
};

/** A position's stop or target: drawn with a tag and a zone, not canvas text. */
function isTaggedLevel(level: ChartLevel): boolean {
  return (
    level.positionId !== null &&
    (level.kind === LevelKind.STOP_LOSS || level.kind === LevelKind.TAKE_PROFIT)
  );
}

/**
 * A position's stop and target, made readable at a glance: a tag on each line
 * naming the level and what the position would make or lose there — red for
 * the stop, blue for the target — and a faint band from the entry to each, so
 * the room the trade has on either side is a shape rather than arithmetic.
 *
 * Nothing here can be pressed. The tags and bands let every pointer through
 * to the chart below, so a line is dragged exactly as before; this layer only
 * describes what the server says the levels are. The money is the same
 * `outcomeAt` arithmetic the drag preview uses, so the two never disagree.
 */
function LevelTags({
  chartRef,
  seriesRef,
  levels,
  positions,
  spec,
  currency,
  revision,
}: {
  chartRef: React.RefObject<IChartApi | null>;
  seriesRef: React.RefObject<ISeriesApi<'Candlestick'> | null>;
  levels: readonly ChartLevel[];
  positions: Readonly<Record<string, PositionRow>>;
  spec: SymbolRow;
  currency: string;
  /** Changes when the bars do, so the tags follow the rescaled axis. */
  revision: unknown;
}) {
  const tagged = useMemo(() => levels.filter(isTaggedLevel), [levels]);
  const numbers = useMemo(() => positionNumbers(Object.values(positions)), [positions]);
  /** Bands only for a lone trade: several overlapping bands say nothing. */
  const banded = Object.keys(numbers).length === 0;
  const [places, setPlaces] = useState<{
    y: Record<string, number | null>;
    x: Record<string, number>;
    scale: number;
  }>({ y: {}, x: {}, scale: 0 });
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (series === null || chart === null) return;
    const place = () => {
      const y: Record<string, number | null> = {};
      for (const level of tagged) {
        y[levelIdentity(level)] = series.priceToCoordinate(Number(level.price));
        const position = level.positionId === null ? undefined : positions[level.positionId];
        if (position !== undefined) {
          y[`entry:${position.id}`] = series.priceToCoordinate(Number(position.entryPrice));
        }
      }
      // The tags spread apart where lines are close; the lines stay exact.
      const tags: Record<string, number | null> = {};
      for (const level of tagged) tags[levelIdentity(level)] = y[levelIdentity(level)] ?? null;
      const stacked = stackChips(tags, TAG_GAP_PX);
      const x: Record<string, number> = {};
      for (const [id, at] of Object.entries(stacked)) {
        y[`tag:${id}`] = at;
        if (at !== null) x[id] = tagLeft(layerRef.current, at);
      }
      const next = { y, x, scale: chart.priceScale('right').width() };
      setPlaces((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    const frame = requestAnimationFrame(place);
    const afterData = () => requestAnimationFrame(place);
    series.subscribeDataChanged(afterData);
    chart.timeScale().subscribeVisibleLogicalRangeChange(place);
    chart.subscribeCrosshairMove(place);
    return () => {
      cancelAnimationFrame(frame);
      series.unsubscribeDataChanged(afterData);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(place);
      chart.unsubscribeCrosshairMove(place);
    };
  }, [chartRef, seriesRef, tagged, positions, revision]);

  if (tagged.length === 0) return null;
  const rows = tagged.flatMap((level) => {
    const id = levelIdentity(level);
    const y = places.y[id];
    if (y === null || y === undefined) return [];
    const position = level.positionId === null ? undefined : positions[level.positionId];
    const entryY = position === undefined ? undefined : places.y[`entry:${position.id}`];
    const outcome =
      position === undefined ? null : outcomeAt(position, spec, level.price, currency);
    const left = places.x[id] ?? TAG_LEFT_PX;
    return [{ id, level, y, at: places.y[`tag:${id}`] ?? y, left, entryY, outcome }];
  });
  // Two layers, as for a drag: the bands under the floating quick-trade box,
  // the tags over it — a stop the trader has set is never hidden behind it.
  return (
    <>
      {banded ? (
        <div aria-hidden className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
          {rows.map(({ id, level, y, entryY }) =>
            entryY === null || entryY === undefined ? null : (
              <div
                key={id}
                className={cn(
                  'absolute left-0',
                  level.kind === LevelKind.TAKE_PROFIT
                    ? 'bg-terminal-profit/[0.07]'
                    : 'bg-terminal-short/[0.07]',
                )}
                style={{
                  top: Math.min(y, entryY),
                  height: Math.abs(y - entryY),
                  right: places.scale,
                }}
              />
            ),
          )}
        </div>
      ) : null}
      <div
        ref={layerRef}
        aria-hidden
        className="pointer-events-none absolute inset-0 z-[21] overflow-hidden"
        data-testid="level-tags"
      >
        {rows.map(({ id, level, y, at, left, outcome }) => {
          const target = level.kind === LevelKind.TAKE_PROFIT;
          return (
            <Fragment key={id}>
              {Math.abs(at - y) < 1 ? null : (
                <div
                  className={cn(
                    'absolute w-px',
                    target ? 'bg-terminal-profit' : 'bg-terminal-short',
                  )}
                  style={{ top: Math.min(y, at), height: Math.abs(at - y), left }}
                />
              )}
              <div
                className={cn(
                  'tp-chip-in absolute flex items-center gap-1.5 whitespace-nowrap rounded-full py-0.5 pe-1 ps-1 text-caption font-semibold text-terminal-bg',
                  target
                    ? 'bg-terminal-profit shadow-[0_6px_16px_-6px_var(--color-terminal-profit)]'
                    : 'bg-terminal-short shadow-[0_6px_16px_-6px_var(--color-terminal-short)]',
                  level.draft === true && 'opacity-70 ring-1 ring-terminal-text/40',
                )}
                style={{ top: at, left, transform: 'translateY(-50%)' }}
                data-testid="level-tag"
                data-kind={level.kind}
              >
                <LevelGlyph kind={level.kind} />
                <span className="numeric">
                  {level.positionId !== null && numbers[level.positionId] !== undefined
                    ? `#${numbers[level.positionId]} `
                    : ''}
                  {level.title}
                </span>
                {outcome === null ? null : (
                  <span className="numeric rounded-full bg-terminal-text/15 px-1.5">
                    {signedMoney(outcome, currency)}
                  </span>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>
    </>
  );
}

/**
 * Each open position on the chart, at its entry: its size and what it is
 * making now. Tapping it opens the position's editor; × closes it, after
 * asking — a cross beside a moving price is the easiest thing on the screen
 * to hit by accident.
 *
 * Drawn over the chart in HTML rather than inside it, so the buttons are real
 * buttons (focusable, named, announced). Placed from the chart's own price
 * coordinate whenever the scale moves, and spread apart when two would
 * overlap. The figure is the server's, from the socket.
 */
function PositionChips({
  chartRef,
  seriesRef,
  positions,
  accountId,
  currency,
  revision,
  editingId,
  onOpen,
  onAnchor,
  onDragStart,
}: {
  /** Where the edited position's chip sits, for the editor to open beside it. */
  onAnchor: (anchor: ChipAnchor | null) => void;
  /** A press on the chip: the start of a drag that sets a level, or a tap. */
  onDragStart: (position: PositionRow, event: React.PointerEvent) => void;
  /** Changes when the bars do, so the chips follow the rescaled axis. */
  revision: unknown;
  chartRef: React.RefObject<IChartApi | null>;
  seriesRef: React.RefObject<ISeriesApi<'Candlestick'> | null>;
  positions: readonly PositionRow[];
  accountId: string | null;
  currency: string;
  /** The position open in the editor, drawn as selected. */
  editingId: string | null;
  onOpen: (position: PositionRow) => void;
}) {
  const t = useT();
  const pnl = useRealtime((state) => state.pnl);
  const [places, setPlaces] = useState<Record<string, number | null>>({});
  const [asking, setAsking] = useState<string | null>(null);
  const [scale, setScale] = useState(0);
  const closer = useCloser(accountId, t);
  const numbers = useMemo(() => positionNumbers(positions), [positions]);
  /** Each entry's exact height, for the leader of a chip moved off it. */
  const [exact, setExact] = useState<Record<string, number | null>>({});

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (series === null || chart === null) return;
    const place = () => {
      const raw: Record<string, number | null> = {};
      for (const position of positions) {
        raw[position.id] = series.priceToCoordinate(Number(position.entryPrice));
      }
      const next = stackChips(raw, CHIP_GAP_PX);
      setPlaces((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
      setExact((now) => (JSON.stringify(now) === JSON.stringify(raw) ? now : raw));
      setScale(chart.priceScale('right').width());
    };
    const frame = requestAnimationFrame(place);
    /*
     * And when the series gets its bars. A chart mounted again — the phone's
     * Chart tab, opened a second time — has no price scale until its data is
     * set, and nothing else moves until the next bar, so the chips stayed
     * hidden. Placed after that frame is drawn, when the scale is the new one.
     */
    const afterData = () => requestAnimationFrame(place);
    series.subscribeDataChanged(afterData);
    chart.timeScale().subscribeVisibleLogicalRangeChange(place);
    chart.subscribeCrosshairMove(place);
    return () => {
      cancelAnimationFrame(frame);
      series.unsubscribeDataChanged(afterData);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(place);
      chart.unsubscribeCrosshairMove(place);
    };
  }, [chartRef, seriesRef, positions, revision]);

  const editingY = editingId === null ? null : (places[editingId] ?? null);
  useEffect(() => {
    onAnchor(editingY === null ? null : { y: editingY, right: scale + 8 });
  }, [editingY, scale, onAnchor]);

  return (
    <div
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
      data-testid="position-chips"
    >
      {positions.map((position) => {
        const y = places[position.id];
        if (y === null || y === undefined) return null;
        const floating = pnl[position.id]?.floatingPnl ?? null;
        const confirming = asking === position.id;
        const waiting = closer.closing.has(position.id);
        const at = exact[position.id];
        return (
          <Fragment key={position.id}>
            {at === null || at === undefined || Math.abs(at - y) < 1 ? null : (
              // The chip moved off its line to stay readable; this joins them.
              <div
                className={cn(
                  'absolute w-px',
                  position.side === 'BUY' ? 'bg-terminal-long' : 'bg-terminal-short',
                )}
                style={{ top: Math.min(at, y), height: Math.abs(at - y), right: scale + 4 }}
              />
            )}
            <div
              className={cn(
                'tp-chip-in pointer-events-auto absolute flex items-stretch rounded-full border bg-terminal-surface text-caption shadow-md transition-shadow duration-200 hover:shadow-lg',
                editingId === position.id
                  ? 'border-terminal-accent ring-2 ring-terminal-accent/25'
                  : 'border-terminal-border',
              )}
              style={{ top: y, right: scale + 8, transform: 'translateY(-50%)' }}
              data-testid="position-chip"
              data-position-id={position.id}
            >
              <button
                type="button"
                className="flex cursor-grab touch-none items-stretch rounded-s-full active:cursor-grabbing"
                aria-expanded={editingId === position.id}
                title={t('chart.dragHint')}
                onPointerDown={(event) => onDragStart(position, event)}
                onClick={() => onOpen(position)}
                data-testid="position-chip-toggle"
              >
                <span
                  className={cn(
                    'numeric flex items-center gap-1 rounded-s-full py-1 pe-2 ps-2.5 font-bold text-terminal-bg',
                    position.side === 'BUY' ? 'bg-terminal-long' : 'bg-terminal-short',
                  )}
                >
                  <svg aria-hidden viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="currentColor">
                    <path d={position.side === 'BUY' ? 'M5 1.5 9 8H1Z' : 'M5 8.5 1 2h8Z'} />
                  </svg>
                  {numbers[position.id] === undefined ? '' : `#${numbers[position.id]} `}
                  {position.volume}
                </span>
                <span
                  className={cn(
                    'flex items-center px-1',
                    floating === null || Number(floating) === 0
                      ? null
                      : floating.startsWith('-')
                        ? 'bg-terminal-short/10'
                        : 'bg-terminal-long/10',
                  )}
                >
                  <PnlValue
                    value={floating}
                    currency={currency}
                    className="px-1 font-semibold"
                    testId="position-chip-pnl"
                  />
                </span>
                {/* Named by what it shows, then what it opens: a name that left
                  out the visible figures is one a voice user cannot say. */}
                <span className="sr-only">
                  {' '}
                  {t('chart.positionDetails', { symbol: position.symbol }, false)}
                </span>
              </button>
              {waiting ? (
                <span
                  className="rounded-e-full border-s border-terminal-border py-1 pe-2.5 ps-2 text-terminal-muted"
                  role="status"
                >
                  {t('chart.closing')}
                </span>
              ) : confirming ? (
                <>
                  <button
                    type="button"
                    className="border-s border-terminal-border bg-terminal-short px-2 font-medium text-terminal-bg"
                    onClick={() => {
                      setAsking(null);
                      closer.close(position, null);
                    }}
                  >
                    {t('pos.close')}
                  </button>
                  <button
                    type="button"
                    className="rounded-e-full border-s border-terminal-border pe-2.5 ps-2 text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-text"
                    onClick={() => setAsking(null)}
                  >
                    {t('wallet.cancel')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="rounded-e-full border-s border-terminal-border px-2.5 text-terminal-muted transition-colors hover:bg-terminal-short/10 hover:text-terminal-short"
                  aria-label={t('chart.closePosition', {
                    volume: position.volume,
                    symbol: position.symbol,
                  })}
                  onClick={() => setAsking(position.id)}
                >
                  ×
                </button>
              )}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

/**
 * Closing from the chart: one close per position on the wire, and a refusal
 * said out loud. The row disappears only when the server's answer reaches
 * the list.
 */
function useCloser(accountId: string | null, t: ReturnType<typeof useT>) {
  const close = useClosePosition(accountId);
  const outcome = useOutcome();
  const [closing, setClosing] = useState<ReadonlySet<string>>(new Set());
  const inFlight = useRef(new Set<string>());
  const run = (position: PositionRow, volume: string | null) => {
    // Synchronous: a double tap lands twice before the re-render disables it.
    if (inFlight.current.has(position.id)) return;
    inFlight.current.add(position.id);
    setClosing(new Set(inFlight.current));
    close
      .mutateAsync({ positionId: position.id, volume })
      .catch((error: unknown) => {
        // Refused, or never answered: the second may have closed it all the same.
        const lost = mayHaveHappened(error);
        if (!lost) playTradeSound('order_rejected', `close-failed:${position.id}:${Date.now()}`);
        useToasts.getState().push({
          id: `close-failed:${position.id}`,
          tone: lost ? 'warning' : 'danger',
          sticky: true,
          title: lost ? t('toast.unanswered', { symbol: position.symbol }) : t('pos.closeFailed'),
          body: outcome(error, t('pos.closeFailed')),
        });
      })
      .finally(() => {
        inFlight.current.delete(position.id);
        setClosing(new Set(inFlight.current));
      });
  };
  return { closing, close: run };
}

/**
 * A position's stop and target, in a compact box that opens beside the
 * position's chip on the chart — where the trader clicked, not in a corner
 * across the screen. It sits below the chip, or above it when there is no
 * room, and never leaves the chart.
 *
 * One row per level, as trading platforms draw them: a tag in the line's own
 * colour (red stop, blue target), the price with − and + that move it one tick
 * (and the arrow keys, in the field), and × to remove it or + to add one. Under
 * the rows, one line says what the position would make or lose at each and the
 * reward-to-risk; then closing, whole or half, and Save. Enter saves, Escape
 * closes.
 *
 * The fields and the chart's lines are one value: typing moves the line,
 * dragging the line fills the field. Nothing is sent until Save, which sends
 * both in one request and closes the box only when the server has answered; a
 * refusal keeps the box open with the server's reason. A value the engine
 * would refuse is caught before sending, by the engine's own rule.
 */
function LevelEditor({
  position,
  spec,
  edit,
  dirty,
  reference,
  accountId,
  currency,
  anchor,
  onChange,
  onDone,
}: {
  position: PositionRow;
  spec: SymbolRow;
  edit: LevelEdit;
  dirty: boolean;
  reference: string | null;
  accountId: string | null;
  currency: string;
  /** The chip it belongs to; null when the chip is off the visible range. */
  anchor: ChipAnchor | null;
  onChange: (edit: LevelEdit) => void;
  onDone: () => void;
}) {
  const t = useT();
  const modify = useModifyPosition(accountId);
  const outcome = useOutcome();
  const closer = useCloser(accountId, t);
  const pnl = useRealtime((state) => state.pnl[position.id]?.floatingPnl ?? null);
  const [serverError, setServerError] = useState<string | null>(null);
  const errors = editErrors(spec, position, edit, reference);
  const invalid = errors.stopLoss !== null || errors.takeProfit !== null;
  const saving = modify.isPending;
  const half = halfVolume(spec, position);
  const shape =
    edit.stopLoss.trim() !== '' && edit.takeProfit.trim() !== '' && !invalid
      ? riskReward(
          { ...position, stopLoss: edit.stopLoss, takeProfit: edit.takeProfit },
          spec,
          LevelKind.STOP_LOSS,
          edit.stopLoss,
          currency,
        )
      : null;

  /**
   * Placed beside the chip once its own height is known: below the chip when
   * it fits, otherwise above, and clamped inside the chart either way.
   */
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    const frame = element?.offsetParent as HTMLElement | null | undefined;
    if (element === null || frame === null || frame === undefined || anchor === null) {
      setTop((now) => (now === null ? now : null));
      return;
    }
    const height = element.offsetHeight;
    const room = frame.clientHeight;
    const below = anchor.y + 18;
    const above = anchor.y - 18 - height;
    const wanted = below + height <= room - 8 ? below : above;
    const next = Math.max(8, Math.min(wanted, room - height - 8));
    setTop((now) => (now === next ? now : next));
  });

  const save = () => {
    if (!dirty || invalid || saving) return;
    setServerError(null);
    modify
      .mutateAsync({ positionId: position.id, ...editChanges(position, edit) })
      .then(onDone)
      .catch((error: unknown) => {
        playTradeSound('order_rejected', `edit-refused:${position.id}:${Date.now()}`);
        setServerError(outcome(error, t('chart.refused')));
      });
  };

  const outcomeOf = (kind: 'stopLoss' | 'takeProfit'): string | null => {
    const text = edit[kind].trim();
    return text === '' || errors[kind] !== null ? null : outcomeAt(position, spec, text, currency);
  };

  const row = (kind: 'stopLoss' | 'takeProfit') => {
    const label = kind === 'stopLoss' ? 'SL' : 'TP';
    const text = edit[kind];
    const raw = errors[kind];
    // The editor's own two messages in the reader's language; the engine's
    // rule messages as the engine words them.
    const error =
      raw === 'Not a price.'
        ? t('chart.notPrice')
        : raw?.startsWith('Must be a multiple') === true
          ? t('chart.offGrid', { tick: spec.tickSize })
          : raw;
    const id = `edit-${kind}-${position.id}`;
    const empty = text.trim() === '';
    const step = (direction: 1 | -1) => {
      const next = stepPrice(text, spec.tickSize, direction);
      if (next === null) return;
      setServerError(null);
      onChange({ ...edit, [kind]: next });
    };
    const stepButton =
      'flex w-6 shrink-0 items-center justify-center text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-text disabled:opacity-30';
    return (
      <div>
        <div className="flex items-center gap-1.5">
          <label
            htmlFor={id}
            className={cn(
              'w-7 shrink-0 rounded py-0.5 text-center text-label font-semibold',
              kind === 'stopLoss'
                ? 'bg-terminal-short/15 text-terminal-short'
                : 'bg-terminal-profit/15 text-terminal-profit',
            )}
          >
            {label}
          </label>
          <div
            className={cn(
              'flex h-7 min-w-0 flex-1 items-stretch overflow-hidden rounded border bg-terminal-bg focus-within:border-terminal-accent',
              error !== null ? 'border-terminal-short' : 'border-terminal-border',
            )}
          >
            <button
              type="button"
              className={cn(stepButton, 'border-e border-terminal-border')}
              aria-label={t('chart.tickDown', { label })}
              disabled={saving || empty}
              onClick={() => step(-1)}
            >
              −
            </button>
            <input
              id={id}
              className="numeric min-w-0 flex-1 bg-transparent px-1.5 text-center text-caption text-terminal-text outline-none"
              inputMode="decimal"
              autoComplete="off"
              placeholder="—"
              value={text}
              disabled={saving}
              aria-invalid={error !== null}
              onChange={(event) => {
                setServerError(null);
                onChange({ ...edit, [kind]: event.target.value });
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  step(event.key === 'ArrowUp' ? 1 : -1);
                }
              }}
              data-testid={`sltp-${label.toLowerCase()}`}
            />
            <button
              type="button"
              className={cn(stepButton, 'border-s border-terminal-border')}
              aria-label={t('chart.tickUp', { label })}
              disabled={saving || empty}
              onClick={() => step(1)}
            >
              +
            </button>
          </div>
          {empty ? (
            <button
              type="button"
              className="tp-ctl-sm tp-ctl-icon border border-dashed border-terminal-border text-terminal-text transition-colors hover:border-terminal-accent hover:text-terminal-accent"
              aria-label={t('chart.addLevel', { label })}
              disabled={saving}
              onClick={() => {
                const draft = draftLevel(
                  spec,
                  position,
                  kind === 'stopLoss' ? LevelKind.STOP_LOSS : LevelKind.TAKE_PROFIT,
                  reference,
                );
                if (draft !== null) onChange({ ...edit, [kind]: draft.price });
              }}
              data-testid={`sltp-add-${label.toLowerCase()}`}
            >
              +
            </button>
          ) : (
            <button
              type="button"
              className="tp-ctl-sm tp-ctl-icon text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-short"
              aria-label={t('chart.removeLevel', { label })}
              disabled={saving}
              onClick={() => onChange({ ...edit, [kind]: '' })}
            >
              ×
            </button>
          )}
        </div>
        {error === null ? null : (
          <p className="ms-8 mt-0.5 text-micro text-terminal-short">{error}</p>
        )}
      </div>
    );
  };

  const atStop = outcomeOf('stopLoss');
  const atTarget = outcomeOf('takeProfit');
  const placed = anchor !== null && top !== null;

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={t('chart.editLevels', { symbol: position.symbol })}
      className={cn(
        'tp-pop-in absolute z-30 w-60 rounded-xl border border-terminal-border bg-terminal-surface text-caption shadow-xl shadow-black/40',
        placed ? null : 'bottom-2 start-2',
      )}
      style={placed ? { top, right: anchor.right } : undefined}
      data-testid="sltp-editor"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onDone();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          save();
        }
      }}
    >
      <div className="flex items-center gap-2 border-b border-terminal-border px-2.5 py-1.5">
        <span
          className={cn(
            'numeric rounded px-1.5 py-0.5 text-label font-semibold',
            position.side === 'BUY'
              ? 'bg-terminal-long/15 text-terminal-long'
              : 'bg-terminal-short/15 text-terminal-short',
          )}
        >
          {t(position.side === 'BUY' ? 'ticket.side.BUY' : 'ticket.side.SELL')} {position.volume}
        </span>
        <span className="numeric min-w-0 flex-1 truncate text-terminal-muted">
          @ {position.entryPrice}
        </span>
        <PnlValue value={pnl} currency={currency} className="font-medium" />
        <button
          type="button"
          className="tp-ctl-sm tp-ctl-icon -me-1 text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-text"
          aria-label={t('wallet.cancel')}
          onClick={onDone}
          data-testid="sltp-cancel"
        >
          ×
        </button>
      </div>

      <div className="space-y-1.5 px-2.5 pt-2">
        {row('stopLoss')}
        {row('takeProfit')}
      </div>

      {atStop === null && atTarget === null ? null : (
        <div className="numeric mx-2.5 mt-2 flex items-center justify-between gap-2 rounded bg-terminal-bg px-2 py-1 text-label">
          {atStop === null ? (
            <span />
          ) : (
            <span title={t('chart.atStop')} className={toneClass[toneOf(atStop)]}>
              {signedMoney(atStop, currency)}
            </span>
          )}
          {shape === null ? null : <span className="text-terminal-muted">R:R {shape.ratio}</span>}
          {atTarget === null ? (
            <span />
          ) : (
            <span title={t('chart.atTarget')} className={toneClass[toneOf(atTarget)]}>
              {signedMoney(atTarget, currency)}
            </span>
          )}
        </div>
      )}

      {serverError === null ? null : (
        <p
          className="mx-2.5 mt-1.5 text-micro text-terminal-short"
          role="alert"
          data-testid="sltp-error"
        >
          {serverError}
        </p>
      )}

      <div className="mt-2 flex items-center gap-1 border-t border-terminal-border px-1.5 py-1.5">
        {half === null ? null : (
          <button
            type="button"
            className="tp-ctl-sm px-2 text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-text disabled:opacity-40"
            disabled={closer.closing.has(position.id)}
            onClick={() => closer.close(position, half)}
            data-testid="position-chip-half"
          >
            {t('pos.closeVolume', { volume: half })}
          </button>
        )}
        <button
          type="button"
          className="tp-ctl-sm px-2 text-terminal-short transition-colors hover:bg-terminal-short/10 disabled:opacity-40"
          disabled={closer.closing.has(position.id)}
          onClick={() => closer.close(position, null)}
          data-testid="position-chip-close"
        >
          {closer.closing.has(position.id) ? t('chart.closing') : t('pos.close')}
        </button>
        <span className="flex-1" />
        <button
          type="button"
          className="tp-btn tp-glow-accent tp-ctl-sm font-semibold enabled:bg-terminal-accent enabled:text-terminal-bg enabled:hover:brightness-95 disabled:bg-terminal-raised disabled:text-terminal-muted"
          onClick={save}
          disabled={!dirty || invalid || saving}
          data-testid="sltp-save"
        >
          {saving ? t('chart.saving') : t('chart.save')}
        </button>
      </div>
    </div>
  );
}

/** Chips closer than this are spread apart; about one chip's height. */
const CHIP_GAP_PX = 28;
/** Tags on stops and targets are shorter than chips. */
const TAG_GAP_PX = 24;
/** A tag's usual place: the chart's left edge, `left-2`. */
const TAG_LEFT_PX = 8;
/** About the widest a tag gets — `#2 SL 4583.26 −$13.05` — for judging overlap. */
const TAG_REACH_PX = 200;

/**
 * Where a tag at height `y` can sit at the chart's left without the floating
 * quick-trade box — or its collapsed pill — covering it: its usual place, or
 * just past the box's right edge when the box is over that spot. A stop the
 * trader has set, or is setting, is never drawn behind the box, and never
 * drawn over its prices either.
 *
 * `layer` is an overlay drawn over the chart; the box is drawn beside the
 * chart, in the panel that holds both.
 */
function tagLeft(layer: HTMLElement | null, y: number): number {
  const box = layer?.parentElement?.parentElement?.querySelector<HTMLElement>(
    '[data-testid="quick-trade-box"], [data-testid="quick-trade-show"]',
  );
  if (layer === null || box === null || box === undefined) return TAG_LEFT_PX;
  const origin = layer.getBoundingClientRect();
  const cover = box.getBoundingClientRect();
  const half = TAG_GAP_PX / 2;
  const covered =
    y + half >= cover.top - origin.top &&
    y - half <= cover.bottom - origin.top &&
    cover.left - origin.left <= TAG_LEFT_PX + TAG_REACH_PX;
  return covered ? Math.round(cover.right - origin.left) + TAG_LEFT_PX : TAG_LEFT_PX;
}
