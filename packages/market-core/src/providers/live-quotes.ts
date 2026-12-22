import { Decimal, toDecimal } from '@tp/financial-core';
import type { Tick } from '../types';

/**
 * Real prices from outside, turned into the platform's `Tick`.
 *
 * Pure functions: a venue's message in, a tick or nothing out. The sockets,
 * the reconnecting and the clock live in the API (`LiveFeedService`); what is
 * here can be tested against the exact payloads the venues document, and is.
 *
 * A message that is not a quote, names an instrument the platform was not
 * told to follow, or carries a price that is not a positive number, is
 * nothing — never a guess. `MarketIntegrityService` then judges the tick as it
 * judges every other.
 */

/** Which platform instrument a venue's symbol is, e.g. `btcusdt` → `BTCUSD`. */
export type SymbolMap = Readonly<Record<string, string>>;

/**
 * `BTCUSD:btcusdt,ETHUSD:ethusdt` → `{ btcusdt: 'BTCUSD', ethusdt: 'ETHUSD' }`.
 *
 * Written platform-code first, because that is what an operator reads down a
 * list for. The venue's symbol is kept exactly as written: Binance's are lower
 * case in stream names, Twelve Data's are `EUR/USD`.
 */
export function parseSymbolMap(text: string): SymbolMap {
  const map: Record<string, string> = {};
  for (const pair of text.split(',')) {
    const [code, venue] = pair.split(':').map((part) => part.trim());
    if (code === undefined || venue === undefined || code === '' || venue === '') continue;
    map[venue] = code;
  }
  return map;
}

function positive(value: unknown): Decimal | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const number = toDecimal(text);
  return number.greaterThan(0) ? number : null;
}

function tick(
  symbol: string,
  bid: Decimal,
  ask: Decimal,
  precision: number,
  timestamp: number,
): Tick | null {
  // Rounded away from each other, so rounding can never cross the book.
  const b = bid.toDecimalPlaces(precision, Decimal.ROUND_DOWN);
  const a = ask.toDecimalPlaces(precision, Decimal.ROUND_UP);
  if (!b.greaterThan(0) || a.lessThan(b)) return null;
  return {
    symbol,
    bid: b.toFixed(precision),
    ask: a.toFixed(precision),
    timestamp,
    volume: '0',
  };
}

/**
 * Binance's best bid and ask, from the public `<symbol>@bookTicker` stream.
 *
 * Documented payload (combined streams wrap it in `{ stream, data }`):
 * `{"u":400900217,"s":"BNBUSDT","b":"25.35190000","B":"31.21","a":"25.36520000","A":"40.66"}`.
 * It carries no time, so the time is when it arrived. The pairs are quoted in
 * USDT, a dollar stablecoin: close to, and not the same thing as, the dollar —
 * `docs/market-data.md` says so where an operator will read it.
 */
export function tickFromBinanceBookTicker(
  raw: string,
  symbols: SymbolMap,
  precisionOf: (code: string) => number | undefined,
  now: number,
): Tick | null {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  const body =
    typeof message === 'object' && message !== null && 'data' in message
      ? (message as { data: unknown }).data
      : message;
  if (typeof body !== 'object' || body === null) return null;
  const { s, b, a } = body as { s?: unknown; b?: unknown; a?: unknown };
  if (typeof s !== 'string') return null;
  const code = symbols[s.toLowerCase()];
  if (code === undefined) return null;
  const precision = precisionOf(code);
  const bid = positive(b);
  const ask = positive(a);
  if (precision === undefined || bid === null || ask === null) return null;
  return tick(code, bid, ask, precision, now);
}

/**
 * A Twelve Data price event, from `wss://ws.twelvedata.com/v1/quotes/price`.
 *
 * Documented fields: `event: "price"`, `symbol`, `timestamp` (UNIX seconds),
 * `price`, and — "where available" — `bid` and `ask`. With a bid and an ask
 * the tick is theirs. With only a price the platform quotes its own spread
 * around it (`halfSpreadOf`), which is what a dealing desk does with a mid and
 * is stated as such; with no configured spread there is no tick.
 *
 * PENDING VERIFICATION: written from the published documentation, not yet run
 * against a live key. See `docs/market-data.md`.
 */
export function tickFromTwelveDataPrice(
  raw: string,
  symbols: SymbolMap,
  precisionOf: (code: string) => number | undefined,
  halfSpreadOf: (code: string) => string | undefined,
  now: number,
): Tick | null {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof message !== 'object' || message === null) return null;
  const event = message as {
    event?: unknown;
    symbol?: unknown;
    price?: unknown;
    bid?: unknown;
    ask?: unknown;
    timestamp?: unknown;
  };
  if (event.event !== 'price' || typeof event.symbol !== 'string') return null;
  const code = symbols[event.symbol];
  if (code === undefined) return null;
  const precision = precisionOf(code);
  if (precision === undefined) return null;
  const at =
    typeof event.timestamp === 'number' && Number.isFinite(event.timestamp)
      ? Math.min(now, Math.round(event.timestamp * 1000))
      : now;

  const bid = positive(event.bid);
  const ask = positive(event.ask);
  if (bid !== null && ask !== null) return tick(code, bid, ask, precision, at);

  const price = positive(event.price);
  const half = positive(halfSpreadOf(code));
  if (price === null || half === null) return null;
  return tick(code, price.minus(half), price.plus(half), precision, at);
}

/**
 * A Bitycle market price (`MP`), from `wss://streamer.bitycle.com/ws/market_data`.
 *
 * Documented shape (docs.bitycle.com, "Market Price"): an envelope
 * `{ type: 'mp', d: { f, s, p } }` — `f` the source (`binance_spot`), `s` the
 * market (`BTCUSDT`), `p` the last price, a number. It carries **no bid, no ask
 * and no time**. So the platform quotes its own half-spread around the price,
 * as it does for Twelve Data's lone price, and dates it on arrival; with no
 * configured spread there is no tick.
 *
 * The map is keyed `source/market`, because Bitycle relays the same market
 * from many exchanges and a price is only comparable with its own.
 *
 * PENDING VERIFICATION: written from the published documentation, not yet run
 * against a live token. See `docs/market-data.md`.
 */
export function tickFromBitycleMarketPrice(
  raw: string,
  symbols: SymbolMap,
  precisionOf: (code: string) => number | undefined,
  halfSpreadOf: (code: string) => string | undefined,
  now: number,
): Tick | null {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof message !== 'object' || message === null) return null;
  const { type, d } = message as { type?: unknown; d?: unknown };
  if (type !== 'mp' || typeof d !== 'object' || d === null) return null;
  const { f, s, p } = d as { f?: unknown; s?: unknown; p?: unknown };
  if (typeof f !== 'string' || typeof s !== 'string') return null;
  const code = symbols[`${f}/${s}`];
  if (code === undefined) return null;
  const precision = precisionOf(code);
  const price = positive(p);
  const half = positive(halfSpreadOf(code));
  if (precision === undefined || price === null || half === null) return null;
  return tick(code, price.minus(half), price.plus(half), precision, now);
}

/**
 * The messages that subscribe to each mapped market's price, one per market —
 * the documented `subscribe_market_price`. A venue not written `source/market`
 * has no message, and the caller says so.
 */
export function bitycleSubscriptions(symbols: SymbolMap): string[] {
  return Object.keys(symbols).flatMap((venue) => {
    const [source, market, ...rest] = venue.split('/');
    if (!source || !market || rest.length > 0) return [];
    return [JSON.stringify({ message_type: 'subscribe_market_price', data: { market, source } })];
  });
}

/**
 * At most one tick per instrument per interval, and always the latest.
 *
 * A book ticker prints hundreds of times a second in a busy market. The
 * platform evaluates every stop against every tick it ingests and writes each
 * to Redis; four a second is a live price, four hundred is a denial of service
 * on itself. Nothing is averaged — a tick that is let through is one the venue
 * sent.
 */
export class TickThrottle {
  private readonly last = new Map<string, number>();

  constructor(private readonly minIntervalMs: number) {}

  admit(tick: Tick): boolean {
    const previous = this.last.get(tick.symbol);
    if (previous !== undefined && tick.timestamp - previous < this.minIntervalMs) return false;
    this.last.set(tick.symbol, tick.timestamp);
    return true;
  }
}

/**
 * An OANDA v20 price, from `GET /v3/accounts/{accountID}/pricing/stream` — the
 * feed TradingView's `OANDA:` symbols show, so a terminal following it agrees
 * with a TradingView chart of the same instrument.
 *
 * Documented stream line (developer.oanda.com, pricing endpoint):
 * `{"asks":[{"liquidity":10000000,"price":"1.11704"}],"bids":[{"liquidity":10000000,"price":"1.11690"}],"closeoutAsk":"1.11708","closeoutBid":"1.11686","instrument":"EUR_USD","status":"tradeable","time":"2016-09-20T15:05:47.960449532Z"}`.
 * Heartbeats, `{"type":"HEARTBEAT","time":…}` every five seconds, are not
 * quotes. The schema also lists `type: "PRICE"` and `tradeable`, which the
 * documented stream lines omit, so neither is required: a line is a price if
 * it has an instrument and a top-of-book bid and ask, and it is refused if it
 * says it is not tradeable (`tradeable: false`, or a `status` other than
 * `tradeable`). The best bucket is the first. The time is RFC 3339 with
 * nanoseconds, cut to milliseconds and never later than now.
 *
 * PENDING VERIFICATION against a live stream: written from the published
 * documentation, which disagrees with itself on `type` and `tradeable`.
 */
export function tickFromOandaPrice(
  raw: string,
  symbols: SymbolMap,
  precisionOf: (code: string) => number | undefined,
  now: number,
): Tick | null {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof message !== 'object' || message === null) return null;
  const m = message as {
    type?: unknown;
    instrument?: unknown;
    time?: unknown;
    status?: unknown;
    tradeable?: unknown;
    bids?: unknown;
    asks?: unknown;
  };
  if (m.type !== undefined && m.type !== 'PRICE') return null;
  if (typeof m.instrument !== 'string') return null;
  if (m.tradeable === false) return null;
  if (m.status !== undefined && m.status !== 'tradeable') return null;
  const code = symbols[m.instrument];
  if (code === undefined) return null;
  const precision = precisionOf(code);
  const best = (side: unknown): Decimal | null =>
    Array.isArray(side) && typeof side[0] === 'object' && side[0] !== null
      ? positive((side[0] as { price?: unknown }).price)
      : null;
  const bid = best(m.bids);
  const ask = best(m.asks);
  if (precision === undefined || bid === null || ask === null) return null;
  let at = now;
  if (typeof m.time === 'string') {
    const parsed = Date.parse(m.time.replace(/(\.\d{3})\d+/, '$1'));
    if (Number.isFinite(parsed)) at = Math.min(parsed, now);
  }
  return tick(code, bid, ask, precision, at);
}

/**
 * fastFOREX bid/ask quotes, from `GET /fx/quote?pairs=…` (Extra plan and up)
 * or `GET /metals/quote?instruments=…` (Premium and up).
 *
 * Documented shapes (fastforex.io/docs, API reference):
 * - `/fx/quote`: `{"quotes":{"EURUSD":{"bid":"1.2145","ask":"1.2146","tsp":"1739305030072","size":1}},"ms":8}`
 *   — `tsp` is Unix milliseconds as a string; `size` is the units of the base
 *   the quote is for.
 * - `/metals/quote`: `{"quotes":{"XAUUSD":{"bid":"4127.32","ask":"4127.65","mid":"4127.49","spread":"0.33","tsp":1793870621899,…,"unit":"oz_t",…}},"source":"otc_aggregate","ms":8}`
 *   — `tsp` is a number; `ask`, `mid` and `spread` are absent when there is
 *   no ask.
 * Both confirmed against the live API on 14 Nov 2026 with a trial key.
 *
 * Only a quote with both a bid and an ask becomes a tick: the midpoint
 * endpoints (`/fetch-*`) are never turned into a dealing price. An FX quote
 * for more than one unit (`size` ≠ 1) and a metal quoted in anything but troy
 * ounces are skipped rather than rescaled. The time is the source's, never
 * later than now. `seen` remembers each instrument's last source time, so a
 * poll that returns the same quote again yields nothing new.
 */
export function ticksFromFastForexQuotes(
  raw: string,
  symbols: SymbolMap,
  precisionOf: (code: string) => number | undefined,
  now: number,
  seen?: Map<string, number>,
): Tick[] {
  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return [];
  }
  if (typeof message !== 'object' || message === null) return [];
  const quotes = (message as { quotes?: unknown }).quotes;
  if (typeof quotes !== 'object' || quotes === null) return [];
  const ticks: Tick[] = [];
  for (const [venue, value] of Object.entries(quotes as Record<string, unknown>)) {
    const code = symbols[venue];
    if (code === undefined || typeof value !== 'object' || value === null) continue;
    const q = value as {
      bid?: unknown;
      ask?: unknown;
      tsp?: unknown;
      size?: unknown;
      unit?: unknown;
    };
    if (q.size !== undefined && q.size !== 1) continue;
    if (q.unit !== undefined && q.unit !== 'oz_t') continue;
    const precision = precisionOf(code);
    const bid = positive(q.bid);
    const ask = positive(q.ask);
    if (precision === undefined || bid === null || ask === null) continue;
    const tsp = typeof q.tsp === 'number' ? q.tsp : typeof q.tsp === 'string' ? Number(q.tsp) : NaN;
    if (!Number.isFinite(tsp) || tsp <= 0) continue;
    const at = Math.min(Math.trunc(tsp), now);
    if (seen !== undefined) {
      if (seen.get(code) === at) continue;
      seen.set(code, at);
    }
    const made = tick(code, bid, ask, precision, at);
    if (made !== null) ticks.push(made);
  }
  return ticks;
}

/** Whether a fastFOREX instrument is a metal (`/metals/quote`) rather than FX (`/fx/quote`). */
export function isFastForexMetal(venue: string): boolean {
  return /^X(AU|AG|PT|PD)[A-Z]{3}$/.test(venue);
}
