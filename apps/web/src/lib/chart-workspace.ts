/**
 * What a trader has arranged on the chart, as the layout stores it.
 *
 * The saved layout's `content` is the renderer's own description of itself;
 * the server keeps it as opaque JSON and never reads it. So it is read back
 * here as untrusted — a layout saved by an older build, edited by hand, or
 * cut short reads as the defaults for whatever is missing or wrong, never as
 * an error on the trader's screen.
 *
 * Drawings live apart from the layout (`/charts/drawings/:symbol`), per
 * instrument: a trendline on gold is about gold. They are chart coordinates —
 * a time and a price the trader pointed at — and are only ever drawn. No
 * drawing prices an order.
 */

export type ChartType = 'candles' | 'bars' | 'line' | 'area';
export const CHART_TYPES: readonly ChartType[] = ['candles', 'bars', 'line', 'area'];

export type StudyId = 'ma' | 'ema' | 'bb' | 'volume' | 'rsi';
export const STUDIES: readonly StudyId[] = ['ma', 'ema', 'bb', 'volume', 'rsi'];

/** Each study's window, fixed: the defaults every platform opens with. */
export const STUDY_PERIOD: Readonly<Record<StudyId, number>> = {
  ma: 20,
  ema: 50,
  bb: 20,
  volume: 0,
  rsi: 14,
};

export type ScaleMode = 'normal' | 'percent' | 'log';

export interface ChartWorkspace {
  readonly chartType: ChartType;
  readonly studies: readonly StudyId[];
  readonly scale: ScaleMode;
}

export const DEFAULT_WORKSPACE: ChartWorkspace = {
  chartType: 'candles',
  studies: ['volume'],
  scale: 'normal',
};

/** The workspace a saved layout describes, defaults filling whatever it does not. */
export function readWorkspace(content: unknown): ChartWorkspace {
  if (typeof content !== 'object' || content === null) return DEFAULT_WORKSPACE;
  const raw = content as Record<string, unknown>;
  const chartType = CHART_TYPES.includes(raw['chartType'] as ChartType)
    ? (raw['chartType'] as ChartType)
    : DEFAULT_WORKSPACE.chartType;
  const studies = Array.isArray(raw['studies'])
    ? STUDIES.filter((id) => (raw['studies'] as unknown[]).includes(id))
    : DEFAULT_WORKSPACE.studies;
  const scale =
    raw['scale'] === 'percent' || raw['scale'] === 'log' || raw['scale'] === 'normal'
      ? raw['scale']
      : DEFAULT_WORKSPACE.scale;
  return { chartType, studies, scale };
}

/** What goes into the layout's `content`. Versioned, for whoever reads it next. */
export function writeWorkspace(workspace: ChartWorkspace): Record<string, unknown> {
  return {
    version: 1,
    chartType: workspace.chartType,
    studies: STUDIES.filter((id) => workspace.studies.includes(id)),
    scale: workspace.scale,
  };
}

export function toggleStudy(studies: readonly StudyId[], id: StudyId): StudyId[] {
  return studies.includes(id)
    ? studies.filter((one) => one !== id)
    : STUDIES.filter((one) => one === id || studies.includes(one));
}

// ─── Drawings ────────────────────────────────────────────────────────────────

/** A place on the chart: a bar time in UTC seconds and a price, as the axes read. */
export interface ChartPoint {
  readonly time: number;
  readonly price: number;
}

export type DrawingTool = 'trend' | 'ray' | 'hline' | 'vline' | 'rect' | 'fib';
export const DRAWING_TOOLS: readonly DrawingTool[] = [
  'trend',
  'ray',
  'hline',
  'vline',
  'rect',
  'fib',
];

/** Tools placed with one press; the rest take two. */
export const ONE_POINT_TOOLS: readonly DrawingTool[] = ['hline', 'vline'];

export interface Drawing {
  readonly id: string;
  readonly tool: DrawingTool;
  readonly a: ChartPoint;
  /** The second point; a one-point drawing repeats the first. */
  readonly b: ChartPoint;
}

/** More than this on one instrument is a chart nobody can read; the rest are dropped. */
export const MAX_DRAWINGS = 200;

/** The Fibonacci retracement levels drawn, as ratios of the move. */
export const FIB_LEVELS: readonly number[] = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

function point(value: unknown): ChartPoint | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const time = raw['time'];
  const price = raw['price'];
  if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) return null;
  if (typeof price !== 'number' || !Number.isFinite(price)) return null;
  return { time: Math.round(time), price };
}

/** The drawings stored for an instrument, each one checked; anything malformed is left out. */
export function readDrawings(content: unknown): Drawing[] {
  if (typeof content !== 'object' || content === null) return [];
  const list = (content as Record<string, unknown>)['drawings'];
  if (!Array.isArray(list)) return [];
  const out: Drawing[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (out.length >= MAX_DRAWINGS) break;
    if (typeof item !== 'object' || item === null) continue;
    const raw = item as Record<string, unknown>;
    const id = raw['id'];
    const tool = raw['tool'];
    if (typeof id !== 'string' || id.length === 0 || id.length > 64 || seen.has(id)) continue;
    if (!DRAWING_TOOLS.includes(tool as DrawingTool)) continue;
    const a = point(raw['a']);
    const b = point(raw['b']) ?? a;
    if (a === null || b === null) continue;
    seen.add(id);
    out.push({ id, tool: tool as DrawingTool, a, b });
  }
  return out;
}

export function writeDrawings(drawings: readonly Drawing[]): Record<string, unknown> {
  return {
    version: 1,
    drawings: drawings.slice(0, MAX_DRAWINGS).map((drawing) => ({
      id: drawing.id,
      tool: drawing.tool,
      a: { time: drawing.a.time, price: drawing.a.price },
      b: { time: drawing.b.time, price: drawing.b.price },
    })),
  };
}

/**
 * The prices of a retracement's levels, from the move's start to its end:
 * 0 at the end of the move, 1 at its start, as TradingView labels them.
 */
export function fibPrices(drawing: Drawing): { ratio: number; price: number }[] {
  const move = drawing.b.price - drawing.a.price;
  return FIB_LEVELS.map((ratio) => ({ ratio, price: drawing.b.price - move * ratio }));
}

// ─── Ranges ──────────────────────────────────────────────────────────────────

export type RangeId = '1D' | '5D' | '1M' | '3M' | '1Y' | 'ALL';

interface RangePreset {
  readonly id: RangeId;
  /** How much history it shows; `null` is everything loaded. */
  readonly spanMs: number | null;
  /** The timeframes that show it in a screenful, best first. */
  readonly resolutions: readonly string[];
}

const DAY = 86_400_000;

/**
 * The bottom bar's ranges. Each is shown at a timeframe that fits it in the
 * bars the chart loads (400): a day of five-minute bars, a year of daily
 * ones. Five years would need weekly bars, which this platform does not make,
 * so it is not offered rather than offered and short.
 */
export const RANGES: readonly RangePreset[] = [
  { id: '1D', spanMs: DAY, resolutions: ['5', '15', '1'] },
  { id: '5D', spanMs: 5 * DAY, resolutions: ['30', '60', '15'] },
  { id: '1M', spanMs: 30 * DAY, resolutions: ['240', '60'] },
  { id: '3M', spanMs: 91 * DAY, resolutions: ['1D', '240'] },
  { id: '1Y', spanMs: 365 * DAY, resolutions: ['1D'] },
  { id: 'ALL', spanMs: null, resolutions: [] },
];

/**
 * The timeframe a range switches to: its first choice this deployment serves,
 * or the current one when it serves none of them (and for "all").
 */
export function rangeResolution(id: RangeId, served: readonly string[], current: string): string {
  const preset = RANGES.find((range) => range.id === id);
  if (preset === undefined) return current;
  return preset.resolutions.find((resolution) => served.includes(resolution)) ?? current;
}

export function rangeSpan(id: RangeId): number | null {
  return RANGES.find((range) => range.id === id)?.spanMs ?? null;
}
