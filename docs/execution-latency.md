# Execution latency

The goal set for order execution is **5 ms inside the server**. This page
records what an order spends its time on, what was changed, and what remains.
Every figure was measured with `pnpm latency` (`scripts/execution-latency.ts`)
and the server's own histograms (`tp_order_stage_seconds`,
`tp_order_ack_seconds`, `tp_http_request_duration_seconds`). The box was the
2-vCPU development container, with Postgres, Redis, the API and the probe all
sharing it, so absolute numbers are higher than on a dedicated server. The
ratios are what carry over.

5 ms is a server figure. A phone adds its own network round trip on top: tens
of milliseconds from Iran to the server, and more on mobile data. No server-side
change removes that.

## One read, one statement

A market order, a close and a change of stop are each **one read and one
write** (December 2026). Before that a market order was about seventeen trips to
the database, one after the other, and the answer waited for all of them.

```
 request
   │
   ├─ authenticate            token, person and address rules from memory
   ├─ READ, one statement     account, access, settings, limits, fee rate, open
   │                          positions, and what is stored under the key
   ├─ decide                  every rule, in memory, holding no lock
   ├─ WRITE, one statement    order, events, execution, position, ledger, balance,
   │                          outbox, and the stored answer to the key
   ├─ ANSWER
   └─ behind it               sockets, the other instances, the audit row
```

**The read** (`trading/trading-reads.ts`) takes everything the decision needs in
one fresh statement. Nothing in it is cached; see "Decided" below. It returns
facts only — whether they allow the order is still decided by the same services
and the same risk engine as before.

**The write** (`trading/opening-fill.ts`, `trading/close-fill.ts`) is committed by
PostgreSQL as one statement, so there is no transaction to open and close around
it, and no moment at which half of it exists.

**The answer** is sent once the write is committed. Telling the sockets, the
other instances and the notifier, and writing the audit row, happen behind it
(`common/after-answer`). A stopping process waits for that work before it lets
the database go. The fill itself never depends on it: `ORDER_FILLED` is in the
outbox, written by the same statement, and a restart delivers it.

### Why no check is weaker

Margin is only as good as the moment it is read, and two orders that arrive
together must not both spend the same free margin. The old way was to hold the
account's lock from before the read until after the write. The new way:

1. The account's `version` is read with its money, and the fill is written only
   if the version is still that one. Everything that moves the balance, or opens,
   closes or re-sizes a position, moves the version in the same write
   (`scripts/account-version.test.ts` finds every such writer in the source and
   fails for one that does not).
2. If it has moved, nothing was written. The order takes the account's lock,
   reads again and is judged again — the old path, which always decides.

`test/integration/one-statement-trading.test.ts` puts another order, a deposit, a
night's swap and a second close in between the read and the write, at each of the
points where that can happen.

A close settles the position only if it is still what the close was worked out
from; see [position-engine.md](./position-engine.md#one-close-one-payment).

### The idempotency key

There is no claim to make first and nothing to complete afterwards: the finished
record, answer included, is written by the statement that does the work. Two
requests with one key race for the unique index inside that statement, so the
loser's fill is undone with its record, and it answers with the winner's result.
See [order-lifecycle.md](./order-lifecycle.md#the-claim-commits-with-the-money).

## Measured

Median and 95th percentile, request to answer, from `pnpm latency`: 60 round
trips on XAUUSD while eight other traders trade, the old build and the new one on
the same machine.

| Eight others trading | Before p50 / p95 | After p50 / p95 |
| -------------------- | ---------------- | --------------- |
| open                 | 28 / 115 ms      | 11 / 21 ms      |
| move a stop          | 16 / 66 ms       | 7 / 15 ms       |
| close                | 27 / 77 ms       | 7 / 13 ms       |

| The same, two busy processes beside it | Before p50 / p95 | After p50 / p95 |
| -------------------------------------- | ---------------- | --------------- |
| open                                   | 33 / 110 ms      | 14 / 31 ms      |
| move a stop                            | 21 / 68 ms       | 10 / 27 ms      |
| close                                  | 28 / 87 ms       | 10 / 18 ms      |

One request at a time on an idle machine, where an empty authenticated request
takes 1.3 ms: open 12.2 → 5.6 ms, move a stop 7.7 → 4.3 ms, close 13.3 → 5.1 ms.

The second table is the one that resembles production, whose two cores are
shared and never idle: every trip to the database is another wait for a turn on
the processor, so a path with fewer trips gains most where the machine is
slowest.

## What the clients do with it

A server that answers in five milliseconds is not felt if the screen then asks
for the list again before it shows anything. An order's answer carries the
position it opened, a close's what is left, and a change of stop the levels the
position has now, so the web terminal and the phone put them on screen from the
answer (`apps/web/src/lib/confirmed-answers.ts`,
`apps/mobile/src/lib/confirmed-book.ts`) and refresh the list behind it. Only what
the server confirmed is shown; nothing is drawn as filled or closed before its
answer.

## Held in memory

Three reads ran on every request and changed rarely. They are held by
`ExpiringCache` (`common/cache`) and dropped on every instance through Redis
(`CacheInvalidationService`, channel `cache:invalidate`) when written:

- **The signed-in user** (`BearerAuthGuard`): at most 3 s. Disabling an account
  or changing a role (`AdminService`) invalidates it at once, and also revokes
  the sessions as before.
- **The firm's IP rules** (`IpRulesService.active`): at most 5 s, invalidated by
  every create, enable/disable and delete.
- **The platform tenant's id** (`RiskLimitsService`): read once per process. It
  never changes.

The time limit is the safety net for a lost broadcast, not the mechanism.

## Decided: commission and limits stay fresh

On 30 Nov 2026 the owner decided that the fee schedule, the account's settings
and the risk limit sets are read **fresh on every order**, and are not cached.
Caching them would save about three round trips (1–3 ms) per order. The price
would be that a changed rate or a tightened limit could be applied late by up
to the cache's time limit if an invalidation broadcast were lost. Financial
exactness was preferred. Do not cache these without asking again.

## The production server

Measured on 28 Nov 2026, right after the deploy of 9cc670c. Mean POST
/orders was 90 ms, against 25–30 ms on the dev box. The server has 2 cores,
with a load average of 2.7–4.3, up to 11 runnable processes, 1.8 GB in swap
and 13–22% I/O wait. It is shared with three other projects, monitoring, and
cPanel's own jobs (`yum`, `lfd`). On a machine whose CPUs are oversubscribed,
every await waits its turn, and no code change reaches single-digit
milliseconds. A dedicated server for the trading platform (4 or more cores,
the database on NVMe, no swap in use) is the precondition for the 5 ms target.

### Measured on production, 1 Dec 2026

These are the first real trades after the deploys of 9cc670c, a67a9e6, 721ff65
and c44d08a: 24 orders and 11 closes, read from the server's own histograms
(means, so a slow first request after a restart counts).

| Mean                      | Production | Dev box (same code) |
| ------------------------- | ---------- | ------------------- |
| POST /orders (HTTP)       | 77 ms      | ~25–30 ms           |
| order acknowledged        | 73 ms      | ~21 ms              |
| received                  | 5.5 ms     | ~2 ms               |
| priced (config reads)     | 10.4 ms    | ~1.7 ms             |
| executed                  | 35 ms      | ~12 ms              |
| POST /positions/:id/close | 70 ms      | ~29 ms              |

The load average was 3.2–4.0 on 2 cores. The same code is about 2.5× slower
there, and the stage that only reads configuration is 6× slower. That is the
machine, not the code path.

## What remains

Of an open on an idle machine (5.6 ms), about 1.3 ms is the empty request, 0.9 ms
is PostgreSQL's own work, and the rest is Node and Prisma preparing and reading
the two statements. Three things are left, in order of gain:

1. **The server.** A dedicated machine for the trading platform. Nothing in the
   code is worth as much; see the production section above.
2. **One TLS handshake per request** between the host's nginx and the platform's
   own. The host proxies `/api/` to `https://127.0.0.1:8443` and opens a new
   connection for every request: `/health` takes 5.2 ms through it and 1.9 ms
   at the platform's own edge (measured 23 December). An `upstream` with
   `keepalive` and an empty `Connection` header removes it.
3. **The database driver.** The same statement through `pg` directly is about
   0.15 ms quicker than through Prisma's raw query. Not worth a second way of
   talking to the database for two statements.

## Earlier steps

For the record, because the code still carries their names. In November the fill
became one statement inside its transaction (it had been ten round trips),
configuration was read before the lock and in parallel, and the close got the
same treatment: open p50 37 → 25 ms, close 38 → 29 ms, a stop move 22 → 18 ms.
What was left then was the seventeen trips around those statements, which is what
December removed.
