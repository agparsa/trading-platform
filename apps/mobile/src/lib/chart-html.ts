import type { ChartBar } from '@tp/chart-core';

/**
 * The page the chart renders inside.
 *
 * ## Why a WebView and not a native chart library
 *
 * Because the renderer is already decided and already behind a boundary. The
 * web terminal draws with `lightweight-charts` through `@tp/chart-core`, and
 * `docs/charting.md` records that the boundary exists so the renderer can be
 * swapped once TradingView Advanced Charts is licensed. Adding a *second*
 * renderer for the phone would mean two candlestick implementations to keep
 * looking the same, and a trader who saw a different chart on each device would
 * be right to distrust both.
 *
 * The cost is a WebView bridge and a JavaScript context per chart. That is a
 * real cost and it is paid deliberately.
 *
 * ## Why the library is loaded from a CDN and pinned
 *
 * A bundled copy would need the file vendored into the app and updated by hand.
 * Pinned to an exact version because an unpinned chart library is a rendering
 * change nobody reviewed, shipped to a phone at whatever moment upstream
 * publishes.
 */
export const LIGHTWEIGHT_CHARTS_VERSION = '5.2.1';

export interface ChartTheme {
  background: string;
  text: string;
  grid: string;
  up: string;
  down: string;
  /** A take-profit's colour, for the drag preview. */
  profit: string;
  /** The bid's line and label on the price scale; the ask's is `down`. */
  bid?: string;
  /** Candles, brighter than the words' green and red, as the web draws them. */
  candleUp?: string;
  candleDown?: string;
  /** A tag's own panel, and the ink on a filled side or level. */
  surface?: string;
  border?: string;
  onSide?: string;
}

/** `#RRGGBB` at an opacity, for the page's washes and glows. */
function rgba(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (match === null) return hex;
  const n = parseInt(match[1] ?? '0', 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * Builds the page.
 *
 * Bars are injected as JSON rather than fetched from inside the WebView: the
 * access token lives in the keychain on the native side, and handing it to a
 * browser context to make its own authenticated requests would put a
 * credential somewhere it does not need to be.
 */
export function chartHtml(options: {
  theme: ChartTheme;
  pricePrecision: number;
  minMove: string;
}): string {
  const { theme, pricePrecision, minMove } = options;
  const surface = theme.surface ?? theme.background;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>
  html, body, #chart { margin: 0; padding: 0; height: 100%; width: 100%; background: ${theme.background}; }
  body { font-family: -apple-system, Roboto, 'Segoe UI', system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
  #chart { touch-action: none; }
  #tags, #drag, #fx { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
  #tags { z-index: 10; } #drag { z-index: 12; } #fx { z-index: 14; }
  /* The web terminal's tags: pills in the level's colour with a glyph, a glow
     beneath; a position's label a pill of segments — side and size solid,
     P&L on its own wash, and a cross that closes (after the app asks). */
  .tag { position: absolute; transform: translateY(-50%); white-space: nowrap; display: flex; align-items: center;
         gap: 4px; font-weight: 700; font-size: 11px; font-variant-numeric: tabular-nums; letter-spacing: 0.1px;
         padding: 2px 8px 2px 3px; border-radius: 999px; color: ${theme.onSide ?? '#fff'}; }
  .tag .g { width: 15px; height: 15px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
            background: rgba(255,255,255,0.24); }
  .tag .g svg { width: 9px; height: 9px; }
  .tag.sl { background: ${theme.down}; box-shadow: 0 6px 14px -7px ${rgba(theme.down, 0.9)}; }
  .tag.tp { background: ${theme.profit}; box-shadow: 0 6px 14px -7px ${rgba(theme.profit, 0.9)}; }
  .tag.live { padding: 4px 10px 4px 4px; font-size: 12px; }
  .leader { position: absolute; width: 1px; }
  .tag.pos { padding: 0; gap: 0; overflow: hidden; font-size: 11px; color: ${theme.text};
             background: ${surface}; border: 1px solid ${theme.border ?? theme.grid};
             box-shadow: 0 6px 16px -8px rgba(0,0,0,0.45); }
  .tag.pos .seg { padding: 3px 7px; display: flex; align-items: center; }
  .tag.pos .v { color: ${theme.onSide ?? '#fff'}; gap: 3px; padding-left: 8px; }
  .tag.pos.buy .v { background: ${theme.up}; } .tag.pos.sell .v { background: ${theme.down}; }
  .tag.pos .p.up { color: ${theme.profit}; background: ${rgba(theme.profit, 0.12)}; }
  .tag.pos .p.dn { color: ${theme.down}; background: ${rgba(theme.down, 0.12)}; }
  .tag.pos .x { color: ${theme.text}; pointer-events: auto; cursor: pointer; padding: 3px 9px;
                border-left: 1px solid ${theme.border ?? theme.grid}; font-size: 13px; line-height: 1; }
  .zone { position: absolute; left: 0; border-top: 1px dashed; border-bottom: 1px dashed; }
  #empty { color: ${theme.text}; font: 13px -apple-system, Roboto, system-ui, sans-serif; opacity: 0.6;
           position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
  /* The chart's moments (lib/trade-moments.ts): a light along the entry and a
     ring when a position opens; a band, sparks and the result rising when a
     target is reached; a band and the result jolting when a stop is hit. */
  .fx { position: absolute; pointer-events: none; }
  @keyframes sweep { 0% { transform: translateY(-50%) scaleX(0); opacity: 0; } 15% { opacity: 1; }
    70% { transform: translateY(-50%) scaleX(1); opacity: 1; } 100% { transform: translateY(-50%) scaleX(1); opacity: 0; } }
  .sweep { height: 3px; border-radius: 9999px; transform-origin: right center;
           background: linear-gradient(90deg, transparent, var(--fx) 70%, transparent); box-shadow: 0 0 14px var(--fx);
           animation: sweep 1.2s cubic-bezier(0.2, 0.7, 0.2, 1) forwards; }
  @keyframes ring { from { transform: translate(-50%, -50%) scale(0.3); opacity: 0.9; } to { transform: translate(-50%, -50%) scale(2.8); opacity: 0; } }
  .ring { width: 30px; height: 30px; border-radius: 9999px; border: 2px solid var(--fx); animation: ring 1.3s cubic-bezier(0.2, 0.7, 0.3, 1) forwards; }
  .ring.late { animation-delay: 0.2s; opacity: 0; }
  @keyframes band { 0% { opacity: 0; transform: translateY(-50%) scaleY(0.3); } 25% { opacity: 1; transform: translateY(-50%) scaleY(1); }
    100% { opacity: 0; transform: translateY(-50%) scaleY(1.8); } }
  .band { height: 28px; background: linear-gradient(180deg, transparent, var(--fxw), transparent); animation: band 1.5s ease-out forwards; }
  @keyframes rise { 0% { opacity: 0; transform: translate(-50%, -30%) scale(0.7); } 18% { opacity: 1; transform: translate(-50%, -80%) scale(1.06); }
    30% { transform: translate(-50%, -85%) scale(1); } 80% { opacity: 1; } 100% { opacity: 0; transform: translate(-50%, -210%) scale(1); } }
  @keyframes jolt { 0% { opacity: 0; transform: translate(-50%, -50%) scale(0.8); } 14% { opacity: 1; transform: translate(-57%, -50%) scale(1); }
    24% { transform: translate(-43%, -50%); } 34% { transform: translate(-54%, -50%); } 44% { transform: translate(-47%, -50%); }
    54% { transform: translate(-50%, -50%); } 82% { opacity: 1; } 100% { opacity: 0; transform: translate(-50%, -140%); } }
  .pill { display: flex; align-items: center; gap: 6px; white-space: nowrap; border-radius: 9999px; padding: 6px 12px;
          font-weight: 700; font-size: 12px; font-variant-numeric: tabular-nums; color: ${theme.onSide ?? '#fff'};
          background: var(--fx); box-shadow: 0 10px 24px -10px var(--fx); }
  .pill.quiet { color: ${theme.text}; background: ${surface}; border: 1px solid ${theme.border ?? theme.grid}; }
  .pill .amt { border-radius: 9999px; padding: 2px 8px; background: rgba(255,255,255,0.22); }
  .rise { animation: rise 2.3s cubic-bezier(0.2, 0.8, 0.2, 1) forwards; }
  .jolt { animation: jolt 2.3s ease-out forwards; }
  @keyframes spark { 0% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
    100% { opacity: 0; transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(0.3); } }
  .spark { width: 6px; height: 6px; border-radius: 9999px; background: var(--fx); box-shadow: 0 0 8px var(--fx);
           animation: spark 0.95s cubic-bezier(0.1, 0.7, 0.3, 1) forwards; }
  @media (prefers-reduced-motion: reduce) { .fx { display: none; } }
</style>
<script src="https://unpkg.com/lightweight-charts@${LIGHTWEIGHT_CHARTS_VERSION}/dist/lightweight-charts.standalone.production.js"></script>
</head>
<body>
<div id="chart"></div>
<div id="tags"></div>
<div id="drag"></div>
<div id="fx"></div>
<div id="empty">Loading chart…</div>
<script>
  (function () {
    var chart = null;
    var series = null;
    var empty = document.getElementById('empty');

    function post(message) {
      if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(message));
      else if (window.parent !== window) window.parent.postMessage(JSON.stringify(message), '*');
    }

    function ensure() {
      if (chart !== null) return;
      if (typeof LightweightCharts === 'undefined') {
        // The CDN did not load — an offline phone, or a blocked network. Said
        // out loud rather than left as a blank rectangle the trader will read
        // as "no data".
        post({ type: 'error', message: 'chart library unavailable' });
        empty.textContent = 'Chart unavailable offline.';
        return;
      }
      chart = LightweightCharts.createChart(document.getElementById('chart'), {
        layout: { background: { color: ${scriptSafeJson(theme.background)} }, textColor: ${scriptSafeJson(theme.text)} },
        grid: { vertLines: { color: ${scriptSafeJson(theme.grid)} }, horzLines: { color: ${scriptSafeJson(theme.grid)} } },
        rightPriceScale: { borderColor: ${scriptSafeJson(theme.grid)} },
        timeScale: { borderColor: ${scriptSafeJson(theme.grid)}, timeVisible: true, secondsVisible: false },
        crosshair: { mode: 0 },
        handleScale: true,
        handleScroll: true,
      });
      series = chart.addSeries(LightweightCharts.CandlestickSeries, {
        upColor: ${scriptSafeJson(theme.candleUp ?? theme.up)},
        downColor: ${scriptSafeJson(theme.candleDown ?? theme.down)},
        wickUpColor: ${scriptSafeJson(theme.candleUp ?? theme.up)},
        wickDownColor: ${scriptSafeJson(theme.candleDown ?? theme.down)},
        borderVisible: false,
        priceFormat: { type: 'price', precision: ${pricePrecision}, minMove: ${scriptSafeJson(minMove)} },
      });
      window.addEventListener('resize', function () {
        if (chart !== null) chart.applyOptions({});
      });
      post({ type: 'ready' });
    }

    /**
     * Created once, then fed.
     *
     * Recreating the chart when data changes throws away the trader's pan and
     * zoom on every tick — the same rule the web terminal follows, for the same
     * reason.
     */
    window.__setBars = function (bars) {
      ensure();
      if (series === null) return;
      empty.style.display = bars.length === 0 ? 'flex' : 'none';
      if (bars.length === 0) { empty.textContent = 'No bars for this window.'; return; }
      series.setData(bars.map(function (bar) {
        return {
          // lightweight-charts wants seconds, the platform speaks milliseconds.
          time: Math.floor(bar.time / 1000),
          open: Number(bar.open), high: Number(bar.high),
          low: Number(bar.low), close: Number(bar.close),
        };
      }));
    };

    /**
     * Bid and ask, as TradeLocker shows them: a dotted line each, labelled on
     * the price scale — the ask in the sell colour above, the bid in blue
     * below. The candles are bid prices, so the series' own last-price label
     * is switched off once these are drawn; it would repeat the bid.
     */
    var bidLine = null;
    var askLine = null;
    window.__setQuote = function (bid, ask) {
      ensure();
      if (series === null) return;
      var dotted = LightweightCharts.LineStyle ? LightweightCharts.LineStyle.Dotted : 1;
      if (bidLine === null) {
        series.applyOptions({ lastValueVisible: false, priceLineVisible: false });
        bidLine = series.createPriceLine({ price: Number(bid), color: ${scriptSafeJson(theme.bid ?? theme.text)}, lineWidth: 1, lineStyle: dotted, axisLabelVisible: true, title: 'Bid' });
        askLine = series.createPriceLine({ price: Number(ask), color: ${scriptSafeJson(theme.down)}, lineWidth: 1, lineStyle: dotted, axisLabelVisible: true, title: 'Ask' });
        return;
      }
      bidLine.applyOptions({ price: Number(bid) });
      askLine.applyOptions({ price: Number(ask) });
    };

    /**
     * The open positions' lines: entry, stop and target. Rebuilt whole — a
     * price line has no movable price, and a handful is nothing to redraw.
     */
    var lines = [];
    window.__setLevels = function (levels) {
      ensure();
      if (series === null) return;
      for (var i = 0; i < lines.length; i++) series.removePriceLine(lines[i]);
      lines = [];
      // The scale stretches to show every level: a stop just off the top of
      // the screen is a stop the trader cannot see, which is the same as not
      // knowing where it is.
      var prices = levels.map(function (level) { return Number(level.price); })
        .filter(function (price) { return isFinite(price); });
      series.applyOptions({
        autoscaleInfoProvider: function (original) {
          var base = original();
          if (prices.length === 0) return base;
          var all = prices.slice();
          if (base !== null && base.priceRange !== null) {
            all.push(base.priceRange.minValue, base.priceRange.maxValue);
          }
          return {
            priceRange: { minValue: Math.min.apply(null, all), maxValue: Math.max.apply(null, all) },
            margins: base === null ? undefined : base.margins,
          };
        },
      });
      current = levels;
      for (var j = 0; j < levels.length; j++) {
        var level = levels[j];
        // A tagged line keeps no canvas label: the tag beside the scale says
        // it, and canvas labels of nearby lines would print over each other.
        lines.push(series.createPriceLine({
          price: Number(level.price),
          color: level.color,
          lineWidth: level.width,
          lineStyle: level.dashed ? 2 : 0,
          axisLabelVisible: !level.tag,
          title: level.tag ? '' : level.title,
        }));
      }
      placeTags();
    };

    /**
     * Dragging a position's line to set its stop or target.
     *
     * A touch within a finger's width of a position's line takes it: the chart
     * stops panning, a preview line follows the finger, and the release says
     * where to the app, which asks before anything is sent. A touch anywhere
     * else is the chart's, as before. The preview stays until the app clears
     * it — after the trader's answer — so the price being asked about is the
     * one on screen.
     */
    var current = [];
    var grab = null;
    var preview = null;
    var GRAB_PX = 22;
    var precision = ${pricePrecision};
    var tick = Number(${scriptSafeJson(minMove)});
    var colours = { STOP_LOSS: ${scriptSafeJson(theme.down)}, TAKE_PROFIT: ${scriptSafeJson(theme.profit)} };
    var wash = { STOP_LOSS: ${scriptSafeJson(rgba(theme.down, 0.12))}, TAKE_PROFIT: ${scriptSafeJson(rgba(theme.profit, 0.12))} };

    function snap(price) {
      var stepped = tick > 0 ? Math.round(price / tick) * tick : price;
      return stepped.toFixed(precision);
    }
    function kindAt(level, price) {
      if (level.drag.kind !== 'ENTRY') return level.drag.kind;
      var below = Number(price) < Number(level.drag.entry);
      if (Number(price) === Number(level.drag.entry)) return null;
      return (level.drag.side === 'BUY') === below ? 'STOP_LOSS' : 'TAKE_PROFIT';
    }
    /** A stop's shield or a target's bullseye, for a tag's glyph disc. */
    function glyph(kind) {
      return kind === 'TAKE_PROFIT'
        ? '<span class="g"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="6" cy="6" r="4.2"/><circle cx="6" cy="6" r="1.4" fill="currentColor" stroke="none"/></svg></span>'
        : '<span class="g"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 1.3 10 3v3c0 2.4-1.7 4-4 4.7C3.7 10 2 8.4 2 6V3Z"/></svg></span>';
    }
    /**
     * While a line is held: a band from the entry to the finger in the
     * level's colour, and the level's tag riding on the line — the web's
     * drag tag. Kept until the app clears it, so the price being asked about
     * is the one on screen; re-placed with the scale.
     */
    var dragLayer = document.getElementById('drag');
    var shown = null;
    var lastDrag = '';
    function placeDrag() {
      if (shown === null || series === null || chart === null) {
        if (lastDrag !== '') { dragLayer.innerHTML = ''; lastDrag = ''; }
        return;
      }
      var y = series.priceToCoordinate(Number(shown.price));
      var ey = series.priceToCoordinate(Number(shown.entry));
      var scale = chart.priceScale('right').width();
      var key = [shown.kind, shown.price, Math.round(y || -1), Math.round(ey || -1), scale].join('|');
      if (key === lastDrag) return;
      lastDrag = key;
      var colour = colours[shown.kind];
      var html = '';
      if (y !== null && ey !== null) {
        html += '<div class="zone" style="top:' + Math.min(y, ey) + 'px;height:' + Math.abs(y - ey) + 'px;right:' + scale +
          'px;background:' + wash[shown.kind] + ';border-color:' + colour + '"></div>';
      }
      if (y !== null) {
        html += '<div class="tag live ' + (shown.kind === 'STOP_LOSS' ? 'sl' : 'tp') + '" style="left:8px;top:' + y + 'px">' +
          glyph(shown.kind) + (shown.kind === 'STOP_LOSS' ? 'SL ' : 'TP ') + shown.price + '</div>';
      }
      dragLayer.innerHTML = html;
    }
    function drawPreview(kind, price, entry) {
      if (preview !== null) { series.removePriceLine(preview); preview = null; }
      shown = kind === null ? null : { kind: kind, price: price, entry: entry };
      placeDrag();
      if (kind === null) return;
      preview = series.createPriceLine({
        price: Number(price),
        color: colours[kind],
        lineWidth: 2,
        lineStyle: 3,
        axisLabelVisible: true,
        title: '',
      });
    }
    function yOf(event) {
      var box = document.getElementById('chart').getBoundingClientRect();
      return event.clientY - box.top;
    }
    var host = document.getElementById('chart');
    host.addEventListener('pointerdown', function (event) {
      if (series === null) return;
      var y = yOf(event);
      var best = null;
      for (var i = 0; i < current.length; i++) {
        var level = current[i];
        if (!level.drag) continue;
        var at = series.priceToCoordinate(Number(level.price));
        if (at === null) continue;
        var distance = Math.abs(at - y);
        if (distance <= GRAB_PX && (best === null || distance < best.distance)) {
          best = { level: level, distance: distance };
        }
      }
      if (best === null) return;
      grab = { level: best.level, kind: null, price: null };
      chart.applyOptions({ handleScroll: false, handleScale: false });
      event.stopPropagation();
      event.preventDefault();
    }, true);
    host.addEventListener('pointermove', function (event) {
      if (grab === null) return;
      var price = series.coordinateToPrice(yOf(event));
      if (price === null) return;
      grab.price = snap(price);
      grab.kind = kindAt(grab.level, grab.price);
      drawPreview(grab.kind, grab.price, grab.level.drag.entry);
      event.stopPropagation();
      event.preventDefault();
    }, true);
    function release(event) {
      if (grab === null) return;
      var done = grab;
      grab = null;
      chart.applyOptions({ handleScroll: true, handleScale: true });
      event.stopPropagation();
      if (done.kind === null || done.price === null) { drawPreview(null, null); return; }
      post({ type: 'level', positionId: done.level.drag.positionId, kind: done.kind, price: done.price });
    }
    host.addEventListener('pointerup', release, true);
    host.addEventListener('pointercancel', release, true);
    window.__clearPreview = function () { drawPreview(null, null); };
    /** Where a price sits on screen — for the walk that drags a line in a test. */
    window.__coordinate = function (price) {
      return series === null ? null : series.priceToCoordinate(Number(price));
    };

    /**
     * The tags of the positions' lines, beside the price scale. Each sits at
     * its line's exact height unless that would cover another; then it moves
     * just far enough, and a thin leader joins it to its line. Re-placed on
     * every frame the scale may have moved — cheaply, by comparing first.
     */
    var tagLayer = document.getElementById('tags');
    // The cross on a position's label: the app confirms, then closes.
    tagLayer.addEventListener('click', function (event) {
      var target = event.target;
      var id = target && target.getAttribute ? target.getAttribute('data-close') : null;
      if (id) post({ type: 'close', positionId: id });
    });
    var lastLayout = '';
    var TAG_GAP = 22;
    function placeTags() {
      if (series === null || chart === null) return;
      var items = [];
      for (var i = 0; i < current.length; i++) {
        var level = current[i];
        if (!level.tag) continue;
        var y = series.priceToCoordinate(Number(level.price));
        if (y === null) continue;
        items.push({ y: y, at: y, tag: level.tag, color: level.color });
      }
      items.sort(function (a, b) { return a.y - b.y; });
      for (var k = 1; k < items.length; k++) {
        if (items[k].at < items[k - 1].at + TAG_GAP) items[k].at = items[k - 1].at + TAG_GAP;
      }
      var height = tagLayer.clientHeight;
      for (var m = items.length - 1; m >= 0; m--) {
        var limit = m === items.length - 1 ? height - 10 : items[m + 1].at - TAG_GAP;
        if (items[m].at > limit) items[m].at = limit;
      }
      var scale = chart.priceScale('right').width();
      var layout = JSON.stringify([scale, items.map(function (t) { return [Math.round(t.y), Math.round(t.at), t.tag.text, t.tag.pnl || '']; })]);
      if (layout === lastLayout) return;
      lastLayout = layout;
      var html = '';
      for (var n = 0; n < items.length; n++) {
        var t = items[n];
        var text = String(t.tag.text).replace(/[&<>]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'; });
        if (Math.abs(t.at - t.y) > 1) {
          html += '<div class="leader" style="right:' + (scale + 2) + 'px;top:' + Math.min(t.y, t.at) + 'px;height:' +
            Math.abs(t.at - t.y) + 'px;background:' + t.color + '"></div>';
        }
        if (t.tag.closeId) {
          var esc = function (v) { return String(v).replace(/[&<>"]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'; }); };
          html += '<div class="tag pos ' + t.tag.tone + '" style="right:' + (scale + 4) + 'px;top:' + t.at + 'px">' +
            '<span class="seg v">' + (t.tag.tone === 'sell' ? '\u25bc ' : '\u25b2 ') + text + '</span>' +
            (t.tag.pnl ? '<span class="seg p ' + (t.tag.pnlUp ? 'up' : 'dn') + '">' + esc(t.tag.pnl) + '</span>' : '') +
            '<span class="seg x" data-close="' + esc(t.tag.closeId) + '" role="button" aria-label="Close position">\u00d7</span></div>';
        } else {
          html += '<div class="tag ' + t.tag.tone + '" style="right:' + (scale + 4) + 'px;top:' + t.at + 'px">' +
            (t.tag.tone === 'sl' ? glyph('STOP_LOSS') : t.tag.tone === 'tp' ? glyph('TAKE_PROFIT') : '') + text + '</div>';
        }
      }
      tagLayer.innerHTML = html;
    }
    (function frame() { placeTags(); placeDrag(); requestAnimationFrame(frame); })();

    /**
     * A moment over the chart, from the server's frame (the app sends only
     * this instrument's): where it happened, in the result's colour.
     */
    var fxLayer = document.getElementById('fx');
    window.__moment = function (m) {
      if (series === null || chart === null || !m) return;
      var height = fxLayer.clientHeight;
      var width = chart.timeScale().width();
      if (height <= 0 || width <= 0) return;
      var raw = m.price === null ? null : series.priceToCoordinate(Number(m.price));
      var y = Math.min(Math.max(raw === null ? height / 2 : raw, 28), height - 28);
      var colour = m.colour;
      var origin = width - 70;
      var esc = function (v) { return String(v).replace(/[&<>"]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'; }); };
      var style = '--fx:' + colour + ';--fxw:' + m.wash + ';';
      var html = '';
      if (m.kind === 'opened') {
        html += '<div class="fx sweep" style="' + style + 'top:' + y + 'px;left:0;width:' + width + 'px"></div>';
        html += '<div class="fx ring" style="' + style + 'top:' + y + 'px;left:' + origin + 'px"></div>';
        html += '<div class="fx ring late" style="' + style + 'top:' + y + 'px;left:' + origin + 'px"></div>';
      } else {
        html += '<div class="fx band" style="' + style + 'top:' + y + 'px;left:0;width:' + width + 'px"></div>';
      }
      if (m.burst) {
        html += '<div class="fx ring" style="' + style + 'top:' + y + 'px;left:' + origin + 'px"></div>';
        for (var i = 0; i < 12; i++) {
          var angle = (i / 12) * Math.PI * 2;
          var reach = i % 2 === 0 ? 56 : 36;
          html += '<div class="fx spark" style="' + style + 'top:' + y + 'px;left:' + origin + 'px;--dx:' +
            Math.round(Math.cos(angle) * reach) + 'px;--dy:' + Math.round(Math.sin(angle) * reach) + 'px;animation-delay:' + ((i % 3) * 40) + 'ms"></div>';
        }
      }
      html += '<div class="fx pill ' + (m.kind === 'opened' ? 'quiet rise' : m.winning ? 'rise' : 'jolt') + '" style="' + style +
        'top:' + y + 'px;left:' + (width / 2) + 'px"><span>' + esc(m.label) + '</span>' +
        (m.pnl ? '<span class="amt">' + esc(m.pnl) + '</span>' : '') + '</div>';
      var holder = document.createElement('div');
      holder.innerHTML = html;
      fxLayer.appendChild(holder);
      setTimeout(function () { if (holder.parentNode) holder.parentNode.removeChild(holder); }, 2600);
    };

    /** One bar, for the in-progress candle arriving on the socket. */
    window.__updateBar = function (bar) {
      ensure();
      if (series === null) return;
      empty.style.display = 'none';
      // Counted, so a check can see that the chart is being fed live.
      window.__liveBars = (window.__liveBars || 0) + 1;
      // A bar older than the newest drawn (a frame overtaken by a reload) is
      // refused by the library; it is simply not drawn.
      try {
        series.update({
          time: Math.floor(bar.time / 1000),
          open: Number(bar.open), high: Number(bar.high),
          low: Number(bar.low), close: Number(bar.close),
        });
      } catch (e) {}
    };

    ensure();
  })();
</script>
</body>
</html>`;
}

/**
 * JSON that is safe to place inside a `<script>` element.
 *
 * `JSON.stringify` does **not** escape `<`, so a string containing
 * `</script>` closes the surrounding element and everything after it is parsed
 * as HTML. Bar data comes from a market feed rather than from a trader, which
 * makes this unlikely rather than impossible — and "unlikely" is not a property
 * worth relying on for something that renders in a browser context holding a
 * session.
 *
 * U+2028 and U+2029 are escaped for a different reason: they are valid inside a
 * JSON string and are line terminators in JavaScript, so an unescaped one turns
 * the rest of the expression into a syntax error.
 *
 * Discovered by a test that assumed `JSON.stringify` already did this. It does
 * not.
 */
export function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** The call injected to replace the whole series. */
export function setBarsScript(bars: readonly ChartBar[]): string {
  return `window.__setBars(${scriptSafeJson(bars)}); true;`;
}

/** The call injected for a single live bar. */
export function updateBarScript(bar: ChartBar): string {
  return `window.__updateBar(${scriptSafeJson(bar)}); true;`;
}

/** One line on the chart: a position's entry, stop or target. */
export interface ChartLevel {
  readonly price: string;
  readonly color: string;
  readonly width: 1 | 2;
  readonly dashed: boolean;
  readonly title: string;
  /**
   * A position's label, drawn beside the price scale instead of on the canvas:
   * labels of several trades at nearby prices are spread apart so none hides
   * another, while each line stays at its exact price.
   */
  readonly tag?: {
    readonly text: string;
    readonly tone: 'buy' | 'sell' | 'sl' | 'tp';
    /** A position's P&L, in its account's currency, beside the size. */
    readonly pnl?: string;
    readonly pnlUp?: boolean;
    /** The position a cross on the label closes (after the app asks). */
    readonly closeId?: string;
  };
  /** Set on a position's lines: what a drag of this line may change. */
  readonly drag?: {
    readonly positionId: string;
    readonly kind: 'ENTRY' | 'STOP_LOSS' | 'TAKE_PROFIT';
    readonly side: 'BUY' | 'SELL';
    readonly entry: string;
  };
}

/** The call injected to redraw the position lines. */
export function setLevelsScript(levels: readonly ChartLevel[]): string {
  return `window.__setLevels(${scriptSafeJson(levels)}); true;`;
}

/** A moment drawn over the chart: where, in what colour, saying what. */
export interface ChartMoment {
  /** The news it is about, so the same moment is drawn once. */
  readonly id: string;
  readonly kind: 'opened' | 'target' | 'stop' | 'trail' | 'liquidated';
  readonly price: string | null;
  readonly label: string;
  /** The result, already formatted, or `null` for an opening. */
  readonly pnl: string | null;
  readonly winning: boolean;
  /** Sparks: a target, or a trailing stop that locked in a gain. */
  readonly burst: boolean;
  readonly colour: string;
  readonly wash: string;
}

/** The call injected to play a moment on the chart. */
export function momentScript(moment: ChartMoment): string {
  return `window.__moment && window.__moment(${scriptSafeJson(moment)}); true;`;
}

/** The call injected to take the drag preview away, after the trader answered. */
export const CLEAR_PREVIEW_SCRIPT = 'window.__clearPreview && window.__clearPreview(); true;';

/** Moves the bid and ask lines to the latest quote. */
export function setQuoteScript(bid: string, ask: string): string {
  return `window.__setQuote(${scriptSafeJson(bid)}, ${scriptSafeJson(ask)}); true;`;
}
