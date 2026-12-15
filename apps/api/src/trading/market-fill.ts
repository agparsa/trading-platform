import { randomUUID } from 'node:crypto';
import { Prisma, type Position } from '@prisma/client';
import {
  DomainEvent,
  OrderStatus,
  type OrderFilledPayload,
  type OrderSide,
} from '@tp/shared-types';
import { outboxRow } from '../outbox/outbox.service';

/**
 * A market order's fill, written in **one statement**.
 *
 * The same rows the step-by-step path writes — the order (already FILLED, with
 * its position), its three lifecycle events, the execution with the quote it
 * was priced from, the position, its OPENED event, and the two outbox rows —
 * in the same transaction, under the same account lock. Only the number of
 * round trips changes: ten became one, and each one was time the account's row
 * lock was held.
 *
 * Every id is chosen here, before the statement, which is what lets the rows
 * refer to each other inside it. Foreign keys are checked at the end of the
 * statement, so the order may name the position it sits beside.
 *
 * Money and prices travel as decimal strings and are cast by the database,
 * never through a float. `market-fill.integration.test.ts` reads back every
 * row and holds it to what the step-by-step path wrote.
 */
export interface MarketFillInput {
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
}

export interface MarketFillResult {
  readonly orderId: string;
  readonly orderCreatedAt: Date;
  readonly position: Position;
  readonly filled: OrderFilledPayload & Record<string, unknown>;
  readonly opened: Record<string, string>;
  readonly recordedFill: { eventId: string };
  readonly recordedOpen: { eventId: string };
}

interface PositionRow {
  id: string;
  tenant_id: string;
  account_id: string;
  symbol_id: string;
  side: OrderSide;
  status: Position['status'];
  external_position_id: string | null;
  volume: string;
  initial_volume: string;
  entry_price: string;
  current_price: string | null;
  stop_loss: string | null;
  take_profit: string | null;
  trailing_stop_distance: string | null;
  high_water_price: string | null;
  margin: string;
  commission: string;
  swap: string;
  realized_pnl: string;
  close_reason: Position['closeReason'];
  version: number;
  opened_at: Date;
  updated_at: Date;
  closed_at: Date | null;
  order_created_at: Date;
}

const decimal = (value: string): Prisma.Decimal => new Prisma.Decimal(value);
const optional = (value: string | null): Prisma.Decimal | null =>
  value === null ? null : new Prisma.Decimal(value);

export async function writeMarketFill(
  tx: Prisma.TransactionClient,
  input: MarketFillInput,
): Promise<MarketFillResult> {
  const orderId = randomUUID();
  const positionId = randomUUID();
  const t = input.tenantId;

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
  const fillEvent = outboxRow(DomainEvent.ORDER_FILLED, input.accountId, filled);
  const openEvent = outboxRow(DomainEvent.POSITION_OPENED, input.accountId, opened);

  const openedPayload = {
    entryPrice: input.entryPrice,
    volume: input.volume,
    margin: input.margin,
    ...(input.trailingStopDistance === null
      ? {}
      : { trailingStopDistance: input.trailingStopDistance }),
  };
  const highWater = input.trailingStopDistance === null ? null : input.exitPriceNow;
  const json = (value: unknown) => JSON.stringify(value);
  /**
   * Each row a microsecond after the one before: the relay delivers in
   * `occurred_at` order, and rows written by one statement would otherwise
   * share the transaction's `now()` and arrive in any order.
   */
  const outbox = (row: ReturnType<typeof outboxRow>, nth: number) => Prisma.sql`(
    ${randomUUID()}::uuid, ${t}::uuid, ${row.eventId}, ${row.eventType}, ${row.aggregateType},
    ${row.aggregateId}, ${row.accountId}::uuid, ${row.actorId}::uuid, ${row.correlationId},
    NULL, ${json(row.payload)}::jsonb, 'PENDING'::"OutboxStatus", 0,
    now() + ${nth} * interval '1 microsecond')`;

  const rows = await tx.$queryRaw<PositionRow[]>`
    WITH pos AS (
      INSERT INTO positions (
        id, tenant_id, account_id, symbol_id, side, status, volume, initial_volume,
        entry_price, current_price, stop_loss, take_profit, trailing_stop_distance,
        high_water_price, margin, commission, version, opened_at, updated_at
      ) VALUES (
        ${positionId}::uuid, ${t}::uuid, ${input.accountId}::uuid, ${input.symbolId}::uuid,
        ${input.side}::"OrderSide", 'OPEN'::"PositionStatus",
        ${input.volume}::numeric, ${input.volume}::numeric,
        ${input.entryPrice}::numeric, ${input.entryPrice}::numeric,
        ${input.stopLoss}::numeric, ${input.takeProfit}::numeric,
        ${input.trailingStopDistance}::numeric, ${highWater}::numeric,
        ${input.margin}::numeric, ${input.commission}::numeric, 0, now(), now()
      )
      RETURNING *
    ),
    ord AS (
      INSERT INTO orders (
        id, tenant_id, account_id, symbol_id, side, type, status, time_in_force, volume,
        filled_volume, stop_loss, take_profit, trailing_stop_distance, position_id,
        placed_by_master_account_id, version, created_at, updated_at
      ) VALUES (
        ${orderId}::uuid, ${t}::uuid, ${input.accountId}::uuid, ${input.symbolId}::uuid,
        ${input.side}::"OrderSide", 'MARKET'::"OrderType", ${OrderStatus.FILLED}::"OrderStatus",
        'IOC'::"TimeInForce", ${input.volume}::numeric, ${input.volume}::numeric,
        ${input.stopLoss}::numeric, ${input.takeProfit}::numeric,
        ${input.trailingStopDistance}::numeric, ${positionId}::uuid,
        ${input.placedByMasterAccountId}::uuid, 0, now(), now()
      )
      RETURNING created_at
    ),
    events AS (
      INSERT INTO order_events (id, tenant_id, order_id, type, from_status, to_status, payload, created_at)
      VALUES
        (${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, 'CREATED'::"OrderEventType",
         NULL, 'NEW'::"OrderStatus", ${json({ volume: input.volume })}::jsonb, now()),
        (${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, 'ACCEPTED'::"OrderEventType",
         'NEW'::"OrderStatus", 'ACCEPTED'::"OrderStatus", '{}'::jsonb, now()),
        (${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, 'FILLED'::"OrderEventType",
         'ACCEPTED'::"OrderStatus", 'FILLED'::"OrderStatus",
         ${json({ price: input.entryPrice, bid: input.quote.bid, ask: input.quote.ask })}::jsonb, now())
    ),
    exec AS (
      INSERT INTO executions (
        id, tenant_id, order_id, account_id, side, volume, price, quote_bid, quote_ask, quote_at,
        executed_at
      ) VALUES (
        ${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, ${input.accountId}::uuid,
        ${input.side}::"OrderSide", ${input.volume}::numeric, ${input.entryPrice}::numeric,
        ${input.quote.bid}::numeric, ${input.quote.ask}::numeric,
        ${new Date(input.quote.timestamp).toISOString()}::timestamptz, now()
      )
    ),
    pev AS (
      INSERT INTO position_events (id, tenant_id, position_id, type, from_status, to_status, payload, created_at)
      VALUES (
        ${randomUUID()}::uuid, ${t}::uuid, ${positionId}::uuid, 'OPENED', NULL,
        'OPEN'::"PositionStatus", ${json(openedPayload)}::jsonb, now()
      )
    ),
    outbox AS (
      INSERT INTO outbox_events (
        id, tenant_id, event_id, event_type, aggregate_type, aggregate_id, account_id, actor_id,
        correlation_id, causation_id, payload, status, attempts, occurred_at
      ) VALUES ${outbox(fillEvent, 0)}, ${outbox(openEvent, 1)}
    )
    SELECT pos.id, pos.tenant_id, pos.account_id, pos.symbol_id, pos.side::text AS side,
           pos.status::text AS status, pos.external_position_id, pos.volume::text AS volume,
           pos.initial_volume::text AS initial_volume, pos.entry_price::text AS entry_price,
           pos.current_price::text AS current_price, pos.stop_loss::text AS stop_loss,
           pos.take_profit::text AS take_profit,
           pos.trailing_stop_distance::text AS trailing_stop_distance,
           pos.high_water_price::text AS high_water_price, pos.margin::text AS margin,
           pos.commission::text AS commission, pos.swap::text AS swap,
           pos.realized_pnl::text AS realized_pnl, pos.close_reason::text AS close_reason,
           pos.version, pos.opened_at, pos.updated_at, pos.closed_at,
           ord.created_at AS order_created_at
      FROM pos, ord
  `;
  const row = rows[0];
  if (row === undefined) throw new Error('The fill statement returned no position');

  const position: Position = {
    id: row.id,
    tenantId: row.tenant_id,
    accountId: row.account_id,
    symbolId: row.symbol_id,
    side: row.side,
    status: row.status,
    externalPositionId: row.external_position_id,
    volume: decimal(row.volume),
    initialVolume: decimal(row.initial_volume),
    entryPrice: decimal(row.entry_price),
    currentPrice: optional(row.current_price),
    stopLoss: optional(row.stop_loss),
    takeProfit: optional(row.take_profit),
    trailingStopDistance: optional(row.trailing_stop_distance),
    highWaterPrice: optional(row.high_water_price),
    margin: decimal(row.margin),
    commission: decimal(row.commission),
    swap: decimal(row.swap),
    realizedPnl: decimal(row.realized_pnl),
    closeReason: row.close_reason,
    version: row.version,
    openedAt: row.opened_at,
    updatedAt: row.updated_at,
    closedAt: row.closed_at,
  };

  return {
    orderId,
    orderCreatedAt: row.order_created_at,
    position,
    filled,
    opened,
    recordedFill: { eventId: fillEvent.eventId },
    recordedOpen: { eventId: openEvent.eventId },
  };
}
