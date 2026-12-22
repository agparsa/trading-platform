# Market data

## The port

`MarketDataProvider` (`packages/market-core/src/provider.ts`) is the only market
interface the trading engine knows:

```ts
listInstruments(): Promise<readonly InstrumentDefinition[]>
getLatestTick(symbol): Promise<Tick | null>
getCandles(symbol, resolution, from, to): Promise<readonly Candle[]>
subscribe(symbol, listener): Unsubscribe
start(): Promise<void>
stop(): Promise<void>
```

Implementations:

| Implementation               | Purpose                                              |
| ---------------------------- | ---------------------------------------------------- |
| `InternalMarketSimulator`    | Development and load testing. Seeded, deterministic. |
| `ScriptedMarketDataProvider` | Tests. Plays an exact hand-written tick list.        |
| _(future)_ external adapter  | A real broker or LP feed.                            |

Swapping one for another must not require a single change inside the engine.
That is the whole point of the port.

## Determinism

The simulator owns **no timers**. `pump()` is called by whatever drives time — a
scheduler in the API process, a loop in a test — after the clock has advanced.
Combined with a seeded PRNG (`SeededRandom`, mulberry32), the same seed replays
the same market on every machine, forever.

A market that cannot be replayed cannot be used to reproduce a trading bug.

`MARKET_SIMULATOR_SEED` fixes the seed; `MARKET_SIMULATOR_TICK_MS` sets the
interval. The price path is a multiplicative random walk, so prices stay positive
and volatility scales with price. The spread widens with the size of each move,
the way it does around news.

## Quote freshness

```ts
isTickFresh(tick, now, { maxAgeMs: 5000 });
```

A price from 30 seconds ago is not a price. Executing against one is how a
platform gives money away during a feed outage, so staleness is a first-class
concept and `STALE_QUOTE` is a distinct error code. A tick timestamped in the
future is also rejected — that means clock skew, and it is equally unusable.

## Candles

`CandleAggregator` builds OHLCV from the **bid**, matching how price charts are
drawn on broker terminals: the chart shows what a long would be marked at, not
the mid. Mixing bid candles with mid-priced P&L is a reliable source of "the
chart says I was in profit" support tickets.

Buckets are aligned to the epoch grid, not to the first tick received, so two
processes aggregating the same stream produce identical candles. Out-of-order
ticks are reported rather than silently folded into the wrong bucket.

Resolutions: `1`, `5`, `15`, `30`, `60`, `240`, `1D` — the string form the
charting datafeed expects.

## Sessions

## What a day is here — three answers, on purpose and not interchangeable

| Surface                                                                    | A day is                                       | Where                                   |
| -------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------- |
| today's P&L, a `DAY` order's expiry, the swap accrual key, a report window | midnight in `TRADING_SERVER_TIMEZONE`          | `startOfTradingDay` / `endOfTradingDay` |
| a session window                                                           | the **instrument's own** IANA zone, per symbol | `MarketSession.timezone`                |
| a `1D` candle                                                              | **midnight UTC, always**                       | `bucketStart`, on the epoch grid        |

The third is the one a reader would not guess, and it is worth saying out loud
because nothing else in this platform works that way. `bucketStart` aligns to
the epoch grid — its own comment says so, so the code is honest — but the
consequence was unstated: **the daily bar ignores the trading server's timezone
entirely.** On a broker at UTC+2, the ordinary FX arrangement, the daily candle
opens at 02:00 local while everything else the trader sees rolls over at
midnight local. `H4` sits on the same grid, so the last four-hour bar of a local
day straddles that day's boundary.

`TRADING_SERVER_TIMEZONE` is `UTC` in both shipped examples, so today all three
agree. They stop agreeing the moment the broker timezone is set.

**Whether to change it is a decision, not a defect to fix quietly.** Stored
`candles` rows are keyed by `(symbol, resolution, bucket start)`, so moving the
daily boundary is a migration and a backfill of every historical bar, and it
changes what every chart has shown until now.
`packages/market-core/src/day-boundary.test.ts` pins the current behaviour so a
change has to be deliberate; it deliberately does **not** assert that the UTC
grid is right.

`MarketSession` rows store weekly windows in an explicit IANA timezone, per
symbol. The timezone is stored on the row rather than inherited from the server,
so changing the server's timezone cannot silently move every session. Metals and
FX run Sunday 22:00 → Friday 21:00 UTC; crypto never closes.

## The integrity gate

Every tick passes `TickGate` (`@tp/market-core`) before it becomes a price.
`MarketFeedService.ingest` is the only door, and it is the only door for the
built-in simulator, for the relay on a non-ingesting instance, and for any
external provider adapter that pushes.

Seven ways a tick is refused, in two groups.

**Impossible data — never accepted, however often it repeats.**

| Reason         | What it means                                        |
| -------------- | ---------------------------------------------------- |
| `MALFORMED`    | bid, ask or timestamp is not a number                |
| `NON_POSITIVE` | a price at or below zero                             |
| `CROSSED`      | ask not above bid                                    |
| `OUT_OF_ORDER` | older than the tick already accepted for that symbol |
| `FUTURE`       | timestamped beyond `MARKET_MAX_FUTURE_SKEW_MS` ahead |

**Implausible markets — refused, then followed.**

| Reason   | Threshold                                                     |
| -------- | ------------------------------------------------------------- |
| `SPREAD` | spread over `MARKET_MAX_SPREAD_RATIO` of the mid              |
| `SPIKE`  | mid moved over `MARKET_MAX_JUMP_RATIO` between accepted ticks |

After `MARKET_REANCHOR_AFTER` consecutive rejections of the second kind, the
gate accepts the next tick and re-anchors on it, logging loudly and counting it
in `tp_market_ticks_reanchored_total`.

That re-anchoring is the part worth arguing about, so here is the argument: a
guard that never re-opens freezes the price. The engine then marks positions,
computes margin and evaluates stops against an anchor that stopped moving —
silently, and with every appearance of working. A market really can gap 10% and
really can open with a spread five times normal. When it does, following it is
the safe direction; refusing forever is not.

The first group never re-anchors, because a crossed book is not a market
condition and accepting one after five repetitions would only corrupt prices
more slowly.

### What a rejection is not

It is a statement about the **feed**. Nothing in this path closes a position,
breaches an account or fails an order — §26's rule that an API fault must not be
read as a rule violation applies to the price stream too. The worst a rejection
does is leave the previous price standing, and `QuoteService.requireFresh` is
what decides whether that price is still fit to trade on.

### Ordering, twice

`QuoteService.publish` also refuses a tick older than the one it holds, and
returns `false` when it does. That is deliberate duplication: "the newest tick
wins" is a property of the quote, not of any one caller, and `publish` is
reachable from the ingest loop, the relay, and tests.

### Conversion rates must be fresh

`ConversionService` reads through `requireFresh`, not `latest`. A conversion
rate is not a display figure — it multiplies P&L, margin and exposure on every
position quoted in a foreign currency. An hour-old rate does not make those
numbers slightly stale; it makes them wrong by however far the currency has
moved, and nothing on screen or in the ledger would say so. A stale rate
therefore behaves exactly like a missing one, and the caller refuses.

USDJPY exists in the seed for this reason. It is the first instrument not quoted
in USD, which makes the conversion path the ordinary case rather than the
untested one. `apps/api/test/integration/conversion.test.ts` holds the figures.

### Relaying to non-ingesting instances

Exactly one process may pull from the provider, or candle volume is counted
twice. Every other instance still runs valuations, serves `GET /market/quotes`
and pushes account frames to its own sockets — so it subscribes to `market:ticks`
and feeds what arrives through the same gate. It does not re-publish (that would
echo forever) and does not persist candles (the ingesting instance owns those
rows).

`market:ticks` was being published to and nothing was listening. That was
survivable only while nothing had been scaled past one instance.

### Health

`GET /health/market` reports the age of the newest tick, how many instruments
are priced, how many ticks have been rejected, and — by name — which instruments
are currently in a rejection run.

It is deliberately **not** part of `/ready`. A process pulled out of the load
balancer because the upstream feed stopped is a process that cannot serve
history, account state or the ledger either, and traders would lose the screen
that tells them what has happened. Alert on it; do not route on it.

## Real prices (live sources)

The simulator invents a market. An instrument can instead follow a real one:
`LiveFeedService` listens on a venue's WebSocket and hands each quote to
`MarketFeedService.ingest` — the same seam, integrity gate and fan-out as every
other tick. Off unless configured.

| Variable                 | Example                         | Source                                                                                      |
| ------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------- |
| `MARKET_LIVE_BINANCE`    | `BTCUSD:btcusdt,ETHUSD:ethusdt` | Binance's public best bid/ask (`<symbol>@bookTicker`). No key.                              |
| `MARKET_LIVE_TWELVEDATA` | `EURUSD:EUR/USD,XAUUSD:XAU/USD` | Twelve Data price stream. Needs `TWELVEDATA_API_KEY`. **Pending verification** — see below. |

Pairs are `PLATFORMCODE:venue-symbol`. What holds:

- **A covered instrument is never simulated**, even while its source is down.
  An outage shows as a stale price, which `requireFresh` refuses to trade on —
  not as an invented price that looks alive.
- At most four ticks a second per instrument reach the platform; a book ticker
  prints far more often, and every tick is evaluated against every stop.
- The bid is rounded down and the ask up to the instrument's precision, so
  rounding cannot cross the book.
- A dropped socket reconnects with a growing pause (1s to 30s) and is logged
  as a transport fault. It is never a market event.
- Only the ingesting instance listens; the others relay, as with the simulator.

**Binance.** The default host is `wss://data-stream.binance.vision`, Binance's
market-data-only endpoint: `stream.binance.com` and `api.binance.com` refuse
connections from the United States, where the production server is. The pairs
are quoted in **USDT**, a dollar stablecoin — close to the dollar and not the
dollar. `BTCUSD` here is therefore BTC/USDT's book; say so to anyone who
compares it with a USD venue to the cent.

**Twelve Data.** Written from the published documentation
(`wss://ws.twelvedata.com/v1/quotes/price`, `{"action":"subscribe",...}`,
price events with `bid`/`ask` "where available") and **not yet run against a
live key**. When a price arrives without a bid and ask, the platform quotes its
own half-spread around it. Their free plan is limited to one connection, eight
"trial" symbols, and evaluation use; showing prices to traders needs a paid
plan. No free feed was found (November 2026) that licenses forex and metals
quotes for display: Tiingo's free plan is "internal use only", Twelve Data's is
a trial. Until a licensed feed is chosen, forex and metals stay simulated, and
`MARKET_SIMULATOR_PRICES` can set the level the simulation reverts to.

**Switching an instrument from simulated to live moves its price to the real
one at once.** The integrity gate refuses the jump, then re-anchors after
`MARKET_REANCHOR_AFTER` consecutive ticks; open positions are revalued at the
real price, and stops and stop-outs act on it. The chart shows the step.

## Why a price can be wrong, and what the screen says

Audited 13 Nov 2026 against the code paths. Decimals come from each symbol's
`pricePrecision` (forex 5, JPY 3, gold 2, silver 3, crypto 2). Bid and ask arrive
separately on every quote. The chart draws bid candles, and the quick ticket
shows the bid on Sell and the ask on Buy, so the gap between the chart and a buy
fill is the spread. Units and caching are not the cause.

The cause is the **source**. Without a configured live feed, instruments are
priced by the internal simulator, which is anchored at seed prices and drifts
away from the real market. BTCUSD and ETHUSD can take real quotes from
Binance's public book ticker (`MARKET_LIVE_BINANCE`). Forex and metals need a
licensed feed. Twelve Data's adapter is written and pending verification on a
paid key, and the broker's own feed is better still once a broker integration
exists. A TradingView chart shows TradingView's data inside its widget, but that
grants no right to that data as a price feed. Executable prices always come from
this server's engine.

A quote that has not changed for 10 s while the market is open is marked
**Delayed** on the chart header, and the phone's quick ticket warns that the
price may be out of date (`lib/use-stale.ts`). That is twice the server's
`QUOTE_MAX_AGE_MS`, past which the engine refuses to trade on the quote. A lost
socket shows on the connection badge and as a sticky toast.

## Matching TradingView (OANDA and Binance)

TradingView offers no price API for a platform to trade on, and its terms do
not allow taking its prices for that purpose. A TradingView symbol does name its
source, though. `BINANCE:BTCUSDT` is Binance, and `OANDA:XAUUSD` or
`OANDA:EURUSD` is OANDA. Following the same sources makes the terminal agree
with a TradingView chart of the same symbol.

- **Crypto (Binance).** Since 14 Nov 2026 production follows BTCUSD and ETHUSD
  from Binance's public book ticker
  (`MARKET_LIVE_BINANCE=BTCUSD:btcusdt,ETHUSD:ethusdt`, only in the
  `api-ingest` container). Checked on switch-on: the platform's BTCUSD was
  65903.12 / 65903.13 while Binance's REST book ticker read 65898.04 / 65898.05
  moments later. The spread is Binance's own, about one cent, because no markup
  is configured.
- **Gold, silver and forex (OANDA v20).** `MARKET_LIVE_OANDA` (for example
  `XAUUSD:XAU_USD,XAGUSD:XAG_USD,EURUSD:EUR_USD`), `OANDA_API_KEY` (the
  account's personal access token, a file-backed secret), `OANDA_ACCOUNT_ID`,
  and `OANDA_ENVIRONMENT` (`practice` or `live`). The feed reads
  `GET /v3/accounts/{id}/pricing/stream` line by line
  (`market/http-line-stream.ts`) and takes the top bid and ask from each price
  line. Heartbeats arrive every 5 s, so a stream silent for 20 s is closed and
  reconnected. The token travels in the `Authorization` header and is never
  logged. OANDA streams at most four prices a second per instrument and allows
  20 streams per IP. The parser follows the documented lines, which carry
  `status` but not `type` or `tradeable`; the schema lists both, so neither is
  required and a non-tradeable status is refused. It is **pending verification
  against a live stream**. Redisplaying OANDA's prices to clients is a matter
  for OANDA's agreement with the firm, not something this code decides.

## fastFOREX (forex and metals, bid/ask, polled)

Checked against the live API on 14 Nov 2026 with a 7-day trial key, which has
a 1,000,000-call monthly quota:

| Endpoint                                 | Answer                                                                        |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| `GET /usage`                             | 200, `monthly_quota`, `current_period.remaining_quota`                        |
| `GET /fetch-multi`, `GET /fetch-one`     | 200, **midpoint only** (`results` / `result`) — never used as a dealing price |
| `GET /fx/quote?pairs=EURUSD,…`           | 200, `bid`, `ask`, `tsp` (string, Unix ms), `size` 1                          |
| `GET /metals/quote?instruments=XAUUSD,…` | 200, `bid`, `ask`, `mid`, `spread`, `tsp` (number), `unit` `oz_t`             |

The WebSocket (`wss://fastforex.wsdx.io`) requires the Premium + WebSockets plan.
It is documented but has not been confirmed for this key, so it is **not**
implemented. Prices are polled instead.

Configuration:

- `MARKET_LIVE_FASTFOREX=EURUSD:EURUSD,…,XAUUSD:XAUUSD` maps platform code to
  fastFOREX instrument. Metals (`XAU`, `XAG`, `XPT`, `XPD`) go to
  `/metals/quote`, everything else to `/fx/quote`, ten instruments a call.
- `FASTFOREX_API_KEY` is a file-backed secret, sent in the `X-API-Key` header
  and never logged. `FASTFOREX_POLL_MS` defaults to 6000. At start-up the month
  (2 calls × one every 6 s = 864,000) is checked against
  `FASTFOREX_MONTHLY_QUOTA`, and a source that would overrun it is not started.
- **Polled only while an instrument it serves is in session.** Before each
  round the poll asks whether any of fastFOREX's instruments is inside its
  trading session; while none is — Friday night to Sunday night — the round is
  skipped and costs nothing. Production's own usage showed why: about 41,000
  calls a day went on through the weekend, every answer a price `ingest`
  discards outside the session, a quarter of the monthly quota for nothing.
- A 401, 403, 429, 5xx or network failure closes the poll, and the live feed
  reconnects with its 1→30 s pause.
- Only a quote with **both** a bid and an ask becomes a tick. An FX quote for a
  `size` other than 1, or a metal in a unit other than troy ounces, is skipped
  rather than rescaled. A repeated quote (same `tsp`) is ingested once.
- The tick's time is the source's `tsp`. Outside an instrument's session no tick
  is published at all, so over the weekend the forex instruments hold Friday's
  last price and refuse to trade (`ingest` → `isSessionOpen`).
- A polled price is older than a streamed one, so freshness is per instrument:
  `QUOTE_MAX_AGE_OVERRIDES=EURUSD:15000,…` (see `QuoteService.maxAgeMs`).
  Without an override, a 6 s poll would refuse roughly every other order under
  the default 5 s.

Run end to end in the development container against the live API: the start-up
log read "fastforex: 6 instrument(s), 2 call(s) every 6000 ms (about 864000 of
1000000 a month)" and "fastforex: live feed connected". XAUUSD became
3881.93 / 3886.08, Friday's close. The key appeared nowhere in the log.

**What the switch would do — measured first.**
`./scripts/price-switch-impact.sh --price XAUUSD=3884.01 --price EURUSD=1.10232`
is read-only and runs on the host, in the migrate image. For each position open
in the named instruments, it prints the position's value at the stored price
and at the given one, and whether its stop loss or take profit would be
crossed. Per account, it prints the balance against the balance plus those
figures, and marks any account left with nothing. The given price serves as the
exit price for both sides, so every figure is an estimate within a spread. A
cross that is not a USDxxx pair in a USD account gets no figure rather than a
guessed conversion.

**Before switching an instrument from the simulator to a real source:** the
simulator's gold stood near 4583 and the real price near 3884. Switching moves
every open position on that instrument to the real price at once, which can
trigger stops and stop-outs, and the stored candles before the switch are
simulated history. Close or settle open positions on those instruments first,
and decide what to do with the simulated candles, before the switch.

## Bitycle (relayed exchange prices) — pending verification

Written on 22 Dec 2026 from Bitycle's published documentation
(docs.bitycle.com, "Market Price"). **It has not been run against a live
token**, and it is off until it is configured.

| Setting               | Value                                                                       |
| --------------------- | --------------------------------------------------------------------------- |
| `MARKET_LIVE_BITYCLE` | `BTCUSD:binance_spot/BTCUSDT,ETHUSD:binance_spot/ETHUSDT` — source / market |
| `BITYCLE_TOKEN`       | a file-backed secret, sent in the `X-Bitycle-Token` header, never logged    |
| `BITYCLE_WS_URL`      | `wss://streamer.bitycle.com/ws/market_data` unless they say otherwise       |

- **What it covers.** The documented sources are exchanges (Binance, Bybit,
  KuCoin, Nobitex and others) and two Tehran markets. No page read shows gold,
  silver or forex against the dollar. `alpari` is in the list of sources, with
  no instruments given. Ask Bitycle before planning XAUUSD or EURUSD on it.
- **It is a last price.** A message carries the source, the market and one
  number: no bid, no ask, no time. The platform quotes its own half-spread
  around it and dates it on arrival. An instrument with no configured spread
  is refused at start-up. For BTCUSD and ETHUSD, Binance's own book ticker,
  already followed, is the better source: it has the real bid and ask.
- **One source an instrument.** An instrument Binance already prices stays
  Binance's, with a warning in the log. To move it, take it out of
  `MARKET_LIVE_BINANCE`.
- **No heartbeat is documented**, so a socket silent for 60 s is closed and
  opened again.
- **Not documented:** candle history over REST, rate limits, error messages,
  and whether the socket's token is the REST key. The token is not
  self-service; it comes from business@bitycle.com.

## Watching the sources (admin and metrics)

**Admin → Market data** (`/admin/market-data`, `INSTRUMENTS_READ`) refreshes
every 5 s and has two tables:

- **Sources.** Each live source with its state (connecting, connected or
  disconnected), since when, its instruments, ticks, the time of the last tick,
  the source lag (how old the tick's own time was on arrival), reconnections,
  and the last error. The error is kept as a short reason with any address
  replaced by `<url>`, so no key can appear. A polled source that is refused
  keeps the provider's own reason beside the status — `HTTP 401: No active
subscription…` rather than `HTTP 401` — on one line, at most 160 characters,
  with anything shaped like a key masked (`refusalOf` in `http-poll.ts`).
- **Instruments.** Every instrument with the source pricing it,
  **simulator** when no live source covers it, or **none** when it has no price at
  all (an instrument just added, before its source is configured). Its bid, ask, age, its own age
  limit, and whether the price is fit to trade on — the engine's own judgement.

The ingesting instance is the only one holding the sockets. It writes the
sources' state to Redis (`market:providers`, expiring after 120 s) on every
change of state, and at most every 2 s for traffic. Whichever instance serves the
admin reads it from there. If nothing is written, the screen says so and does not
invent a state.

Metrics (Prometheus, same registry):

- `tp_market_provider_up{provider}`: 1 while connected.
- `tp_market_provider_reconnects{provider}`: reconnections since the ingester
  started.
- `tp_market_provider_last_tick_timestamp_seconds{provider}`. Alert on
  `time() - tp_market_provider_last_tick_timestamp_seconds > 60` while the
  market is open.

Together with the existing `tp_market_ticks_total{symbol}` and
`tp_quote_age_seconds{symbol,purpose}`, these cover connection health, quote age
and reconnections.

## Adding an instrument

**Admin → Instruments → Add instrument** (`POST /admin/instruments`,
`INSTRUMENTS_MANAGE`, platform only, audited as `instrument.created`) creates
SOLUSD, a new pair, or similar, **suspended**. The form starts from a coin, a
pair or a metal template, and every field can be edited. The server refuses a
contract that does not hang together: a tick finer than the price decimals, a
volume step finer than the volume decimals, a minimum above the maximum, or a
margin rate above 1. The trading week is a preset. Crypto is always open; forex
and metals run from Sunday 22:00 to Friday 21:00 UTC.

Then give it a source, for example `MARKET_LIVE_BINANCE=…,SOLUSD:solusdt`, and
restart the ingester. Resume trading from its row once **Market data** shows
its price live.

## Where a bar came from

Every tick carries its source. A live feed's is the feed's name (`binance`,
`fastforex`, `oanda`, `twelvedata`), and the simulator's is
`internal-simulator`. Each bar records it in `candles.source`, which is
`mixed` for the bucket in which the source changed — the bar a switch from the
simulator to a real feed lands in. Bars written before the column existed have
`null` ("not recorded"); nothing is backfilled by guesswork. `GET
/market/candles` returns `source` when it is known.

The chart shows **Simulated** when any bar on screen came from the simulator or
is mixed, so simulated history is never shown as if it were a market's.
Deleting the simulated history of an instrument that has been switched to a
real feed is an operator's decision, taken with a backup. It is not done
automatically.
