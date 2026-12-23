# Position engine

## States

```
 ┌──────┐   close requested   ┌─────────┐   fill   ┌────────┐
 │ OPEN │ ──────────────────► │ CLOSING │ ───────► │ CLOSED │  ← terminal
 └──────┘                     └────┬────┘          └────────┘
     ▲                             │
     └───── close failed ──────────┘
```

| From      | To               |
| --------- | ---------------- |
| `OPEN`    | `CLOSING`        |
| `CLOSING` | `CLOSED`, `OPEN` |

There is no `OPEN → CLOSED`. The table in `position-state-machine.ts` allowed
it for as long as it existed and nothing ever took it — every close claims
first, because the claim is what a second close, a stop-loss and a liquidation
contend for. Every write of `position.status` now goes through
`transitionPosition`, and `scripts/order-transitions.test.ts` (which reads
positions as it reads orders) fails a write the table does not allow, a move
missing from the position's trail, or a row of this table that the machine
does not have.

The trail (`position_events`) records what a close led to: `CLOSE_REQUESTED`
(OPEN → CLOSING) and then `CLOSED` or `PARTIALLY_CLOSED`, or `CLOSE_FAILED` with
the error code when the close was tried and did not happen (no fresh quote, say),
or `CLOSE_ABANDONED` when the sweep below reopened it.

### One close, one payment

A manual close, a stop-loss and a liquidation can reach for one position in the
same millisecond. A close is **one statement** (`trading/close-fill.ts`), and it
settles the position only if the row is still exactly what the close was worked
out from: open, with the same volume, margin, swap, commission and realized
profit. Whoever's statement finds it has the close; the trade, the ledger lines
and the events are all selected from that update, so a close that loses writes
nothing at all.

- The position is **no longer open**: `POSITION_ALREADY_CLOSING`.
- It is open but **not as it was read** — a partial close landed, or the night's
  swap was charged: the figures are worked out again from what is there now, up to
  four times. "Close it" then means what is left of it.
- Only its **stop or target moved**: the close goes through. A trailing stop moves
  the row's version on every tick that improves it, and a trader must not be told
  somebody else is closing their position because their own stop followed the price.

The position still passes through `CLOSING` in its trail; it no longer rests
there. Until December 2026 it did: a close claimed the position in one write and
settled it in a later one, and had to put it back when anything in between failed.
A process killed in between put nothing back, and the position stayed `CLOSING`,
where no stop-loss, take-profit or stop-out reads it and every close is refused.
The trigger engine's leader still looks once a minute for positions `CLOSING` for
more than two minutes (`ABANDONED_CLOSE_AFTER_MS`) and reopens them, with a
`CLOSE_ABANDONED` row in the trail — for a deploy that catches the old version
mid-close. Nothing was booked for them.

`trading.test.ts`, "failure recovery", and `one-statement-trading.test.ts` drive
each of these, including the ones that arrive while the statement is waiting for a
lock.

## Concurrency

Every position row carries a `version` column. Updates are conditional on the
version the reader saw:

```sql
UPDATE positions SET ..., version = version + 1
WHERE id = $1 AND version = $2
```

Zero rows affected means someone else moved first. A change of levels is applied
to the position as it has become, up to four times, and then refused with
`CONCURRENT_MODIFICATION`; a level the request did not mention keeps whatever it
has become. The specification's concurrency scenarios (§22) all reduce to this plus
the close's own condition:

| Scenario                    | Resolution                                                      |
| --------------------------- | --------------------------------------------------------------- |
| Two close requests          | One settles the row; the other gets `POSITION_ALREADY_CLOSING`  |
| Close + SL trigger together | Same condition; the loser is a no-op, not a second trade        |
| Modify + close              | Version check rejects the stale writer                          |
| Duplicate order submission  | Idempotency key, recorded by the statement that fills the order |
| Price update during close   | The execution records the exact quote it used                   |

## Protective orders

`packages/trading-core/src/protective-orders.ts`.

**Validation.** A long's stop-loss must sit below the reference price and its
take-profit above; a short is mirrored. A stop-loss placed on the profitable side
is not a harmless typo — it fires on the next tick and closes the position the
trader just opened. Levels must also sit on the instrument's tick grid.

**Triggering.** Evaluated on the _executable exit_ price — bid for a long, ask
for a short — because that is the price the position would actually close at.
Using the mid, or the entry side, fires stops late for longs and early for shorts.

**Ambiguous ticks.** When one tick spans both the stop-loss and the take-profit,
the intra-tick path is unknowable. The stop-loss is checked first, always. The
platform resolves the ambiguity the same way every time rather than silently
picking whichever branch is better for the house or the trader.

**Trailing stops.** `nextHighWater()` tracks the best exit price seen;
`nextTrailingStop()` returns a new level only when it improves on the current
one. A trailing stop never moves against the trader.

A trail can be asked for with the order (`trailingStopDistance` on
`POST /orders` and `POST /orders/pending`) as well as set on an open position.
The order row carries the distance, so a resting order that fills with nobody
present still opens the position with it; at the fill the position's
`highWaterPrice` is anchored on the executable exit price — the same anchor
`modify` takes from the price when a trail is set later — and the ratchet
places the first stop on the next favourable tick. Behind the firm's
`trailing_stop` flag at placement, not at the fill. Not offered on a
venue-executed account: the ratchet moves a stop in this database, and a
position that lives at a venue would be told nothing.

## Partial close

A partial close reduces `volume` while leaving `initialVolume` untouched, writes
a `Trade` row for the closed portion, and posts the realized amount to the
ledger. Keeping `initialVolume` is what makes the close history reconstructable
after several partials.
