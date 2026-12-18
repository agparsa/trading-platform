import type {
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import { fibPrices, type ChartPoint, type Drawing } from '@/lib/chart-workspace';
import { withAlpha } from '@/lib/chart-theme';

/**
 * The trader's own drawings, painted on the chart's canvas.
 *
 * A series primitive rather than an HTML layer: the library repaints it in
 * the same frame as the candles, so a trendline never lags a pan or a zoom by
 * a frame the way a positioned element does. It draws and hit-tests; it never
 * decides anything. What is drawn comes from the chart panel, which owns the
 * list and saves it.
 *
 * Points are a bar time and a price. A time past the last bar — a line drawn
 * into the future, as traders do — is placed by extrapolating the bar
 * spacing, since the time axis has no coordinate for a bar that does not
 * exist yet.
 */

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0];

export interface DrawingColours {
  readonly line: string;
  readonly selected: string;
  readonly text: string;
  readonly surface: string;
  readonly up: string;
  readonly down: string;
}

/** The ruler: a press-and-drag box saying how far price moved, and over how long. */
export interface Measure {
  readonly a: ChartPoint;
  readonly b: ChartPoint;
}

interface State {
  drawings: readonly Drawing[];
  draft: Drawing | null;
  selected: string | null;
  hidden: boolean;
  measure: Measure | null;
  colours: DrawingColours;
  /** Seconds per bar, for placing a time the axis has no bar for. */
  barSeconds: number;
  precision: number;
}

/** Within this many CSS pixels of a line counts as touching it. */
const HIT_PX = 6;

export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApiBase<Time> | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private readonly views: readonly IPrimitivePaneView[];
  state: State = {
    drawings: [],
    draft: null,
    selected: null,
    hidden: false,
    measure: null,
    colours: {
      line: '#2962ff',
      selected: '#2962ff',
      text: '#131722',
      surface: '#ffffff',
      up: '#089981',
      down: '#f23645',
    },
    barSeconds: 60,
    precision: 2,
  };

  constructor() {
    this.views = [new DrawingsView(this)];
  }

  attached(param: SeriesAttachedParameter<Time>): void {
    this.chart = param.chart;
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  update(next: Partial<State>): void {
    this.state = { ...this.state, ...next };
    this.requestUpdate?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views;
  }

  // ─── Coordinates ─────────────────────────────────────────────────────────

  /** The x of a bar time, extrapolated past either end of the data. */
  x(time: number): number | null {
    const chart = this.chart;
    const series = this.series;
    if (chart === null || series === null) return null;
    const scale = chart.timeScale();
    const direct = scale.timeToCoordinate(time as Time);
    if (direct !== null) return direct;
    const data = series.data();
    if (data.length === 0) return null;
    const first = Number(data[0]!.time);
    const last = Number(data[data.length - 1]!.time);
    const bar = this.state.barSeconds > 0 ? this.state.barSeconds : 60;
    const logical = time > last ? data.length - 1 + (time - last) / bar : (time - first) / bar;
    return scale.logicalToCoordinate(logical as Logical);
  }

  y(price: number): number | null {
    return this.series?.priceToCoordinate(price) ?? null;
  }

  /** The chart point under a pixel: the inverse of `x` and `y`. */
  pointAt(x: number, y: number): ChartPoint | null {
    const chart = this.chart;
    const series = this.series;
    if (chart === null || series === null) return null;
    const price = series.coordinateToPrice(y);
    if (price === null) return null;
    const scale = chart.timeScale();
    const logical = scale.coordinateToLogical(x);
    const data = series.data();
    if (logical === null || data.length === 0) return null;
    const index = Math.round(logical);
    const first = Number(data[0]!.time);
    const last = Number(data[data.length - 1]!.time);
    const bar = this.state.barSeconds > 0 ? this.state.barSeconds : 60;
    const time =
      index >= 0 && index < data.length
        ? Number(data[index]!.time)
        : index >= data.length
          ? last + (index - (data.length - 1)) * bar
          : first + index * bar;
    return { time, price: Number(price) };
  }

  /** The drawing under a pixel, nearest first; `null` when there is none. */
  hit(x: number, y: number): string | null {
    if (this.state.hidden) return null;
    let best: { id: string; distance: number } | null = null;
    for (const drawing of this.state.drawings) {
      const distance = this.distance(drawing, x, y);
      if (distance !== null && distance <= HIT_PX && (best === null || distance < best.distance)) {
        best = { id: drawing.id, distance };
      }
    }
    return best?.id ?? null;
  }

  private distance(drawing: Drawing, px: number, py: number): number | null {
    const ax = this.x(drawing.a.time);
    const ay = this.y(drawing.a.price);
    const bx = this.x(drawing.b.time);
    const by = this.y(drawing.b.price);
    switch (drawing.tool) {
      case 'hline':
        return ay === null ? null : Math.abs(py - ay);
      case 'vline':
        return ax === null ? null : Math.abs(px - ax);
      case 'trend':
        return ax === null || ay === null || bx === null || by === null
          ? null
          : toSegment(px, py, ax, ay, bx, by);
      case 'ray': {
        if (ax === null || ay === null || bx === null || by === null) return null;
        const far = extend(ax, ay, bx, by, 100_000);
        return toSegment(px, py, ax, ay, far.x, far.y);
      }
      case 'rect': {
        if (ax === null || ay === null || bx === null || by === null) return null;
        const left = Math.min(ax, bx);
        const right = Math.max(ax, bx);
        const top = Math.min(ay, by);
        const bottom = Math.max(ay, by);
        const inside = px >= left && px <= right && py >= top && py <= bottom;
        if (inside) return 0;
        return Math.min(
          toSegment(px, py, left, top, right, top),
          toSegment(px, py, left, bottom, right, bottom),
          toSegment(px, py, left, top, left, bottom),
          toSegment(px, py, right, top, right, bottom),
        );
      }
      case 'fib': {
        if (ax === null || bx === null) return null;
        const left = Math.min(ax, bx);
        let nearest: number | null = null;
        for (const level of fibPrices(drawing)) {
          const ly = this.y(level.price);
          if (ly === null || px < left - HIT_PX) continue;
          const distance = Math.abs(py - ly);
          nearest = nearest === null ? distance : Math.min(nearest, distance);
        }
        return nearest;
      }
      default:
        return null;
    }
  }
}

class DrawingsView implements IPrimitivePaneView {
  constructor(private readonly source: DrawingsPrimitive) {}

  zOrder(): 'top' {
    return 'top';
  }

  renderer(): IPrimitivePaneRenderer {
    return new DrawingsRenderer(this.source);
  }
}

class DrawingsRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly source: DrawingsPrimitive) {}

  draw(target: DrawTarget): void {
    const { state } = this.source;
    target.useBitmapCoordinateSpace((scope) => {
      const ctx = scope.context;
      const ratio = scope.horizontalPixelRatio;
      const vertical = scope.verticalPixelRatio;
      const width = scope.bitmapSize.width;
      const height = scope.bitmapSize.height;
      const px = (value: number) => Math.round(value * ratio);
      const py = (value: number) => Math.round(value * vertical);

      const shapes = state.hidden ? [] : [...state.drawings];
      if (state.draft !== null) shapes.push(state.draft);

      for (const drawing of shapes) {
        const chosen = drawing.id === state.selected || drawing === state.draft;
        const colour = chosen ? state.colours.selected : state.colours.line;
        ctx.save();
        ctx.lineWidth = Math.max(1, Math.round((chosen ? 2 : 1.5) * ratio));
        ctx.strokeStyle = colour;
        ctx.fillStyle = colour;
        const ax = this.source.x(drawing.a.time);
        const ay = this.source.y(drawing.a.price);
        const bx = this.source.x(drawing.b.time);
        const by = this.source.y(drawing.b.price);

        switch (drawing.tool) {
          case 'hline': {
            if (ay === null) break;
            line(ctx, 0, py(ay), width, py(ay));
            label(
              ctx,
              drawing.a.price.toFixed(state.precision),
              width - px(4),
              py(ay),
              colour,
              state.colours.surface,
              ratio,
              'right',
            );
            break;
          }
          case 'vline': {
            if (ax === null) break;
            line(ctx, px(ax), 0, px(ax), height);
            break;
          }
          case 'trend':
          case 'ray': {
            if (ax === null || ay === null || bx === null || by === null) break;
            if (drawing.tool === 'ray') {
              const far = extend(ax, ay, bx, by, (width / ratio) * 4);
              line(ctx, px(ax), py(ay), px(far.x), py(far.y));
            } else {
              line(ctx, px(ax), py(ay), px(bx), py(by));
            }
            if (chosen) {
              handle(ctx, px(ax), py(ay), ratio, state.colours.surface, colour);
              handle(ctx, px(bx), py(by), ratio, state.colours.surface, colour);
            }
            break;
          }
          case 'rect': {
            if (ax === null || ay === null || bx === null || by === null) break;
            const left = px(Math.min(ax, bx));
            const top = py(Math.min(ay, by));
            const w = Math.abs(px(bx) - px(ax));
            const h = Math.abs(py(by) - py(ay));
            ctx.fillStyle = withAlpha(colour, 0.12);
            ctx.fillRect(left, top, w, h);
            ctx.strokeRect(left, top, w, h);
            break;
          }
          case 'fib': {
            if (ax === null || bx === null) break;
            const left = px(Math.min(ax, bx));
            const levels = fibPrices(drawing);
            levels.forEach((level, index) => {
              const ly = this.source.y(level.price);
              if (ly === null) return;
              const next = levels[index + 1];
              const ny = next === undefined ? null : this.source.y(next.price);
              if (ny !== null) {
                ctx.fillStyle = withAlpha(FIB_TINTS[index % FIB_TINTS.length]!, 0.08);
                ctx.fillRect(
                  left,
                  Math.min(py(ly), py(ny)),
                  width - left,
                  Math.abs(py(ny) - py(ly)),
                );
              }
              ctx.strokeStyle = withAlpha(FIB_TINTS[index % FIB_TINTS.length]!, 0.9);
              line(ctx, left, py(ly), width, py(ly));
              ctx.fillStyle = state.colours.text;
              ctx.font = `${Math.round(11 * ratio)}px 'Barlow Semi Condensed', sans-serif`;
              ctx.textBaseline = 'bottom';
              ctx.fillText(
                `${level.ratio} (${level.price.toFixed(state.precision)})`,
                left + px(4),
                py(ly) - py(2),
              );
            });
            break;
          }
        }
        ctx.restore();
      }

      if (state.measure !== null) {
        this.drawMeasure(ctx, state, ratio, vertical, width, height);
      }
    });
  }

  private drawMeasure(
    ctx: CanvasRenderingContext2D,
    state: State,
    ratio: number,
    vertical: number,
    paneWidth: number,
    paneHeight: number,
  ): void {
    const measure = state.measure;
    if (measure === null) return;
    const ax = this.source.x(measure.a.time);
    const ay = this.source.y(measure.a.price);
    const bx = this.source.x(measure.b.time);
    const by = this.source.y(measure.b.price);
    if (ax === null || ay === null || bx === null || by === null) return;
    const up = measure.b.price >= measure.a.price;
    const colour = up ? state.colours.up : state.colours.down;
    const left = Math.round(Math.min(ax, bx) * ratio);
    const top = Math.round(Math.min(ay, by) * vertical);
    const w = Math.abs(Math.round((bx - ax) * ratio));
    const h = Math.abs(Math.round((by - ay) * vertical));
    ctx.save();
    ctx.fillStyle = withAlpha(colour, 0.14);
    ctx.fillRect(left, top, w, h);
    ctx.strokeStyle = colour;
    ctx.lineWidth = Math.max(1, Math.round(ratio));
    ctx.setLineDash([4 * ratio, 3 * ratio]);
    line(
      ctx,
      Math.round(ax * ratio),
      Math.round(ay * vertical),
      Math.round(bx * ratio),
      Math.round(by * vertical),
    );
    ctx.setLineDash([]);

    const delta = measure.b.price - measure.a.price;
    const percent = measure.a.price === 0 ? 0 : (delta / measure.a.price) * 100;
    const bars = Math.round(
      Math.abs(measure.b.time - measure.a.time) / Math.max(state.barSeconds, 1),
    );
    const sign = delta >= 0 ? '+' : '−';
    const text = `${sign}${Math.abs(delta).toFixed(state.precision)} (${sign}${Math.abs(percent).toFixed(2)}%) · ${bars} bars · ${span(Math.abs(measure.b.time - measure.a.time))}`;
    ctx.font = `600 ${Math.round(12 * ratio)}px 'Barlow Semi Condensed', sans-serif`;
    const textWidth = ctx.measureText(text).width;
    const padX = 8 * ratio;
    const boxW = textWidth + padX * 2;
    const boxH = 22 * vertical;
    const centre = (ax + bx) / 2;
    // Beside the box on the side the move went, or the other side when the
    // pane has no room there; never off the pane's edges.
    const above = top - boxH - 6 * vertical;
    const below = top + h + 6 * vertical;
    const fitsAbove = above >= 4 * vertical;
    const fitsBelow = below + boxH <= paneHeight - 4 * vertical;
    const boxY = up
      ? fitsAbove
        ? above
        : fitsBelow
          ? below
          : 4 * vertical
      : fitsBelow
        ? below
        : fitsAbove
          ? above
          : paneHeight - boxH - 4 * vertical;
    const boxX = Math.min(
      Math.max(4 * ratio, Math.round(centre * ratio - boxW / 2)),
      paneWidth - boxW - 4 * ratio,
    );
    ctx.fillStyle = colour;
    roundRect(ctx, boxX, boxY, boxW, boxH, 4 * ratio);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, boxX + padX, boxY + boxH / 2);
    ctx.restore();
  }
}

/** TradingView's retracement colours, one per band. */
const FIB_TINTS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86'];

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function handle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ratio: number,
  fill: string,
  stroke: string,
): void {
  ctx.beginPath();
  ctx.arc(x, y, 4 * ratio, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  background: string,
  foreground: string,
  ratio: number,
  align: 'left' | 'right',
): void {
  ctx.save();
  ctx.font = `600 ${Math.round(11 * ratio)}px 'Barlow Semi Condensed', sans-serif`;
  const width = ctx.measureText(text).width + 10 * ratio;
  const height = 16 * ratio;
  const left = align === 'right' ? x - width : x;
  ctx.fillStyle = background;
  roundRect(ctx, left, y - height / 2, width, height, 3 * ratio);
  ctx.fill();
  ctx.fillStyle = foreground;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + 5 * ratio, y);
  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The point `length` pixels on from b along a→b. */
function extend(ax: number, ay: number, bx: number, by: number, length: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const norm = Math.hypot(dx, dy);
  if (norm === 0) return { x: bx, y: by };
  return { x: bx + (dx / norm) * length, y: by + (dy / norm) * length };
}

/** Distance from a point to a segment. */
function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** "3d 4h", "45m": how long a measured stretch of time is. */
function span(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
}
