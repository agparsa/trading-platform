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

## Where the time went (before)

A market open made about 20 sequential database statements inside its
transaction. The database spent **2.5 ms** on all of them together. The
transaction took **20 ms** of wall time. The difference is per-statement
overhead: about 0.9 ms for a Prisma model call on this box against 0.3 ms for a
raw statement, plus the tenant-scope extension.

| Mean per order | Before |
| -------------- | ------ |
| received       | 2.2 ms |
| priced         | 1.7 ms |
| executed       | 40 ms  |
| ack (accepted) | 58 ms  |

## What changed

- **The fill is one statement** (`trading/market-fill.ts`). It writes the order
  (FILLED, with its position), three order events, the execution with its
  quote, the position, its OPENED event and both outbox rows. This used to be
  ten round trips. `test/integration/market-fill.test.ts` reads every row back.
- **The money is read in one statement under the lock**
  (`AccountStateService.valuateForTrade`): balance and open positions together.
  The lock stays its own statement, on purpose. A statement that waits for a
  row lock reads the rest of its rows from the snapshot it took _before_
  waiting, so it would miss the position the previous order just opened. That
  is exactly the race the lock exists to close.
- **Configuration is read before the lock, in parallel**: the account's limits
  (`RiskContextBuilder.limitsFor`), its commission and the conversion rate.
  The risk decision is still made under the lock, against freshly read money.
- **The idempotency record is completed in one statement** instead of
  `updateMany`'s implicit three-statement transaction.

Nothing about the checks changed: margin, exposure, position limits, the
session and quote freshness are evaluated exactly as before, by the same code.

## Where it stands (after)

| Same box, same probe         | Before | After   |
| ---------------------------- | ------ | ------- |
| executed (mean)              | 40 ms  | ~12 ms  |
| lock → commit (median)       | ~20 ms | ~4.5 ms |
| open: request → answer (p50) | 37 ms  | 28 ms   |

## Per-request reads held in memory

Three reads ran on every request and changed rarely. They are now held by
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
Open p50 on the dev box: 28 → 25 ms.

## Closing a position

The close got the same treatment. The claim (OPEN → CLOSING) is one statement
instead of `updateMany`'s implicit three. The rate, the commission and the
entry-commission share are read in parallel. The closing order, its three
events, the execution, the trade and the position's two events are written in
one statement (`trading/close-fill.ts`). The balance comes from the last ledger
posting's own answer instead of a re-read. The ledger postings and the
conditional settle of the position are unchanged; a lost claim still throws and
rolls everything back. `test/integration/close-fill.test.ts` reads the rows
back.

Measured A/B on the same machine: close p50 went from 38 to 29 ms.

## Moving a stop or target

A modification is one statement: the update, conditional on the version the
request read, with its MODIFIED event inserted from the update's `RETURNING`,
so the event exists only if a row actually changed. Loading a position (used
by every close and modification) is one join instead of Prisma's three queries
for `include: { account, symbol }`. Raw statements name the tenant through
`andTenant` (`common/tenant-sql.ts`), which decides it the way the scope
extension does. `test/integration/position-modify.test.ts` covers the change,
an untouched level, and a version moved by someone else.

A/B on the same machine: stop move p50 went from 22 to 18 ms, and close from 31
to 29 ms.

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

## What remains, and what 5 ms would take

About 17 database calls still sit on every trading request, most of them
outside the transaction: the user and the firm's IP rules (authentication), the
idempotency claim, the account and access check, the fee schedule, the settings
and limits, then the audit row and the idempotency completion. On this box each
costs about 1 ms.

The API process is idle most of the time (86% in a CPU profile under the
probe). The time is spent waiting on round trips, not computing. So the next
steps, in order of gain:

1. Keep authentication and configuration (user, IP rules, fee schedule, limits)
   in memory, invalidated when they change, rather than read per request.
2. Replace Prisma's separate query engine on the trading path
   (`queryCompiler` with `@prisma/adapter-pg`). Measured alone: about 25% faster.
3. Measure on the production server itself. A dedicated CPU does not share the
   database's cores with the probe.
