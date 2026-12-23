# Order lifecycle

The state machine lives in `packages/trading-core/src/state/order-state-machine.ts`
as a lookup table, and `transitionOrder(from, to)` throws
`INVALID_STATE_TRANSITION` on a move the table does not allow.

Not every write calls it: a conditional claim (`updateMany … where status =
PENDING`) names its prior status in the condition instead. What holds every
write to the table is `scripts/order-transitions.test.ts`, which reads each
`order.create / update / updateMany` that sets a status and each `order_events`
row from the source, and fails on a move the table does not allow, a move that
is not written to the trail by the code that makes it, or a status it cannot
read.

## States

```
              ┌─────┐
              │ NEW │
              └──┬──┘
      ┌──────────┼──────────┐
      v          v          v
 ┌─────────┐ ┌────────┐ ┌──────────┐
 │ PENDING │→│ACCEPTED│ │ REJECTED │  ← terminal
 └────┬────┘ └───┬────┘ └──────────┘
      │          ├──────────────┐
      v          │              v
┌───────────┐    │       ┌─────────────┐
│ TRIGGERED │────┤       │ UNCONFIRMED │  venue path only
└───────────┘    │       └─────────────┘
                 v
     ┌───────────────────┐
     │ PARTIALLY_FILLED  │──┐
     └─────────┬─────────┘  │ (repeats)
               v            │
          ┌────────┐  <─────┘
          │ FILLED │  ← terminal
          └────────┘

 MODIFY_REQUESTED  → back to PENDING / ACCEPTED / PARTIALLY_FILLED, or REJECTED / CANCEL_REQUESTED
 CANCEL_REQUESTED  → CANCELLED, or FILLED / PARTIALLY_FILLED if a fill wins the race
 EXPIRED           ← terminal
```

The diagram is the shape; this table is the rule, and the test above holds it
to the state machine in both directions.

| From               | To                                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `NEW`              | `PENDING`, `ACCEPTED`, `REJECTED`                                                                          |
| `PENDING`          | `ACCEPTED`, `TRIGGERED`, `MODIFY_REQUESTED`, `CANCEL_REQUESTED`, `REJECTED`, `EXPIRED`                     |
| `ACCEPTED`         | `PARTIALLY_FILLED`, `FILLED`, `MODIFY_REQUESTED`, `CANCEL_REQUESTED`, `REJECTED`, `EXPIRED`, `UNCONFIRMED` |
| `UNCONFIRMED`      | `PARTIALLY_FILLED`, `FILLED`, `REJECTED`, `CANCELLED`, `EXPIRED`                                           |
| `TRIGGERED`        | `PARTIALLY_FILLED`, `FILLED`, `REJECTED`, `CANCEL_REQUESTED`                                               |
| `PARTIALLY_FILLED` | `PARTIALLY_FILLED`, `FILLED`, `CANCEL_REQUESTED`, `EXPIRED`                                                |
| `MODIFY_REQUESTED` | `PENDING`, `ACCEPTED`, `PARTIALLY_FILLED`, `REJECTED`, `CANCEL_REQUESTED`                                  |
| `CANCEL_REQUESTED` | `CANCELLED`, `FILLED`, `PARTIALLY_FILLED`                                                                  |

Terminal states — `FILLED`, `CANCELLED`, `REJECTED`, `EXPIRED` — have no outgoing
transitions at all. A cancelled order can never be revived.

`UNCONFIRMED` is reached only on the venue path: an order sent to an external
venue whose answer was lost (see `docs/external-execution.md`). The internal
engine always knows its own answer.

## Two transitions that look wrong and are not

**`CANCEL_REQUESTED → FILLED`.** A cancel racing a fill is a real event, not an
error. The fill wins and the cancel is reported to the client as too-late.
Forbidding this transition would force the engine to either discard a legitimate
execution or lie about the order's state.

**`MODIFY_REQUESTED → PENDING | ACCEPTED | PARTIALLY_FILLED`.** A modify that
fails must put the order back exactly where it was. The engine records the prior
status alongside the request so it can restore it rather than guessing.

## Happy paths

Market order:

```
NEW → ACCEPTED → FILLED → (position created)
```

Pending order:

```
NEW → PENDING → TRIGGERED → FILLED → (position created)
```

## Event log

Every transition appends a row to `order_events` with `fromStatus`, `toStatus`,
a typed event kind, and a JSON payload holding the prices and volumes involved.
The table is append-only — the database refuses an UPDATE, DELETE or TRUNCATE.
Reconstructing exactly what happened to an order is a single indexed query,
not an archaeology exercise across mutated rows.

**The trail is read by `seq`, not by `createdAt`.** `createdAt` is the
transaction's start time, so every row one transaction writes shares it — a
market order's CREATED, ACCEPTED and FILLED, a cancel's CANCEL_REQUESTED and
CANCELLED. Ordered by time alone, 316 of 495 trails on the development database
did not begin with CREATED. `seq` is assigned at the insert, in the order the
inserts happen.

Rows older than `seq` were numbered in the table's physical order when the
column was added, and the migration that did it said that was insertion order.
It was not: earlier migrations had rewritten every row, and a rewritten row
moves. Production had four trails that read FILLED, CREATED, ACCEPTED by `seq`.
They are not renumbered — the table is append-only and stays so — but put in
order where they are read: `orderTrail` in `@tp/trading-core` follows the
from → to chain within the rows of one transaction and keeps `seq` order for
any group that is not exactly one chain. Both readers of the trail, the
trader's `GET /orders/:id/events` and the blotter, go through it.

A move and its row commit together, and nothing moves an order in one write and
finishes in a later one. The two leftovers of a version that did are named below
with what recovers them.

## Idempotency

Every mutating endpoint requires an `Idempotency-Key` header. The
`idempotency_keys` table has a unique constraint on `(scope, key)`; the second
request loses the insert race and is served the stored response rather than
executing again. Scope is namespaced per account so two users cannot collide.

The stored `requestHash` matters: a key reused with a **different** payload is a
client bug and is rejected with `IDEMPOTENCY_KEY_CONFLICT`, not silently answered
from cache.

### The claim commits with the money

**A market order, a close and a change of levels have no claim at all.** Each is
one statement, and that statement also writes the key's finished record, answer
included (`recorded` in `common/idempotency`). Either the fill and its answer are
both durable or neither is. A second request with the same key either reads the
record before it starts, or loses the race for the unique index inside its own
statement — which undoes its fill with it — and answers with the first one's
result.

Everything else runs under a claim: `IN_PROGRESS` before the work, the result
after it. A claim has four states, and the third exists because of a crash the
failure injection harness produced on demand:

| State         | Meaning                                                                             | A retry with the same key…                                                                                  |
| ------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `IN_PROGRESS` | claimed; nothing has committed                                                      | is refused as in flight — or **takes the claim over** once it is older than `IDEMPOTENCY_TAKEOVER_AFTER_MS` |
| `COMMITTED`   | the operation's transaction committed, **and marked the claim in that transaction** | is refused with `IDEMPOTENCY_RESULT_UNAVAILABLE`: applied, read the account                                 |
| `COMPLETED`   | the result was recorded                                                             | is answered from the stored result                                                                          |
| _(deleted)_   | the operation failed before anything committed                                      | runs afresh                                                                                                 |

`PrismaService.$transaction` does the marking: whenever a request runs under a
claim, the interactive transaction is wrapped so that, after the body's work and
before the commit, the claim's row is set to `COMMITTED` — in the same
transaction. Either the effect and the mark are both durable or neither is. No
service has to know; every `this.prisma.$transaction` gets it. A close made under
somebody else's claim (a close-all, a reversal) marks it in its own statement
(`markedCommitted`).

Before this, the recording happened _after_ the transaction, and a process
killed in between left a fill with a claim that still said `IN_PROGRESS`. Every
retry with the same key was then refused as "still in flight" for the key's
whole lifetime — a day — and the only path a client had left was a fresh key,
which fills again. Under `pnpm chaos`, 39 of 40 orders landed in exactly that
state. Now a retry gets `IDEMPOTENCY_RESULT_UNAVAILABLE` and must not retry with
a new key; the effect is visible on the account.

The takeover is what stops the _other_ crash — before commit — from blocking
retries for a day. A claim still `IN_PROGRESS` after the window (five minutes by
default, bounded far above any live request) belongs to a process that died, and
the retry takes it over with a conditional update that exactly one contender
wins. `abandon()` deletes a claim only while it is `IN_PROGRESS`; one the
transaction marked is kept, because whatever failed afterwards did not
un-happen the fill.

### The client's half: one key for one asking

All of the above answers a key it has seen. It cannot help a client that sends the
wrong one, and until 23 December both clients did, in two ways.

- **A key made at each press.** The answer to an order can be lost on the way back:
  the trader sees nothing happen and presses again, and under a new key that is a
  second position. The web went further and said the order "was not placed", which
  nobody could know.
- **A key made from what is asked**, on the phone, for stops, targets and changes to
  a resting order. A stop moved to 4500, to 4510 and back to 4500 asks the first
  question again within the day, and was told "done" by the first answer. The screen
  showed 4500 and the stop stayed at 4510. Reproduced against the running API, with
  the phone's own keys, before it was fixed.

`Asking` (`@tp/api-client`) is the one place keys for trades and money come from
now. Every asking gets a key of its own. One whose answer never came keeps it, for
two minutes for an order and ten for money, so the same request sent again is the
same asking and gets the first answer. Two presses in a row are still two orders:
the first one's answer is on its way, not lost. An order nobody answered for is
shown as unanswered, never as refused, with what to do about it. A close, a level or
a transfer nobody answered for is told the same way: "the position is unchanged" is
said of a refusal, and of nothing else. `scripts/asking-keys.test.ts` fails if a
client makes up such a key again, or says so without having asked.

Phones from before 2.1.0 go on sending the second kind of key, and nothing makes
anybody update. So the server has a half of its own, for the two requests that _set_
something: a change of a position's levels, and a change of a resting order. Asked for
again in the same words, one is carried out again when its answer is more than ten
seconds old and something else has been set since (`IdempotencyService.outdated`). An
order sent twice must be one order; a stop set twice is one stop, and the only thing a
repeated answer could get wrong was where the stop is now. Within the ten seconds it is
a machine's retry, which must not undo what was asked in between.

`POST /withdrawals` and `POST /payments` had asked for a key and thrown it away.
They run under a claim now, like everything else here.

## Resting orders — LIMIT and STOP

(Stop-limit orders are both, one after the other: see below.)

**Implemented in Phase 10.**

### Which way each one waits

Four cases, two independent inversions. Getting one backwards turns a limit
order into a market order at the worst possible moment, so the rule lives in one
place — `waitsForFall` in `@tp/trading-core` — and every combination is tested.

| Order      | Rests        | Fires when             |
| ---------- | ------------ | ---------------------- |
| BUY LIMIT  | below market | ask falls to the price |
| SELL LIMIT | above market | bid rises to the price |
| BUY STOP   | above market | ask rises to the price |
| SELL STOP  | below market | bid falls to the price |

Everything is measured against the **executable entry price** — the ask for a
buy, the bid for a sell — because that is the price the trader would actually
pay. Measuring a buy against the bid would fire it at a price nobody can deal at.

Comparisons are inclusive. An order resting exactly at the printed price has been
reached; requiring the market to trade _through_ it would leave orders unfilled
at a price the market actually showed.

### Placement is refused on the wrong side

An order that would trigger immediately is not a resting order — it is a market
order the trader did not ask for, and it fires on the next tick at a price they
never saw. It is rejected at the boundary with `INVALID_PRICE`, and the message
says which side the price should have been on and suggests a market order.

The browser runs the same check, from the same package, so the mistake is caught
in the same keystroke rather than a round trip later.

### No margin is held while an order rests

That is the conventional model and the honest one: an order that may never fill
should not tie up buying power for a week, and reserving margin at placement
would mean a second definition of used margin that the account valuation knows
nothing about.

The consequence is that **risk is evaluated when the order fires**, against the
account as it stands then. An order the account can no longer carry is moved to
`REJECTED` with the rule's own code, an event, and a notification to the trader.
It is never filled into a margin call and never silently dropped — a resting
order that vanished without explanation is worse than one that failed loudly.

### Fills happen at the market, and the slippage is recorded

A triggered order fills at the executable price _now_, not at its resting price.
For a limit that is at least as good as asked. For a stop it may be worse, and
that difference is real money.

**When the engine is behind, a limit is still never filled worse than its
price.** Ticks that arrive during a pass are coalesced, and a resting order is
detected on the window's extremes — "did the market reach it at any point" —
while the fill happens at the price available now. For a stop that pair is
right: touched, it is a market order. For a limit it once was not: a buy limit
at 4,550 touched for an instant inside a burst, with the ask back at 4,570.14 by
the time the pass ran, filled at 4,570.14, and a test said that was intended.
`fillPending` now checks a limit against the price now before filling it; one
whose price is not available on this tick is left resting and fills on the first
tick that honours it. Filling it at 4,550 instead would be a price nobody can
deal at now. The fill is conditional on the version that check read, so a modify
landing in between cannot leave it answering for an old price.

Both prices and their difference go into the `FILLED` event, so a trader
disputing a fill can see exactly what happened rather than being told a number.

### Time in force

| Value | Behaviour                                                 |
| ----- | --------------------------------------------------------- |
| `GTC` | Rests until filled or cancelled                           |
| `DAY` | Expires at the next midnight in `TRADING_SERVER_TIMEZONE` |
| `GTD` | Expires at a supplied timestamp                           |

`DAY` is resolved to a timestamp **once, at placement**, so nothing downstream
has to decide what a "day" means and a server that changes timezone cannot
reinterpret an order already resting.

**That midnight is a wall-clock midnight, which is 23 or 25 hours away twice a
year.** `endOfTradingDay` used to add the remaining minutes as if a day were
always 1440 of them, so an order placed between midnight and a clock change
expired an hour late — able to fill after the trader was told it would be gone —
or an hour early, cancelled with nothing said. It is built on
`zonedDayAndMinute` now, and `session.test.ts` sweeps every minute of six
transition days in three zones, one of which (`Australia/Lord_Howe`) shifts by
thirty minutes rather than an hour.

Orders are expired **before** they are fired on each tick, so an order that
lapsed at midnight cannot open a position on the first tick after it.

### Racing

Two ticks arriving close together both see a resting order, and one order must
open one position. The fill is **one statement** (`trading/opening-fill.ts`) that
asks for the order as the pass read it — `PENDING`, at that version — locks it,
and writes everything else from it: the position, the execution, the ledger line,
the events. Whoever's statement finds the order has the fill. A cancel, a modify
or another pass that got there first leaves this one with nothing written, and it
answers `lost`. The trail still reads `PENDING → TRIGGERED → FILLED`, because that
is what happened to the order.

A refusal ends a resting order, and nobody is there to send it again, so a "no"
is never taken from the account as it was read a moment before: the order is
judged a second time under the account's lock, against what is really there, and
rejected only if the answer is still no.

Until December 2026 the order was _claimed_ first — `PENDING → TRIGGERED` in a
write of its own — and filled in a later one, and a process that died between the
two left it `TRIGGERED`, where no pass reads it, the pending list does not show it
and a cancel refuses it. The trigger engine's leader still looks once a minute for
such orders older than two minutes (`INTERRUPTED_FILL_AFTER_MS`) and rejects them,
which tells the trader: a deploy can catch the old version mid-fill. Rejected, not
re-armed — the price that reached it has gone.

A cancel's claim (`PENDING → CANCEL_REQUESTED`) and a modify's (`PENDING →
MODIFY_REQUESTED`) commit in the same transaction as the move that finishes
them. They used to commit first, and a failure between the two left the order
in the requested state for good.

A cancel racing a fill loses rather than undoing a position that already exists.

Both are verified by removing the guard: without the condition on the order,
two concurrent passes open two positions from it.

## Stop-limit orders

**Implemented 10 October 2026.** A stop that, once reached, does not become a
market order: it becomes a limit.

| Field       | Holds                                                          |
| ----------- | -------------------------------------------------------------- |
| `stopPrice` | the stop — the price that activates it, measured as a stop is  |
| `price`     | the limit — where it rests once activated, and fills or better |

Until the stop is reached it waits exactly as a stop of the same side does
(`BUY` above the market on the ask, `SELL` below on the bid), and placement
refuses a stop the market has already passed. Once reached, it is
**activated**: `activated_at` is set and from then on it is a limit at its
limit price, with every rule a limit has — including that it never fills worse
than its price, whatever the window looked like (above). On the tick that
activates it, it is offered the fill a limit gets on that tick, so a buy whose
limit sits above its stop fills at once if the ask is still at or under the
limit.

The limit may sit either side of the stop, and the engine needs no rule to
tell the two apart. Above the stop (for a buy) it caps how far a breakout is
chased; a gap through the limit activates the order and leaves it resting
rather than filling at the gap. Below the stop it waits for the pull-back after
the breakout — and the market falling back under the stop does not un-activate
it: the stop is spent.

**The state machine needed no new edge.** Activation is the platform modifying
the order: `PENDING → MODIFY_REQUESTED → PENDING` in one transaction, with a
`MODIFY_REQUESTED` event (`by: SYSTEM, reason: STOP_REACHED`) and a `MODIFIED`
event carrying `activated: true`, both prices and the quote that did it, plus a
SYSTEM `ORDER_ACTIVATE` audit row and an `order.activated` domain event (to
clients as `order.updated`). Not `TRIGGERED`: that state means a fill is in
progress, and the interrupted-fill sweep rejects anything left there for two
minutes; an activated stop-limit may rest for days. The activation is
conditional on the version the engine read, so a stop the trader moved in the
meantime is decided again on the next tick rather than activated on the old
one.

A trader may move both prices while the order waits; once activated only the
limit moves (`ORDER_NOT_MODIFIABLE` for the stop), and it is validated as a
limit. Cancel and expiry are unchanged. The firm's `stop_limit` flag refuses new
ones; one already resting keeps working. Venue-executed accounts refuse resting
orders of every type (see `external-execution.md`).

**Rollback.** The column is nullable and additive. An image older than this
change never selects `STOP_LIMIT` orders to work, so after a rollback they rest
untouched — waiting ones never activate, activated ones never fill — until the
newer image returns or someone cancels them. They are not filled wrongly.

### Known limitation

Placing a resting order requires a **fresh quote**, so orders cannot currently be
queued while the market is closed. Without a price there is no way to tell a real
resting order from a mistyped one that would fire on the next tick, and accepting
both would turn a typo into a market order. Queuing for the open needs a
last-known-price rule that is deliberate rather than incidental; it is not
implemented rather than guessed at.
