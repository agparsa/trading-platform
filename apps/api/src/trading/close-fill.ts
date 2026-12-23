import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { OrderSide } from '@tp/shared-types';
import {
  markedCommitted,
  recorded,
  type IdempotencyTicket,
} from '../common/idempotency/idempotency.service';

/**
 * A close, whole or partial, in **one statement**: the position settled, the
 * account's postings, the closing order (FILLED, naming the position), its
 * three lifecycle events, the execution with the quote it was priced from, the
 * trade, the position's two events (CLOSE_REQUESTED, then CLOSED or
 * PARTIALLY_CLOSED), and the request's finished idempotency record.
 *
 * ## Who wins
 *
 * A trader's close, a stop-loss and a liquidation can reach for one position in
 * the same millisecond, and exactly one may be paid. The position is settled by
 * an update that asks for the row *as this close read it*: open, with the
 * volume, margin, swap, commission and realized profit its figures were worked
 * out from. Whoever's update finds that row has the close; everything else in
 * the statement selects from it, so a close that loses writes nothing at all.
 *
 * It used to be two steps — claim the position as `CLOSING`, then settle it in
 * a later transaction — which needed a way to put the claim back when anything
 * in between failed, and a sweep for the process that died before it could. One
 * statement has no in between. The trail still reads `OPEN → CLOSING → CLOSED`,
 * because that is what happened to the position; it now happens at once.
 *
 * It asks for the *figures*, not for the row's version. A trailing stop moves
 * the version on every tick that improves it and changes nothing a close is
 * computed from, and a trader who pressed Close must not be told that somebody
 * else is closing the position because their own stop followed the price.
 *
 * ## Lock order
 *
 * The account's row first (`acct`), then the position's — the order the nightly
 * swap charge takes them in. Two writers that disagree about that order can
 * each hold what the other wants.
 *
 * Money and prices travel as decimal strings, cast by the database.
 * `close-fill.test.ts` (integration) reads every row back.
 */
export interface CloseWrite {
  readonly tenantId: string;
  readonly accountId: string;
  readonly positionId: string;
  readonly symbolId: string;
  /** The position's side; the closing order takes the other one. */
  readonly positionSide: OrderSide;
  readonly volume: string;
  readonly exitPrice: string;
  readonly quote: { readonly bid: string; readonly ask: string; readonly timestamp: number };
  readonly reason: string;
  readonly fullyClosed: boolean;
  readonly at: Date;
  /** What the position held when the figures below were computed. */
  readonly read: PositionMoney & { readonly commission: string };
  /** What it holds afterwards. */
  readonly next: PositionMoney;
  readonly trade: {
    readonly entryPrice: string;
    readonly entryTime: Date;
    readonly grossPnl: string;
    readonly entryCommission: string;
    readonly exitCommission: string;
    readonly commission: string;
    readonly swap: string;
    readonly netPnl: string;
  };
  /** The account's postings, from `LedgerService.statement`, made `after: SETTLED`. */
  readonly posting: { readonly moved: Prisma.Sql; readonly posted: Prisma.Sql | null };
  /**
   * The finished record of this request, when it carries a key of its own.
   * `balanceAfter` is filled in by the statement: it is the one figure of the
   * answer nobody knows until the money has moved.
   */
  readonly record: { readonly ticket: IdempotencyTicket; readonly response: unknown } | null;
  /** The claim this request is already running under, if it is under one. */
  readonly claimId: string | null;
  /** The decimals the account's currency is written with. */
  readonly minorUnits: number;
}

interface PositionMoney {
  readonly volume: string;
  readonly margin: string;
  readonly swap: string;
  readonly realizedPnl: string;
}

/** The CTE whose row means the position was this close's to settle. */
export const SETTLED = Prisma.sql`settled`;

/** Writes the close. `null` when the position was no longer as it was read: nothing was written. */
export async function writeClose(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: CloseWrite,
): Promise<{ readonly balance: string } | null> {
  const t = input.tenantId;
  const orderId = randomUUID();
  const closingSide: OrderSide = input.positionSide === 'BUY' ? 'SELL' : 'BUY';
  const json = (value: unknown) => JSON.stringify(value);
  const at = Prisma.sql`${input.at.toISOString()}::timestamptz`;
  const from = Prisma.sql`moved`;
  const finalType = input.fullyClosed ? 'CLOSED' : 'PARTIALLY_CLOSED';
  const finalStatus = input.fullyClosed ? 'CLOSED' : 'OPEN';

  const orderEvent = (
    nth: number,
    type: string,
    fromStatus: string | null,
    toStatus: string,
    payload: unknown,
  ) => Prisma.sql`(
    ${randomUUID()}::uuid, ${type}::"OrderEventType", ${fromStatus}::"OrderStatus",
    ${toStatus}::"OrderStatus", ${json(payload)}::jsonb, ${nth}::int)`;

  const extras = [
    input.posting.posted,
    input.record === null
      ? null
      : recorded({
          ticket: input.record.ticket,
          tenantId: t,
          response: Prisma.sql`jsonb_set(
            ${json(input.record.response)}::jsonb, '{balanceAfter}',
            to_jsonb(round(moved.balance, ${input.minorUnits}::int)::text))`,
          from,
        }),
    input.claimId === null ? null : markedCommitted({ claimId: input.claimId, tenantId: t, from }),
  ].filter((cte): cte is Prisma.Sql => cte !== null);

  const rows = await client.$queryRaw<Array<{ balance: string }>>`
    WITH acct AS (
      SELECT id FROM accounts
       WHERE id = ${input.accountId}::uuid AND tenant_id = ${t}::uuid
         FOR UPDATE
    ),
    settled AS (
      UPDATE positions p
         SET status = ${finalStatus}::"PositionStatus",
             volume = ${input.next.volume}::numeric,
             margin = ${input.next.margin}::numeric,
             swap = ${input.next.swap}::numeric,
             realized_pnl = ${input.next.realizedPnl}::numeric,
             current_price = ${input.exitPrice}::numeric,
             close_reason = ${input.fullyClosed ? input.reason : null}::"CloseReason",
             closed_at = ${input.fullyClosed ? input.at.toISOString() : null}::timestamptz,
             version = p.version + 1,
             updated_at = now()
        FROM acct
       WHERE p.id = ${input.positionId}::uuid
         AND p.tenant_id = ${t}::uuid
         AND p.account_id = acct.id
         AND p.status = 'OPEN'
         AND p.volume = ${input.read.volume}::numeric
         AND p.margin = ${input.read.margin}::numeric
         AND p.swap = ${input.read.swap}::numeric
         AND p.commission = ${input.read.commission}::numeric
         AND p.realized_pnl = ${input.read.realizedPnl}::numeric
      RETURNING p.account_id
    ),
    ${input.posting.moved},
    ord AS (
      INSERT INTO orders (
        id, tenant_id, account_id, symbol_id, side, type, status, time_in_force, volume,
        filled_volume, position_id, version, created_at, updated_at
      )
      SELECT ${orderId}::uuid, ${t}::uuid, moved.id, ${input.symbolId}::uuid,
             ${closingSide}::"OrderSide", 'MARKET'::"OrderType", 'FILLED'::"OrderStatus",
             'IOC'::"TimeInForce", ${input.volume}::numeric, ${input.volume}::numeric,
             ${input.positionId}::uuid, 0, ${at}, ${at}
        FROM moved
    ),
    events AS (
      INSERT INTO order_events (id, tenant_id, order_id, type, from_status, to_status, payload, created_at)
      SELECT e.id, ${t}::uuid, ${orderId}::uuid, e.type, e.from_status, e.to_status, e.payload, ${at}
        FROM moved
       CROSS JOIN (VALUES
         ${orderEvent(0, 'CREATED', null, 'NEW', {})},
         ${orderEvent(1, 'ACCEPTED', 'NEW', 'ACCEPTED', {})},
         ${orderEvent(2, 'FILLED', 'ACCEPTED', 'FILLED', {
           price: input.exitPrice,
           reason: input.reason,
         })}
       ) AS e (id, type, from_status, to_status, payload, nth)
       ORDER BY e.nth
    ),
    exec AS (
      INSERT INTO executions (
        id, tenant_id, order_id, account_id, side, volume, price, quote_bid, quote_ask, quote_at,
        executed_at
      )
      SELECT ${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, moved.id,
             ${closingSide}::"OrderSide", ${input.volume}::numeric, ${input.exitPrice}::numeric,
             ${input.quote.bid}::numeric, ${input.quote.ask}::numeric,
             ${new Date(input.quote.timestamp).toISOString()}::timestamptz, ${at}
        FROM moved
    ),
    trade AS (
      INSERT INTO trades (
        id, tenant_id, account_id, position_id, symbol_id, side, volume, entry_price, exit_price,
        entry_time, exit_time, gross_pnl, entry_commission, exit_commission, commission, swap,
        net_pnl, close_reason, created_at
      )
      SELECT ${randomUUID()}::uuid, ${t}::uuid, moved.id, ${input.positionId}::uuid,
             ${input.symbolId}::uuid, ${input.positionSide}::"OrderSide", ${input.volume}::numeric,
             ${input.trade.entryPrice}::numeric, ${input.exitPrice}::numeric,
             ${input.trade.entryTime.toISOString()}::timestamptz, ${at},
             ${input.trade.grossPnl}::numeric, ${input.trade.entryCommission}::numeric,
             ${input.trade.exitCommission}::numeric, ${input.trade.commission}::numeric,
             ${input.trade.swap}::numeric, ${input.trade.netPnl}::numeric,
             ${input.reason}::"CloseReason", ${at}
        FROM moved
    ),
    pev AS (
      INSERT INTO position_events (id, tenant_id, position_id, type, from_status, to_status, payload, created_at)
      SELECT e.id, ${t}::uuid, ${input.positionId}::uuid, e.type, e.from_status, e.to_status,
             -- A microsecond apart, so the trail reads OPEN, CLOSING, CLOSED in
             -- time order rather than tied.
             e.payload, moved.at + e.nth * interval '1 microsecond'
        FROM moved
       CROSS JOIN (VALUES
         (${randomUUID()}::uuid, 'CLOSE_REQUESTED'::text, 'OPEN'::"PositionStatus",
          'CLOSING'::"PositionStatus",
          ${json({ volume: input.volume, reason: input.reason })}::jsonb, 0),
         (${randomUUID()}::uuid, ${finalType}::text, 'CLOSING'::"PositionStatus",
          ${finalStatus}::"PositionStatus",
          ${json({
            exitPrice: input.exitPrice,
            volume: input.volume,
            grossPnl: input.trade.grossPnl,
            netPnl: input.trade.netPnl,
            reason: input.reason,
          })}::jsonb, 1)
       ) AS e (id, type, from_status, to_status, payload, nth)
    )${extras.length === 0 ? Prisma.empty : Prisma.sql`, ${Prisma.join(extras, ',')}`}
    SELECT moved.balance::text AS balance FROM moved
  `;
  return rows[0] ?? null;
}
