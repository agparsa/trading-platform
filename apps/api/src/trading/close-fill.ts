import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { OrderSide } from '@tp/shared-types';

/**
 * The records of a close, written in **one statement**: the closing order
 * (FILLED, naming the position), its three lifecycle events, the execution with
 * the quote it was priced from, the trade, and the position's two events
 * (CLOSE_REQUESTED, then CLOSED or PARTIALLY_CLOSED).
 *
 * The same rows the step-by-step code wrote, in the same transaction. What
 * moves money is not here: the ledger postings and the conditional update of
 * the position stay with `PositionsService`, where a lost claim still throws
 * and rolls this statement back with everything else.
 *
 * Money and prices travel as decimal strings, cast by the database.
 * `close-fill.test.ts` (integration) reads every row back.
 */
export interface CloseRecordsInput {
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
  readonly trade: {
    readonly entryPrice: string;
    readonly entryTime: Date;
    readonly exitTime: Date;
    readonly grossPnl: string;
    readonly entryCommission: string;
    readonly exitCommission: string;
    readonly commission: string;
    readonly swap: string;
    readonly netPnl: string;
  };
}

export async function writeCloseRecords(
  tx: Prisma.TransactionClient,
  input: CloseRecordsInput,
): Promise<{ orderId: string }> {
  const t = input.tenantId;
  const orderId = randomUUID();
  const closingSide: OrderSide = input.positionSide === 'BUY' ? 'SELL' : 'BUY';
  const json = (value: unknown) => JSON.stringify(value);
  const finalType = input.fullyClosed ? 'CLOSED' : 'PARTIALLY_CLOSED';
  const finalStatus = input.fullyClosed ? 'CLOSED' : 'OPEN';

  await tx.$executeRaw`
    WITH ord AS (
      INSERT INTO orders (
        id, tenant_id, account_id, symbol_id, side, type, status, time_in_force, volume,
        filled_volume, position_id, version, created_at, updated_at
      ) VALUES (
        ${orderId}::uuid, ${t}::uuid, ${input.accountId}::uuid, ${input.symbolId}::uuid,
        ${closingSide}::"OrderSide", 'MARKET'::"OrderType", 'FILLED'::"OrderStatus",
        'IOC'::"TimeInForce", ${input.volume}::numeric, ${input.volume}::numeric,
        ${input.positionId}::uuid, 0, now(), now()
      )
    ),
    events AS (
      INSERT INTO order_events (id, tenant_id, order_id, type, from_status, to_status, payload, created_at)
      VALUES
        (${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, 'CREATED'::"OrderEventType",
         NULL, 'NEW'::"OrderStatus", '{}'::jsonb, now()),
        (${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, 'ACCEPTED'::"OrderEventType",
         'NEW'::"OrderStatus", 'ACCEPTED'::"OrderStatus", '{}'::jsonb, now()),
        (${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, 'FILLED'::"OrderEventType",
         'ACCEPTED'::"OrderStatus", 'FILLED'::"OrderStatus",
         ${json({ price: input.exitPrice, reason: input.reason })}::jsonb, now())
    ),
    exec AS (
      INSERT INTO executions (
        id, tenant_id, order_id, account_id, side, volume, price, quote_bid, quote_ask, quote_at,
        executed_at
      ) VALUES (
        ${randomUUID()}::uuid, ${t}::uuid, ${orderId}::uuid, ${input.accountId}::uuid,
        ${closingSide}::"OrderSide", ${input.volume}::numeric, ${input.exitPrice}::numeric,
        ${input.quote.bid}::numeric, ${input.quote.ask}::numeric,
        ${new Date(input.quote.timestamp).toISOString()}::timestamptz, now()
      )
    ),
    trade AS (
      INSERT INTO trades (
        id, tenant_id, account_id, position_id, symbol_id, side, volume, entry_price, exit_price,
        entry_time, exit_time, gross_pnl, entry_commission, exit_commission, commission, swap,
        net_pnl, close_reason, created_at
      ) VALUES (
        ${randomUUID()}::uuid, ${t}::uuid, ${input.accountId}::uuid, ${input.positionId}::uuid,
        ${input.symbolId}::uuid, ${input.positionSide}::"OrderSide", ${input.volume}::numeric,
        ${input.trade.entryPrice}::numeric, ${input.exitPrice}::numeric,
        ${input.trade.entryTime.toISOString()}::timestamptz,
        ${input.trade.exitTime.toISOString()}::timestamptz,
        ${input.trade.grossPnl}::numeric, ${input.trade.entryCommission}::numeric,
        ${input.trade.exitCommission}::numeric, ${input.trade.commission}::numeric,
        ${input.trade.swap}::numeric, ${input.trade.netPnl}::numeric,
        ${input.reason}::"CloseReason", now()
      )
    )
    INSERT INTO position_events (id, tenant_id, position_id, type, from_status, to_status, payload, created_at)
    VALUES
      (${randomUUID()}::uuid, ${t}::uuid, ${input.positionId}::uuid, 'CLOSE_REQUESTED',
       'OPEN'::"PositionStatus", 'CLOSING'::"PositionStatus",
       ${json({ volume: input.volume, reason: input.reason })}::jsonb, now()),
      -- A microsecond later, so the trail reads OPEN → CLOSING → CLOSED in
      -- created_at order rather than tied at the transaction's now().
      (${randomUUID()}::uuid, ${t}::uuid, ${input.positionId}::uuid, ${finalType},
       'CLOSING'::"PositionStatus", ${finalStatus}::"PositionStatus",
       ${json({
         exitPrice: input.exitPrice,
         volume: input.volume,
         grossPnl: input.trade.grossPnl,
         netPnl: input.trade.netPnl,
         reason: input.reason,
       })}::jsonb, now() + interval '1 microsecond')
  `;
  return { orderId };
}
