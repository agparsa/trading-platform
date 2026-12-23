import { Injectable } from '@nestjs/common';
import { Prisma, type Account, type Order } from '@prisma/client';
import type { AccountRiskLimits } from '@tp/risk-core';
import type { OrderSide } from '@tp/shared-types';
import { requireTenantId } from '@tp/tenancy';
import type { DelegatedLink } from '../accounts/account-access.service';
import type { IdempotencyTicket, StoredClaim } from '../common/idempotency/idempotency.service';
import { andTenant } from '../common/tenant-sql';
import { PrismaService } from '../prisma/prisma.service';
import { OPEN_POSITIONS, type ValuedPosition } from './account-state.service';
import type { AccountLimitSettings } from './risk-context.builder';
import { RiskLimitsService, fromRow, type LimitLayers, type LimitRow } from './risk-limits.service';

/**
 * Everything a trading command must know, read together.
 *
 * ## Why one statement
 *
 * An order needs the account, whether the caller may act on it, what it pays,
 * the limits on it, its open positions and whether its key was used before.
 * Those were eight queries, most of them waiting for the one before. On a
 * busy machine a query costs far more in waiting its turn — in this process,
 * then in the database, then here again — than in being answered, so eight
 * short reads in a row were the largest single part of the time an order took.
 *
 * ## Fresh, every time
 *
 * This is a read of the database on every command, not a cache. The owner's
 * decision of 30 Nov 2026 stands: the fee schedule, the account's settings and
 * the limit sets are never served from memory, so a changed rate or a
 * tightened limit applies to the very next order.
 *
 * ## Facts, not decisions
 *
 * Nothing here says yes or no. Who may touch the account is decided by
 * `AccountAccessService`, what the caps come to by `RiskContextBuilder`, what
 * the leg costs by `withCommission`, what a stored key means by
 * `IdempotencyService`. This hands each of them the rows it would have read.
 *
 * ## One consistent moment
 *
 * One statement has one snapshot, so the version of the account and the
 * positions it holds describe the same instant. That is what makes it sound
 * to evaluate an order against this read and then write only if the version
 * has not moved — see `opening-fill.ts`.
 */
export interface AccountFacts {
  readonly account: Account;
  readonly settings: AccountLimitSettings | null;
  /** Each layer's caps above the account's own. */
  readonly above: Omit<LimitLayers, 'account'>;
  /** What the account's fee schedule charges per lot here; `null` leaves the instrument's own. */
  readonly commissionPerLot: string | null;
  readonly positions: readonly ValuedPosition[];
}

/** For an order somebody is placing. */
export interface OrderFacts extends AccountFacts {
  /** The caller's delegation to the account, when they are not its owner. */
  readonly link: DelegatedLink | null;
  /** What is already stored under this request's key. */
  readonly stored: StoredClaim | null;
}

/** For an order that has been resting, reached by the market. */
export interface RestingFacts extends AccountFacts {
  readonly order: {
    readonly id: string;
    readonly type: Order['type'];
    readonly side: OrderSide;
    readonly status: Order['status'];
    readonly version: number;
    readonly volume: string;
    readonly price: string | null;
    readonly stopPrice: string | null;
    readonly activatedAt: Date | null;
    readonly stopLoss: string | null;
    readonly takeProfit: string | null;
    readonly trailingStopDistance: string | null;
    readonly symbolId: string;
    readonly symbolCode: string;
    /** The desk it was placed through, whose ceiling still governs its fill. */
    readonly placedByMasterAccountId: string | null;
  };
}

/** A position and what deciding about it needs. Every figure normalised as the model spells it. */
export interface PositionFacts {
  readonly id: string;
  readonly accountId: string;
  readonly ownerUserId: string;
  readonly accountCurrency: string;
  /** The account's status at the read, which decides what its holder may do. */
  readonly accountStatus: string;
  readonly symbolCode: string;
  readonly symbolId: string;
  readonly side: OrderSide;
  readonly status: string;
  readonly volume: string;
  /** Volume the position opened with. Entry costs were charged against this. */
  readonly initialVolume: string;
  readonly entryPrice: string;
  readonly margin: string;
  readonly commission: string;
  readonly swap: string;
  readonly realizedPnl: string;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
  readonly trailingStopDistance: string | null;
  readonly highWaterPrice: string | null;
  readonly version: number;
  readonly openedAt: Date;
  /** The caller's delegation to the account, when they are not its owner. */
  readonly link: DelegatedLink | null;
  /** What the account's fee schedule charges per lot here; `null` leaves the instrument's own. */
  readonly commissionPerLot: string | null;
  /** The entry commission earlier partial closes have already taken. */
  readonly entryCommissionSettled: string;
  readonly stored: StoredClaim | null;
}

interface AccountRow {
  id: string;
  tenant_id: string;
  user_id: string;
  number: string;
  type: Account['type'];
  status: Account['status'];
  execution_mode: Account['executionMode'];
  broker_connection_id: string | null;
  external_account_id: string | null;
  currency: string;
  balance: string;
  leverage: number;
  fee_schedule_id: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  settings: (LimitText & { marginCallLevelPercent: string; stopOutLevelPercent: string }) | null;
  broker: LimitText | null;
  desk: LimitText | null;
  commission_per_lot: string | null;
  positions: ValuedPosition[];
}

interface OrderRow extends AccountRow {
  link: DelegatedLink | null;
  stored: StoredText | null;
}

interface RestingRow extends AccountRow {
  order_id: string;
  order_type: Order['type'];
  order_side: OrderSide;
  order_status: Order['status'];
  order_version: number;
  order_volume: string;
  order_price: string | null;
  order_stop_price: string | null;
  order_activated_at: Date | null;
  order_stop_loss: string | null;
  order_take_profit: string | null;
  order_trailing: string | null;
  symbol_id: string;
  symbol_code: string;
  placed_by_master_account_id: string | null;
}

interface PositionRow {
  id: string;
  account_id: string;
  user_id: string;
  currency: string;
  account_status: string;
  symbol_code: string;
  symbol_id: string;
  side: OrderSide;
  status: string;
  volume: string;
  initial_volume: string;
  entry_price: string;
  margin: string;
  commission: string;
  swap: string;
  realized_pnl: string;
  stop_loss: string | null;
  take_profit: string | null;
  trailing_stop_distance: string | null;
  high_water_price: string | null;
  version: number;
  opened_at: Date;
  link: DelegatedLink | null;
  commission_per_lot: string | null;
  entry_commission_settled: string;
  stored: StoredText | null;
}

interface LimitText {
  maxPositionVolume: string | null;
  maxOpenPositions: number | null;
  maxGrossNotional: string | null;
  maxSymbolNetVolume: string | null;
}

type StoredText = Omit<StoredClaim, 'createdAt'> & { createdAt: string };

/** A decimal as the model query spells it: `100.00000000` and `100` are one figure. */
const dec = (value: string): string => new Prisma.Decimal(value).toString();
const opt = (value: string | null): string | null => (value === null ? null : dec(value));

const limitRow = (row: LimitText): LimitRow => ({
  maxPositionVolume: opt(row.maxPositionVolume),
  maxOpenPositions: row.maxOpenPositions,
  maxGrossNotional: opt(row.maxGrossNotional),
  maxSymbolNetVolume: opt(row.maxSymbolNetVolume),
});
const layer = (row: LimitText | null): Partial<AccountRiskLimits> =>
  row === null ? {} : fromRow(limitRow(row));

const stored = (row: StoredText | null): StoredClaim | null =>
  row === null ? null : { ...row, createdAt: new Date(row.createdAt) };

const CAPS = Prisma.sql`
  'maxPositionVolume', l.max_position_volume::text,
  'maxOpenPositions', l.max_open_positions,
  'maxGrossNotional', l.max_gross_notional::text,
  'maxSymbolNetVolume', l.max_symbol_net_volume::text`;

/**
 * Everything about account `a` that an order is judged by, as columns.
 *
 * `desk` names the master account the order came through, and `symbol` the
 * instrument the commission is for; the rest does not depend on who is asking
 * or why.
 */
const accountColumns = (input: { desk: Prisma.Sql; symbol: Prisma.Sql }): Prisma.Sql => Prisma.sql`
  a.id, a.tenant_id, a.user_id, a.number, a.type::text AS type,
  a.status::text AS status, a.execution_mode::text AS execution_mode,
  a.broker_connection_id, a.external_account_id, a.currency,
  a.balance::text AS balance, a.leverage, a.fee_schedule_id, a.version,
  a.created_at, a.updated_at,
  (SELECT json_build_object(${CAPS},
            'marginCallLevelPercent', l.margin_call_level_percent::text,
            'stopOutLevelPercent', l.stop_out_level_percent::text)
     FROM account_settings l
    WHERE l.account_id = a.id) AS settings,
  (SELECT json_build_object(${CAPS})
     FROM risk_limit_sets l
    WHERE l.tenant_id = a.tenant_id AND l.level = 'BROKER'
      AND l.master_account_id IS NULL
    LIMIT 1) AS broker,
  (SELECT json_build_object(${CAPS})
     FROM risk_limit_sets l
    WHERE l.tenant_id = a.tenant_id AND l.level = 'DESK'
      AND l.master_account_id = ${input.desk}
    LIMIT 1) AS desk,
  (SELECT COALESCE(
            (SELECT r.commission_per_lot
               FROM fee_rules r
               JOIN symbols rs ON rs.id = r.symbol_id
              WHERE r.schedule_id = f.id AND rs.code = ${input.symbol}),
            f.default_commission_per_lot)::text
     FROM fee_schedules f
    WHERE f.id = a.fee_schedule_id) AS commission_per_lot,
  ${OPEN_POSITIONS} AS positions`;

const accountFacts = (row: AccountRow, platform: Partial<AccountRiskLimits>): AccountFacts => ({
  account: {
    id: row.id,
    tenantId: row.tenant_id,
    userId: row.user_id,
    number: row.number,
    type: row.type,
    status: row.status,
    executionMode: row.execution_mode,
    brokerConnectionId: row.broker_connection_id,
    externalAccountId: row.external_account_id,
    currency: row.currency,
    balance: new Prisma.Decimal(row.balance),
    leverage: row.leverage,
    feeScheduleId: row.fee_schedule_id,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  },
  settings:
    row.settings === null
      ? null
      : {
          ...limitRow(row.settings),
          marginCallLevelPercent: dec(row.settings.marginCallLevelPercent),
          stopOutLevelPercent: dec(row.settings.stopOutLevelPercent),
        },
  above: { platform, broker: layer(row.broker), desk: layer(row.desk) },
  commissionPerLot: opt(row.commission_per_lot),
  positions: row.positions,
});

/**
 * The caller's delegation to account `a`, exactly as `AccountAccessService`
 * describes it: an ACTIVE link from an ACTIVE master account they operate.
 * Not looked for when they own the account, or when nobody is asking.
 */
const delegation = (userId: string | null): Prisma.Sql => Prisma.sql`
  LEFT JOIN LATERAL (
    SELECT ml.id, ml.capabilities, ml.master_account_id
      FROM master_account_links ml
      JOIN master_accounts m ON m.id = ml.master_account_id
     WHERE a.user_id <> ${userId}::uuid
       AND ml.account_id = a.id
       AND ml.tenant_id = a.tenant_id
       AND ml.status = 'ACTIVE'
       AND m.user_id = ${userId}::uuid
       AND m.status = 'ACTIVE'
     LIMIT 1
  ) link ON true`;
const LINK = Prisma.sql`
  CASE WHEN link.id IS NULL THEN NULL ELSE json_build_object(
    'id', link.id, 'capabilities', link.capabilities, 'masterAccountId', link.master_account_id
  ) END`;

/** What is stored under the request's key, in the same snapshot as everything else. */
const storedClaim = (ticket: IdempotencyTicket | null): Prisma.Sql =>
  ticket === null
    ? Prisma.sql`NULL::json`
    : Prisma.sql`(
        SELECT json_build_object(
                 'id', k.id, 'status', k.status, 'requestHash', k.request_hash,
                 'responseBody', k.response_body, 'createdAt', k.created_at)
          FROM idempotency_keys k
         WHERE k.tenant_id = a.tenant_id AND k.scope = ${ticket.scope} AND k.key = ${ticket.key}
      )`;

@Injectable()
export class TradingReads {
  constructor(
    private readonly prisma: PrismaService,
    private readonly riskLimits: RiskLimitsService,
  ) {}

  /** For an order: `null` when the firm has no such account. */
  async forOrder(input: {
    readonly userId: string;
    readonly accountId: string;
    readonly symbolCode: string;
    readonly ticket: IdempotencyTicket | null;
  }): Promise<OrderFacts | null> {
    const [rows, platform] = await Promise.all([
      this.prisma.$queryRaw<OrderRow[]>`
        SELECT ${accountColumns({
          desk: Prisma.sql`link.master_account_id`,
          symbol: Prisma.sql`${input.symbolCode}`,
        })},
               ${LINK} AS link,
               ${storedClaim(input.ticket)} AS stored
          FROM accounts a
          ${delegation(input.userId)}
         WHERE a.id = ${input.accountId}::uuid
           AND a.tenant_id = ${requireTenantId()}::uuid`,
      // The platform's ceiling is a row of the platform's own tenant, which the
      // firm's connection cannot see. Beside, not after.
      this.riskLimits.platform(),
    ]);
    const row = rows[0];
    return row === undefined
      ? null
      : { ...accountFacts(row, platform), link: row.link, stored: stored(row.stored) };
  }

  /** For a resting order the market has reached: `null` when the firm has no such order. */
  async forResting(orderId: string): Promise<RestingFacts | null> {
    const [rows, platform] = await Promise.all([
      this.prisma.$queryRaw<RestingRow[]>`
        SELECT ${accountColumns({
          desk: Prisma.sql`o.placed_by_master_account_id`,
          symbol: Prisma.sql`os.code`,
        })},
               o.id AS order_id, o.type::text AS order_type, o.side::text AS order_side,
               o.status::text AS order_status, o.version AS order_version,
               o.volume::text AS order_volume, o.price::text AS order_price,
               o.stop_price::text AS order_stop_price, o.activated_at AS order_activated_at,
               o.stop_loss::text AS order_stop_loss, o.take_profit::text AS order_take_profit,
               o.trailing_stop_distance::text AS order_trailing,
               o.symbol_id, os.code AS symbol_code, o.placed_by_master_account_id
          FROM orders o
          JOIN accounts a ON a.id = o.account_id
          JOIN symbols os ON os.id = o.symbol_id
         WHERE o.id = ${orderId}::uuid
           AND o.tenant_id = ${requireTenantId()}::uuid`,
      this.riskLimits.platform(),
    ]);
    const row = rows[0];
    if (row === undefined) return null;
    return {
      ...accountFacts(row, platform),
      order: {
        id: row.order_id,
        type: row.order_type,
        side: row.order_side,
        status: row.order_status,
        version: row.order_version,
        volume: dec(row.order_volume),
        price: opt(row.order_price),
        stopPrice: opt(row.order_stop_price),
        activatedAt: row.order_activated_at,
        stopLoss: opt(row.order_stop_loss),
        takeProfit: opt(row.order_take_profit),
        trailingStopDistance: opt(row.order_trailing),
        symbolId: row.symbol_id,
        symbolCode: row.symbol_code,
        placedByMasterAccountId: row.placed_by_master_account_id,
      },
    };
  }

  /**
   * For a close or a change of levels: `null` when the firm has no such
   * position. `userId` is `null` for the engine's own closes, which have
   * nobody to look a delegation up for.
   */
  async forPosition(input: {
    readonly userId: string | null;
    readonly positionId: string;
    readonly ticket: IdempotencyTicket | null;
  }): Promise<PositionFacts | null> {
    const rows = await this.prisma.$queryRaw<PositionRow[]>`
      SELECT p.id, p.account_id, a.user_id, a.currency, a.status::text AS account_status,
             s.code AS symbol_code, p.symbol_id, p.side::text AS side, p.status::text AS status,
             p.volume::text AS volume, p.initial_volume::text AS initial_volume,
             p.entry_price::text AS entry_price, p.margin::text AS margin,
             p.commission::text AS commission, p.swap::text AS swap,
             p.realized_pnl::text AS realized_pnl, p.stop_loss::text AS stop_loss,
             p.take_profit::text AS take_profit,
             p.trailing_stop_distance::text AS trailing_stop_distance,
             p.high_water_price::text AS high_water_price, p.version, p.opened_at,
             ${LINK} AS link,
             (SELECT COALESCE(
                       (SELECT r.commission_per_lot
                          FROM fee_rules r
                         WHERE r.schedule_id = f.id AND r.symbol_id = p.symbol_id),
                       f.default_commission_per_lot)::text
                FROM fee_schedules f
               WHERE f.id = a.fee_schedule_id) AS commission_per_lot,
             (SELECT COALESCE(SUM(t.entry_commission), 0)::text
                FROM trades t
               WHERE t.position_id = p.id) AS entry_commission_settled,
             ${storedClaim(input.ticket)} AS stored
        FROM positions p
        JOIN accounts a ON a.id = p.account_id
        JOIN symbols s ON s.id = p.symbol_id
        ${delegation(input.userId)}
       WHERE p.id = ${input.positionId}::uuid ${andTenant(Prisma.sql`p.tenant_id`)}
    `;
    const row = rows[0];
    if (row === undefined) return null;
    return {
      id: row.id,
      accountId: row.account_id,
      ownerUserId: row.user_id,
      accountCurrency: row.currency,
      accountStatus: row.account_status,
      symbolCode: row.symbol_code,
      symbolId: row.symbol_id,
      side: row.side,
      status: row.status,
      volume: dec(row.volume),
      initialVolume: dec(row.initial_volume),
      entryPrice: dec(row.entry_price),
      margin: dec(row.margin),
      commission: dec(row.commission),
      swap: dec(row.swap),
      realizedPnl: dec(row.realized_pnl),
      stopLoss: opt(row.stop_loss),
      takeProfit: opt(row.take_profit),
      trailingStopDistance: opt(row.trailing_stop_distance),
      highWaterPrice: opt(row.high_water_price),
      version: row.version,
      openedAt: row.opened_at,
      link: row.link,
      commissionPerLot: opt(row.commission_per_lot),
      entryCommissionSettled: dec(row.entry_commission_settled),
      stored: stored(row.stored),
    };
  }
}
