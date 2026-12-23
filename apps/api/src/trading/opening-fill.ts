import { randomUUID } from 'node:crypto';
import { Prisma, type Position } from '@prisma/client';
import { toDecimal } from '@tp/financial-core';
import {
  DomainEvent,
  OrderStatus,
  type OrderFilledPayload,
  type OrderSide,
} from '@tp/shared-types';
import { outboxRow } from '../outbox/outbox.service';
import {
  markedCommitted,
  recorded,
  type IdempotencyTicket,
} from '../common/idempotency/idempotency.service';

/**
 * A fill that opens a position, in **one statement**.
 *
 * The account's posting, the order — a market order written already FILLED, or
 * a resting one moved there — with its lifecycle events, the execution with the
 * quote it was priced from, the position, its OPENED event, the two outbox
 * rows, and the request's finished idempotency record. All of it exists, or
 * none of it does.
 *
 * ## The guard
 *
 * Everything selects from `moved`, the update of the account row, so nothing
 * is written unless that update found its row. When the caller names the
 * version of the account it evaluated the order against, the update asks for
 * exactly that version: if anything has touched the account since — another
 * fill, a close, a deposit, a swap charge — no row matches, nothing is written,
 * and the caller is told so with `null`. That is how an order can be judged
 * before the account is locked without the judgement being out of date when
 * it is acted on. See the class comment of `OrdersService`.
 *
 * A resting order is a second thing that must still be true: it has to be
 * resting, at the version it was read at, or somebody has cancelled or changed
 * it. It is locked first — after the account, the order every other writer
 * takes them in — and `moved` selects from it.
 *
 * Every id is chosen here, before the statement, which is what lets the rows
 * refer to each other inside it. Foreign keys are checked at the end of the
 * statement, so the order may name the position it sits beside.
 *
 * Money and prices travel as decimal strings and are cast by the database,
 * never through a float. `market-fill.test.ts` and `pending-orders.test.ts`
 * (integration) read the rows back.
 */
export interface FillInput {
  readonly tenantId: string;
  readonly accountId: string;
  readonly symbolId: string;
  readonly symbolCode: string;
  readonly side: OrderSide;
  readonly volume: string;
  readonly entryPrice: string;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
  readonly trailingStopDistance: string | null;
  /** The executable exit price at the fill — the trail's first anchor. */
  readonly exitPriceNow: string;
  readonly margin: string;
  readonly commission: string;
  readonly placedByMasterAccountId: string | null;
  readonly quote: { readonly bid: string; readonly ask: string; readonly timestamp: number };
  /** The resting order this fills. `null` for a market order, which the fill creates. */
  readonly resting: {
    readonly orderId: string;
    /** The version it was read at, and must still be at. */
    readonly version: number;
    readonly price: string;
  } | null;
}

/** A fill decided and described, not yet written. */
export interface PreparedFill {
  readonly orderId: string;
  readonly at: Date;
  /** The position as it will be stored, which is also what the trader is shown. */
  readonly position: Position;
  readonly filled: OrderFilledPayload & Record<string, unknown>;
  readonly opened: Record<string, string>;
  readonly recordedFill: ReturnType<typeof outboxRow>;
  readonly recordedOpen: ReturnType<typeof outboxRow>;
  readonly input: FillInput;
}

/** What the statement needs beyond the fill itself. */
export interface FillWrite {
  /**
   * The account's posting, from `LedgerService.statement` — made
   * `after: RESTING` when the fill is a resting order's.
   */
  readonly posting: { readonly moved: Prisma.Sql; readonly posted: Prisma.Sql | null };
  /** The finished record of this request, when it carries a key of its own. */
  readonly record: { readonly ticket: IdempotencyTicket; readonly response: unknown } | null;
  /** The claim this request is already running under, if it is under one. */
  readonly claimId: string | null;
}

/** The CTE whose row means the resting order is still there to fill. */
export const RESTING = Prisma.sql`resting`;

const decimal = (value: string): Prisma.Decimal => new Prisma.Decimal(value);
const optional = (value: string | null): Prisma.Decimal | null =>
  value === null ? null : new Prisma.Decimal(value);
const json = (value: unknown): string => JSON.stringify(value);

/**
 * Settles everything about the fill that does not need the database, ids and
 * time included — so the answer to the trader is known before the write and
 * can be stored by it.
 */
export function prepareFill(input: FillInput, at: Date = new Date()): PreparedFill {
  const orderId = input.resting?.orderId ?? randomUUID();
  const positionId = randomUUID();

  const filled = {
    orderId,
    positionId,
    symbol: input.symbolCode,
    side: input.side,
    volume: input.volume,
    price: input.entryPrice,
  } satisfies OrderFilledPayload;
  const opened = {
    positionId,
    symbol: input.symbolCode,
    side: input.side,
    volume: input.volume,
    entryPrice: input.entryPrice,
    margin: input.margin,
  };

  const position: Position = {
    id: positionId,
    tenantId: input.tenantId,
    accountId: input.accountId,
    symbolId: input.symbolId,
    side: input.side,
    status: 'OPEN',
    externalPositionId: null,
    volume: decimal(input.volume),
    initialVolume: decimal(input.volume),
    entryPrice: decimal(input.entryPrice),
    currentPrice: decimal(input.entryPrice),
    stopLoss: optional(input.stopLoss),
    takeProfit: optional(input.takeProfit),
    trailingStopDistance: optional(input.trailingStopDistance),
    highWaterPrice: input.trailingStopDistance === null ? null : decimal(input.exitPriceNow),
    margin: decimal(input.margin),
    commission: decimal(input.commission),
    swap: decimal('0'),
    realizedPnl: decimal('0'),
    closeReason: null,
    version: 0,
    openedAt: at,
    updatedAt: at,
    closedAt: null,
  };

  return {
    orderId,
    at,
    position,
    filled,
    opened,
    recordedFill: outboxRow(DomainEvent.ORDER_FILLED, input.accountId, filled),
    recordedOpen: outboxRow(DomainEvent.POSITION_OPENED, input.accountId, opened),
    input,
  };
}

/**
 * Writes a prepared fill. `null` when something it was conditional on no longer
 * held — the account's version, or the order still resting: nothing was written.
 */
export async function writeFill(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  fill: PreparedFill,
  write: FillWrite,
): Promise<{ readonly balance: string } | null> {
  const { input, position, orderId } = fill;
  const { resting } = input;
  const t = input.tenantId;
  const at = Prisma.sql`${fill.at.toISOString()}::timestamptz`;
  const from = Prisma.sql`moved`;

  const openedPayload = {
    entryPrice: input.entryPrice,
    volume: input.volume,
    margin: input.margin,
    ...(input.trailingStopDistance === null
      ? {}
      : { trailingStopDistance: input.trailingStopDistance }),
  };
  /**
   * Each row a microsecond after the one before: the relay delivers in
   * `occurred_at` order, and rows written by one statement would otherwise
   * share a moment and arrive in any order.
   */
  const outbox = (row: ReturnType<typeof outboxRow>, nth: number) => Prisma.sql`(
    ${randomUUID()}::uuid, ${row.eventId}::text, ${row.eventType}::text, ${row.aggregateType}::text,
    ${row.aggregateId}::text, ${row.accountId}::uuid, ${row.actorId}::uuid,
    ${row.correlationId}::text, ${json(row.payload)}::jsonb, ${nth}::int)`;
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
    write.posting.posted,
    write.record === null
      ? null
      : recorded({
          ticket: write.record.ticket,
          tenantId: t,
          response: Prisma.sql`${json(write.record.response)}::jsonb`,
          from,
        }),
    write.claimId === null ? null : markedCommitted({ claimId: write.claimId, tenantId: t, from }),
  ].filter((cte): cte is Prisma.Sql => cte !== null);

  const { bid, ask } = input.quote;
  /** How the order came to be filled, one move at a time. */
  const trail =
    resting === null
      ? [
          orderEvent(0, 'CREATED', null, OrderStatus.NEW, { volume: input.volume }),
          orderEvent(1, 'ACCEPTED', OrderStatus.NEW, OrderStatus.ACCEPTED, {}),
          orderEvent(2, 'FILLED', OrderStatus.ACCEPTED, OrderStatus.FILLED, {
            price: input.entryPrice,
            bid,
            ask,
          }),
        ]
      : [
          orderEvent(0, 'TRIGGERED', OrderStatus.PENDING, OrderStatus.TRIGGERED, {
            restingPrice: resting.price,
            bid,
            ask,
          }),
          orderEvent(1, 'FILLED', OrderStatus.TRIGGERED, OrderStatus.FILLED, {
            restingPrice: resting.price,
            price: input.entryPrice,
            // How far the fill was from the resting price; both are recorded so
            // the difference can be audited rather than wondered about.
            slippage: toDecimal(input.entryPrice).minus(toDecimal(resting.price)).abs().toString(),
            bid,
            ask,
          }),
        ];
  const order =
    resting === null
      ? Prisma.sql`
      INSERT INTO orders (
        id, tenant_id, account_id, symbol_id, side, type, status, time_in_force, volume,
        filled_volume, stop_loss, take_profit, trailing_stop_distance, position_id,
        placed_by_master_account_id, version, created_at, updated_at
      )
      SELECT ${orderId}::uuid, ${t}::uuid, moved.id, ${input.symbolId}::uuid,
             ${input.side}::"OrderSide", 'MARKET'::"OrderType", ${OrderStatus.FILLED}::"OrderStatus",
             'IOC'::"TimeInForce", ${input.volume}::numeric, ${input.volume}::numeric,
             ${input.stopLoss}::numeric, ${input.takeProfit}::numeric,
             ${input.trailingStopDistance}::numeric, ${position.id}::uuid,
             ${input.placedByMasterAccountId}::uuid, 0, ${at}, ${at}
        FROM moved`
      : Prisma.sql`
      UPDATE orders o
         SET status = ${OrderStatus.FILLED}::"OrderStatus",
             filled_volume = ${input.volume}::numeric,
             position_id = ${position.id}::uuid,
             version = o.version + 1,
             updated_at = ${at}
        FROM moved
       WHERE o.id = ${orderId}::uuid AND o.tenant_id = ${t}::uuid`;
  const guard =
    resting === null
      ? Prisma.empty
      : Prisma.sql`
    acct AS (
      SELECT id FROM accounts
       WHERE id = ${input.accountId}::uuid AND tenant_id = ${t}::uuid
         FOR UPDATE
    ),
    resting AS (
      SELECT o.id, acct.id AS account_id
        FROM orders o, acct
       WHERE o.id = ${orderId}::uuid
         AND o.tenant_id = ${t}::uuid
         AND o.account_id = acct.id
         AND o.status = ${OrderStatus.PENDING}::"OrderStatus"
         AND o.version = ${resting.version}
         FOR UPDATE OF o
    ),`;

  const rows = await client.$queryRaw<Array<{ balance: string }>>`
    WITH ${guard}
    ${write.posting.moved},
    pos AS (
      INSERT INTO positions (
        id, tenant_id, account_id, symbol_id, side, status, volume, initial_volume,
        entry_price, current_price, stop_loss, take_profit, trailing_stop_distance,
        high_water_price, margin, commission, version, opened_at, updated_at
      )
      SELECT ${position.id}::uuid, ${t}::uuid, moved.id, ${input.symbolId}::uuid,
             ${input.side}::"OrderSide", 'OPEN'::"PositionStatus",
             ${input.volume}::numeric, ${input.volume}::numeric,
             ${input.entryPrice}::numeric, ${input.entryPrice}::numeric,
             ${input.stopLoss}::numeric, ${input.takeProfit}::numeric,
             ${input.trailingStopDistance}::numeric,
             ${position.highWaterPrice?.toString() ?? null}::numeric,
             ${input.margin}::numeric, ${input.commission}::numeric, 0, ${at}, ${at}
        FROM moved
    ),
    ord AS (${order}),
    events AS (
      INSERT INTO order_events (id, tenant_id, order_id, type, from_status, to_status, payload, created_at)
      SELECT e.id, ${t}::uuid, ${orderId}::uuid, e.type, e.from_status, e.to_status, e.payload, ${at}
        FROM moved
       CROSS JOIN (VALUES ${Prisma.join(trail)})
         AS e (id, type, from_status, to_status, payload, nth)
       -- The trail is read by its sequence number, which is handed out in this order.
       ORDER BY e.nth
    ),
    exec AS (
      INSERT INTO executions (
        id, tenant_id, order_id, account_id, side, volume, price, quote_bid, quote_ask, quote_at,
        executed_at
      )
      SELECT ${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, moved.id,
             ${input.side}::"OrderSide", ${input.volume}::numeric, ${input.entryPrice}::numeric,
             ${input.quote.bid}::numeric, ${input.quote.ask}::numeric,
             ${new Date(input.quote.timestamp).toISOString()}::timestamptz, ${at}
        FROM moved
    ),
    pev AS (
      INSERT INTO position_events (id, tenant_id, position_id, type, from_status, to_status, payload, created_at)
      SELECT ${randomUUID()}::uuid, ${t}::uuid, ${position.id}::uuid, 'OPENED', NULL,
             'OPEN'::"PositionStatus", ${json(openedPayload)}::jsonb, ${at}
        FROM moved
    ),
    outbox AS (
      INSERT INTO outbox_events (
        id, tenant_id, event_id, event_type, aggregate_type, aggregate_id, account_id, actor_id,
        correlation_id, causation_id, payload, status, attempts, occurred_at
      )
      SELECT o.id, ${t}::uuid, o.event_id, o.event_type, o.aggregate_type, o.aggregate_id,
             o.account_id, o.actor_id, o.correlation_id, NULL, o.payload,
             'PENDING'::"OutboxStatus", 0, moved.at + o.nth * interval '1 microsecond'
        FROM moved
       CROSS JOIN (VALUES ${outbox(fill.recordedFill, 0)}, ${outbox(fill.recordedOpen, 1)})
         AS o (id, event_id, event_type, aggregate_type, aggregate_id, account_id, actor_id,
               correlation_id, payload, nth)
    )${extras.length === 0 ? Prisma.empty : Prisma.sql`, ${Prisma.join(extras, ',')}`}
    SELECT moved.balance::text AS balance FROM moved
  `;
  return rows[0] ?? null;
}
