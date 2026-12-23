import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isStopOut, toDecimal } from '@tp/financial-core';
import { TickWindow, type CoalescedTick, type Tick } from '@tp/market-core';
import {
  activeLeg,
  bestExitInRange,
  evaluateProtectiveTriggerOverRange,
  favourableQuote,
  isExpired,
  nextHighWater,
  nextTrailingStop,
  shouldTriggerPendingOverRange,
} from '@tp/trading-core';
import {
  CloseReason,
  isDomainError,
  OrderStatus,
  TradingErrorCode,
  type OrderSide,
} from '@tp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { SymbolsService } from '../symbols/symbols.service';
import { TickBus } from '../market/tick-bus';
import { MetricsService } from '../metrics/metrics.service';
import { TenantResolver } from '../tenancy/tenant-resolver.service';
import { LeadershipService, LeaderLoop } from '../leadership/leadership.service';
import { AccountStateService } from './account-state.service';
import { ABANDONED_CLOSE_AFTER_MS, PositionsService } from './positions.service';
import { INTERRUPTED_FILL_AFTER_MS, OrdersService } from './orders.service';
import type { Env } from '../config/env.schema';
import { requireTenantId, withTenant, withoutTenantScope, type TenantContext } from '@tp/tenancy';

/** An open position with something a price can set off. Every figure is text. */
interface GuardedPosition {
  readonly id: string;
  readonly tenantId: string;
  readonly side: OrderSide;
  readonly version: number;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
  readonly trailingStopDistance: string | null;
  readonly highWaterPrice: string | null;
}

/** An order waiting for the market. */
interface RestingOrder {
  readonly id: string;
  readonly tenantId: string;
  readonly side: OrderSide;
  readonly type: 'LIMIT' | 'STOP' | 'STOP_LIMIT';
  readonly version: number;
  readonly price: string | null;
  readonly stopPrice: string | null;
  /** A STOP_LIMIT whose stop has been reached, and which now rests as a limit. */
  readonly activated: boolean;
  readonly expiresAt: string | null;
}

/**
 * Closes positions from price movement.
 *
 * This is the component that makes a stop-loss real: without it, SL and TP are
 * decorative fields that only take effect if the trader happens to be watching.
 *
 * Four things happen per tick, in this order:
 *
 *   1. Trailing stops ratchet — a level that has improved is persisted before
 *      anything is evaluated against it.
 *   2. Protective levels are evaluated on the executable exit price.
 *   3. Resting orders are expired, then fired.
 *   4. Accounts holding the symbol are checked for stop-out.
 *
 * Order matters twice over. Evaluating a stale trailing level would close a
 * position at a stop the trader had already moved away from. And resting orders
 * are expired *before* they are fired, so an order that lapsed at midnight
 * cannot open a position on the first tick after it.
 *
 * Stop-out runs last, on purpose: an order that just filled has consumed margin,
 * and the account has to be judged on the state it is actually in.
 *
 * ## Ticks arriving mid-pass
 *
 * They used to be dropped. That was fast and had a real cost: if the market
 * printed a stop level on a dropped tick and moved on, the stop was never
 * evaluated against the price that should have fired it — a guarantee failing at
 * exactly the moment stops matter most.
 *
 * They are now **coalesced**. A tick arriving mid-pass folds into a per-symbol
 * window holding the extremes since the last pass; when the pass finishes, the
 * window is drained and another pass runs against those extremes. Memory is four
 * decimals per symbol regardless of tick rate, and the engine never falls behind
 * — the opposite failure a queue would have introduced.
 *
 * Detection asks "did the market trade through this level?", which the extremes
 * answer exactly. Execution still happens at the current price: the extreme has
 * already passed, and filling at a price nobody can deal at would be inventing a
 * fill.
 */
@Injectable()
export class TriggerEngineService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(TriggerEngineService.name);
  private unsubscribe: (() => void) | null = null;

  /**
   * Symbols with a pass in flight. A tick arriving mid-pass folds into `window`
   * instead of starting a second, overlapping pass.
   */
  private readonly inFlight = new Set<string>();

  /** Everything the market printed while a pass was running. */
  private readonly window = new TickWindow();

  /** Last stop-out evaluation per account, to bound repeated valuations. */
  private readonly lastStopOutCheck = new Map<string, number>();
  /** Instruments whose move has not yet been swept for stop-outs. */
  private readonly pendingStopOutChecks = new Set<string>();
  private sweepTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  /** When this instance last looked for fills that never finished. */
  private lastInterruptedFillSweep = Number.NEGATIVE_INFINITY;
  /** When this instance last looked for closes that never finished. */
  private lastAbandonedCloseSweep = Number.NEGATIVE_INFINITY;

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly symbols: SymbolsService,
    private readonly positions: PositionsService,
    private readonly orders: OrdersService,
    private readonly accountState: AccountStateService,
    private readonly ticks: TickBus,
    private readonly metrics: MetricsService,
    private readonly tenants: TenantResolver,
    private readonly leadership: LeadershipService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.getOrThrow('TRIGGER_ENGINE_ENABLED', { infer: true })) {
      this.logger.warn(
        'Trigger engine is disabled on this instance — it will not contend for the lease',
      );
      return;
    }
    /**
     * Attaching is conditional on holding the lease, not on the flag.
     *
     * Two engines on one tick is not a doubled workload, it is a doubled
     * *decision*: the same position stopped out twice and the same resting
     * order filled twice, because both engines read `OPEN` before either wrote.
     * The flag says this instance may contend; the lease says it may act.
     */
    this.leadership.campaign(LeaderLoop.TRIGGER_ENGINE, {
      onAcquired: () => this.attach(),
      onLost: (reason) => this.detach(reason),
    });
  }

  onApplicationShutdown(): void {
    this.detach('SHUTDOWN');
  }

  private attach(): void {
    if (this.unsubscribe !== null) return;
    this.stopped = false;
    this.unsubscribe = this.ticks.subscribe((tick) => this.onTick(tick));
    this.scheduleSweep();
    this.logger.log('Trigger engine attached to the tick stream');
  }

  private detach(reason: string): void {
    this.stopped = true;
    if (this.sweepTimer !== null) clearTimeout(this.sweepTimer);
    this.sweepTimer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (reason !== 'SHUTDOWN') {
      this.logger.warn(
        { reason },
        "Trigger engine detached — stop-loss and take-profit are another instance's job now",
      );
    }
  }

  /**
   * Whether this pass may act.
   *
   * Asked at the top of every pass rather than trusted from attach time. The
   * lease can lapse between one tick and the next, and the check is local — it
   * reads a deadline this process recorded at its last successful renewal — so
   * it still answers correctly when the database is exactly what is
   * unreachable.
   */
  private mayAct(): boolean {
    return !this.stopped && this.leadership.isLeading(LeaderLoop.TRIGGER_ENGINE);
  }

  /** Exposed so tests can drive the engine without a live feed. */
  async onTick(tick: Tick): Promise<void> {
    this.window.observe(tick);
    // Recorded either way: the window is this instance's view of the market and
    // stays current whether or not it is the instance allowed to act on it. A
    // successor that has just taken the lease then starts with real history
    // rather than a single tick's worth.
    if (!this.mayAct()) return;
    // A pass is already running for this symbol. The tick is recorded, not lost,
    // and the running pass will pick it up when it drains again.
    if (this.inFlight.has(tick.symbol)) return;

    this.inFlight.add(tick.symbol);
    try {
      // Loop rather than return: ticks that arrived during a pass are drained by
      // the next iteration, so the engine catches up instead of leaving the last
      // of a burst unevaluated.
      for (;;) {
        const coalesced = this.window.drain(tick.symbol);
        if (coalesced === null) return;
        if (coalesced.observed > 1) {
          this.metrics.ticksCoalesced.inc({ symbol: tick.symbol }, coalesced.observed - 1);
        }
        await this.runPass(coalesced);
      }
    } finally {
      this.inFlight.delete(tick.symbol);
    }
  }

  /**
   * One pass over what this symbol's move implies.
   *
   * The three price comparisons stay here, synchronous with the tick, because
   * they *are* the tick: "did the market trade through this stop" is answered
   * exactly, from the coalesced range, and answering it late would mean firing a
   * stop at a price the market has already left.
   *
   * The stop-out sweep does not. It is a *valuation* of every account holding
   * this instrument, and it used to run inline — with seven hundred such
   * accounts on the platform, a single tick took six seconds to process. Because
   * `TickBus` awaits its handlers, that was six seconds of back-pressure on the
   * feed: measured at idle, the newest price on a quiet instance was seven
   * seconds old, and the engine then refused orders against it with
   * `STALE_QUOTE`.
   *
   * Moving it off this path makes stop-outs *more* timely, not less. It was
   * already throttled per account by `STOP_OUT_CHECK_INTERVAL_MS`, so no account
   * was ever valued on every tick; what changes is that the valuation now
   * happens against a price that is current rather than one the sweep itself
   * made stale.
   */
  /**
   * A price move is not a tenant's event, and the work it implies is.
   *
   * The engine runs once per instance and a tick is a fact about the market:
   * every firm holding that instrument is affected, so *finding* the affected
   * rows must cross the boundary. Acting on one must not — closing a position
   * writes to a ledger, sends a notification and moves money, and all of that
   * belongs to exactly one tenant.
   *
   * So every sweep in this file has the same shape: one cross-tenant discovery
   * that says so and carries its reason, then the work re-entered inside each
   * row's own tenant. The alternative — running the whole sweep unscoped —
   * would have made the tick path the one place on the platform where writes
   * routinely happen with no tenant, which is precisely the property the guard
   * exists to prevent.
   */
  private async findAcrossTenants<T extends { readonly tenantId: string }>(
    what: string,
    find: () => Promise<T[]>,
  ): Promise<Array<{ row: T; tenant: TenantContext }>> {
    return this.inTheirTenants(
      await withoutTenantScope(
        `a price moves for every tenant holding the instrument (${what})`,
        find,
      ),
    );
  }

  /** Each row with the tenant whose work it is. */
  private async inTheirTenants<T extends { readonly tenantId: string }>(
    rows: readonly T[],
  ): Promise<Array<{ row: T; tenant: TenantContext }>> {
    const grouped: Array<{ row: T; tenant: TenantContext }> = [];
    for (const row of rows) {
      const tenant = await this.tenants.byId(row.tenantId);
      // A suspended or deleted tenant's rows are skipped, not failed on. Its
      // positions are not this engine's to close while it is not trading.
      if (tenant === null) continue;
      grouped.push({ row, tenant });
    }
    return grouped;
  }

  private async runPass(coalesced: CoalescedTick): Promise<void> {
    const { symbol } = coalesced.latest;
    const waiting = await this.waitingOn(symbol);
    const guarded = await this.advanceTrailingStops(coalesced, waiting.positions);
    await this.fireProtectiveOrders(coalesced, guarded);
    await this.workRestingOrders(coalesced, waiting.orders);
    this.pendingStopOutChecks.add(symbol);
  }

  /**
   * Everything a price of this instrument could set off, read at once.
   *
   * Three queries used to ask this one after another — trailing stops, then
   * protective levels, then resting orders — on every tick of every
   * instrument, whether or not anything was waiting. A stop was found only
   * after two of them had come back. One read finds everything, and is most of
   * what this engine asks of the database on a quiet day.
   *
   * It is what was waiting when the pass began. Each action it leads to is
   * conditional on the row still being as read, so what changes meanwhile wins,
   * and what arrives meanwhile is met by the next tick.
   */
  private async waitingOn(symbol: string): Promise<{
    positions: Array<{ row: GuardedPosition; tenant: TenantContext }>;
    orders: Array<{ row: RestingOrder; tenant: TenantContext }>;
  }> {
    const [found] = await withoutTenantScope(
      'a price moves for every tenant holding the instrument (stops, trails and resting orders)',
      () =>
        this.prisma.$queryRaw<Array<{ positions: GuardedPosition[]; orders: RestingOrder[] }>>`
          SELECT COALESCE((
                   SELECT json_agg(json_build_object(
                            'id', p.id, 'tenantId', p.tenant_id, 'side', p.side,
                            'version', p.version, 'stopLoss', p.stop_loss::text,
                            'takeProfit', p.take_profit::text,
                            'trailingStopDistance', p.trailing_stop_distance::text,
                            'highWaterPrice', p.high_water_price::text))
                     FROM positions p
                    WHERE p.symbol_id = s.id AND p.status = 'OPEN'
                      AND (p.stop_loss IS NOT NULL OR p.take_profit IS NOT NULL
                           OR p.trailing_stop_distance IS NOT NULL)
                 ), '[]'::json) AS positions,
                 COALESCE((
                   -- Oldest first: two orders resting at one price fill in the
                   -- order they were placed.
                   SELECT json_agg(json_build_object(
                            'id', o.id, 'tenantId', o.tenant_id, 'side', o.side, 'type', o.type,
                            'version', o.version, 'price', o.price::text,
                            'stopPrice', o.stop_price::text,
                            'activated', o.activated_at IS NOT NULL,
                            'expiresAt', o.expires_at) ORDER BY o.created_at, o.id)
                     FROM orders o
                    WHERE o.symbol_id = s.id AND o.status = 'PENDING'
                      AND o.type IN ('LIMIT', 'STOP', 'STOP_LIMIT')
                 ), '[]'::json) AS orders
            FROM symbols s
           WHERE s.code = ${symbol}`,
    );
    const plain = (value: string | null): string | null =>
      value === null ? null : toDecimal(value).toString();
    return {
      positions: await this.inTheirTenants(
        (found?.positions ?? []).map((position) => ({
          ...position,
          stopLoss: plain(position.stopLoss),
          takeProfit: plain(position.takeProfit),
          trailingStopDistance: plain(position.trailingStopDistance),
          highWaterPrice: plain(position.highWaterPrice),
        })),
      ),
      orders: await this.inTheirTenants(
        (found?.orders ?? []).map((order) => ({
          ...order,
          price: plain(order.price),
          stopPrice: plain(order.stopPrice),
        })),
      ),
    };
  }

  /**
   * Value the accounts exposed to whatever has moved, and liquidate what must
   * be liquidated.
   *
   * Exposed so tests can drive one sweep without waiting for the loop.
   */
  async sweepStopOuts(nowMs: number = Date.now()): Promise<void> {
    /**
     * Asked again here, not only before the timer was set. A sweep liquidates
     * positions; the lease can lapse between the timer being armed and its
     * callback running, and a liquidation decided by an instance that is no
     * longer the leader is a second engine's worth of closes.
     */
    if (!this.mayAct()) return;
    const symbols = [...this.pendingStopOutChecks];
    this.pendingStopOutChecks.clear();
    if (symbols.length === 0) return;

    const throttleMs = this.config.getOrThrow('STOP_OUT_CHECK_INTERVAL_MS', { infer: true });

    const due = new Map<string, TenantContext>();
    for (const symbol of symbols) {
      const exposed = await this.findAcrossTenants('accounts exposed to a symbol', () =>
        this.prisma.position.findMany({
          where: { status: 'OPEN', symbol: { code: symbol } },
          select: { accountId: true, tenantId: true },
          distinct: ['accountId'],
        }),
      );
      for (const { row, tenant } of exposed) {
        if (nowMs - (this.lastStopOutCheck.get(row.accountId) ?? 0) < throttleMs) continue;
        due.set(row.accountId, tenant);
      }
    }
    if (due.size === 0) return;

    for (const accountId of due.keys()) this.lastStopOutCheck.set(accountId, nowMs);

    /**
     * Serially, on purpose.
     *
     * A liquidation closes positions and writes to the ledger. Running several
     * at once would put concurrent write transactions against different accounts
     * into the same pass — which is safe, but it is also the moment the database
     * is most contended, and a stop-out sweep must not be what makes the trading
     * path slow. One at a time keeps the sweep a background cost.
     */
    for (const [accountId, tenant] of due) {
      try {
        // A liquidation closes positions, writes to a ledger and notifies a
        // trader. Every one of those belongs to one firm.
        await withTenant(tenant, () => this.liquidateIfRequired(accountId));
      } catch (error) {
        this.logger.error({ err: error, accountId }, 'Stop-out check failed');
      }
    }
  }

  /**
   * Reject the resting orders a fill claimed and never finished.
   *
   * `fillPending` claims an order (PENDING → TRIGGERED) in one write and fills
   * it in a later transaction. A process that dies between the two leaves the
   * order `TRIGGERED` with nothing to move it: no pass reads that status, the
   * pending list does not show it, and a cancel refuses it. Once a minute the
   * leader looks for claims older than `INTERRUPTED_FILL_AFTER_MS` and rejects
   * them, which tells the trader. A fill still running when the sweep reaches
   * its order loses (`ClaimLost`) and opens nothing.
   *
   * Exposed so tests can drive it.
   */
  async sweepInterruptedFills(nowMs: number = Date.now()): Promise<number> {
    if (!this.mayAct()) return 0;
    if (nowMs - this.lastInterruptedFillSweep < 60_000) return 0;
    this.lastInterruptedFillSweep = nowMs;

    const stuck = await this.findAcrossTenants('fills that never finished', () =>
      this.prisma.order.findMany({
        where: {
          status: OrderStatus.TRIGGERED,
          updatedAt: { lte: new Date(nowMs - INTERRUPTED_FILL_AFTER_MS) },
        },
        select: { id: true, tenantId: true },
        orderBy: { updatedAt: 'asc' },
        take: 100,
      }),
    );
    let rejected = 0;
    for (const { row, tenant } of stuck) {
      if (await withTenant(tenant, () => this.orders.rejectInterruptedFill(row.id))) rejected += 1;
    }
    return rejected;
  }

  /**
   * Reopen the positions a close claimed and never finished.
   *
   * The position-side twin of `sweepInterruptedFills`: a close that died
   * between its claim (OPEN → CLOSING) and its settlement left the position
   * where no stop-loss, take-profit or stop-out reads it and every close is
   * refused. Once a minute the leader reopens claims older than
   * `ABANDONED_CLOSE_AFTER_MS`, which puts it back under all three.
   *
   * Exposed so tests can drive it.
   */
  async sweepAbandonedCloses(nowMs: number = Date.now()): Promise<number> {
    if (!this.mayAct()) return 0;
    if (nowMs - this.lastAbandonedCloseSweep < 60_000) return 0;
    this.lastAbandonedCloseSweep = nowMs;

    const stuck = await this.findAcrossTenants('closes that never finished', () =>
      this.prisma.position.findMany({
        where: {
          status: 'CLOSING',
          updatedAt: { lte: new Date(nowMs - ABANDONED_CLOSE_AFTER_MS) },
        },
        select: { id: true, version: true, tenantId: true },
        orderBy: { updatedAt: 'asc' },
        take: 100,
      }),
    );
    let reopened = 0;
    for (const { row, tenant } of stuck) {
      if (
        await withTenant(tenant, () => this.positions.releaseAbandonedClose(row.id, row.version))
      ) {
        reopened += 1;
      }
    }
    return reopened;
  }

  /**
   * A self-rescheduling timeout, not an interval: a sweep that overruns its
   * cadence delays the next one rather than queueing a burst behind it.
   */
  private scheduleSweep(): void {
    const throttleMs = this.config.getOrThrow('STOP_OUT_CHECK_INTERVAL_MS', { infer: true });
    const delay = Math.max(100, Math.min(throttleMs, 1_000));

    this.sweepTimer = setTimeout(() => {
      void this.sweepStopOuts()
        .catch((error: unknown) => {
          this.logger.error({ err: error }, 'Stop-out sweep failed');
        })
        .then(() => this.sweepInterruptedFills())
        .catch((error: unknown) => {
          this.logger.error({ err: error }, 'Interrupted-fill sweep failed');
        })
        .then(() => this.sweepAbandonedCloses())
        .catch((error: unknown) => {
          this.logger.error({ err: error }, 'Abandoned-close sweep failed');
        })
        .finally(() => {
          this.sweepTimer = null;
          if (!this.stopped) this.scheduleSweep();
        });
    }, delay);
    this.sweepTimer.unref?.();
  }

  /**
   * Expire and fire the resting orders on this symbol, oldest first, so two
   * orders resting at the same price fill in the order they were placed — the
   * only fair rule when both are reached by the same tick.
   */
  private async workRestingOrders(
    coalesced: CoalescedTick,
    resting: ReadonlyArray<{ row: RestingOrder; tenant: TenantContext }>,
  ): Promise<void> {
    const tick = coalesced.latest;
    if (this.symbols.find(tick.symbol) === undefined) return;

    const now = Date.now();
    for (const { row: order, tenant } of resting) {
      const expiresAt = order.expiresAt === null ? null : Date.parse(order.expiresAt);
      if (isExpired({ timeInForce: '', expiresAt }, now)) {
        await withTenant(tenant, () => this.orders.expirePending(order.id));
        continue;
      }
      // What the order is waiting for now: its one price, or — for a
      // stop-limit — its stop until reached and its limit after.
      const leg = activeLeg(order);
      if (leg === null) continue;
      if (!shouldTriggerPendingOverRange(leg.type, order.side, leg.price, coalesced)) continue;

      if (order.type === 'STOP_LIMIT' && !order.activated) {
        /**
         * The stop was reached: the order becomes a limit. Then, in the same
         * pass, it is offered the fill a limit gets — at the latest price if
         * that honours the limit, otherwise it rests. A buy whose limit sits
         * above its stop therefore fills on the tick that activates it, as
         * long as the ask is still at or under the limit; one whose limit is
         * below waits for the market to come back to it.
         */
        let activated: 'activated' | 'lost';
        try {
          activated = await withTenant(tenant, () =>
            this.orders.activateStopLimit(order.id, order.version, tick),
          );
        } catch (error) {
          // One order's failed write must not cost the orders behind it their
          // pass. Nothing changed (the activation is one transaction), and the
          // next tick that reaches the stop tries again.
          this.logger.error({ err: error, orderId: order.id }, 'Stop-limit activation failed');
          continue;
        }
        if (activated === 'lost') continue;
      }

      // `fillPending` fills the order only as it read it, so a concurrent pass
      // loses rather than opening a second position from one order. It counts
      // its own outcome against `ordersSubmitted`, including a risk rejection.
      await withTenant(tenant, () => this.orders.fillPending(order.id, tick));
    }
  }

  /**
   * Ratchet the trailing stops, and return the positions with the levels they
   * now have — which is what the protective pass must judge. Evaluating the
   * level as it was would close a position at a stop that has moved away.
   */
  private async advanceTrailingStops(
    coalesced: CoalescedTick,
    positions: ReadonlyArray<{ row: GuardedPosition; tenant: TenantContext }>,
  ): Promise<Array<{ row: GuardedPosition; tenant: TenantContext }>> {
    const spec = this.symbols.find(coalesced.latest.symbol)?.spec;
    if (spec === undefined) return [...positions];

    const now: Array<{ row: GuardedPosition; tenant: TenantContext }> = [];
    for (const held of positions) {
      const { row: position, tenant } = held;
      const distance = position.trailingStopDistance;
      if (distance === null) {
        now.push(held);
        continue;
      }

      // The best price in the window, not merely the latest: a trailing stop
      // that missed a spike it was busy during would then sit further from the
      // market than the trader asked for.
      const highWater =
        position.highWaterPrice === null
          ? bestExitInRange(position.side, coalesced)
          : nextHighWater(
              position.side,
              position.highWaterPrice,
              favourableQuote(position.side, coalesced),
            );
      const moved = nextTrailingStop(spec, position.side, distance, highWater, position.stopLoss);
      if (moved === null && highWater === position.highWaterPrice) {
        now.push(held);
        continue;
      }

      // Version-guarded: if the trader moved the stop themselves between the
      // read and this write, their value wins and the ratchet retries next tick.
      const { count } = await withTenant(tenant, () =>
        this.prisma.position.updateMany({
          where: { id: position.id, status: 'OPEN', version: position.version },
          data: {
            highWaterPrice: highWater,
            ...(moved === null ? {} : { stopLoss: moved }),
            version: { increment: 1 },
          },
        }),
      );
      if (count === 1) {
        now.push({ row: { ...position, stopLoss: moved ?? position.stopLoss }, tenant });
        continue;
      }
      // Theirs, then, whatever it is: judged on this tick like everybody's.
      const levels = await withTenant(tenant, () =>
        this.prisma.position.findFirst({
          where: { id: position.id, status: 'OPEN' },
          select: { stopLoss: true, takeProfit: true },
        }),
      );
      if (levels === null) continue;
      now.push({
        row: {
          ...position,
          stopLoss: levels.stopLoss?.toString() ?? null,
          takeProfit: levels.takeProfit?.toString() ?? null,
        },
        tenant,
      });
    }
    return now;
  }

  private async fireProtectiveOrders(
    coalesced: CoalescedTick,
    positions: ReadonlyArray<{ row: GuardedPosition; tenant: TenantContext }>,
  ): Promise<void> {
    for (const { row: position, tenant } of positions) {
      const reason = evaluateProtectiveTriggerOverRange(
        position.side,
        { stopLoss: position.stopLoss, takeProfit: position.takeProfit },
        coalesced,
      );
      if (reason === null) continue;
      await withTenant(tenant, () => this.closeTriggered(position.id, reason, coalesced.latest));
    }
  }

  /**
   * Liquidates one account if it has fallen through its stop-out level.
   *
   * Positions are closed largest-margin-first and one at a time, re-valuing
   * after each: closing one position frees margin, and the account frequently
   * recovers before the rest need to go. Dumping the whole book at once would
   * cost the trader positions that did not have to be closed.
   */
  private async liquidateIfRequired(accountId: string): Promise<void> {
    const settings = await this.prisma.accountSettings.findUnique({ where: { accountId } });
    if (settings === null) return;
    const stopOutLevel = settings.stopOutLevelPercent.toString();

    // Bounded so a pathological account cannot occupy the tick loop.
    for (let pass = 0; pass < 20; pass += 1) {
      const valuation = await this.accountState.valuate(accountId);
      if (!isStopOut(valuation.state, stopOutLevel)) return;

      const worst = [...valuation.positions].sort((a, b) =>
        toDecimal(b.margin.amount).comparedTo(toDecimal(a.margin.amount)),
      )[0];
      if (worst === undefined) return;

      this.logger.warn(
        {
          accountId,
          marginLevel: valuation.state.marginLevel?.toString(),
          stopOutLevel,
          positionId: worst.positionId,
        },
        'Stop-out: liquidating a position',
      );

      await this.prisma.riskEvent.create({
        data: {
          tenantId: requireTenantId(),
          accountId,
          rule: 'stop-out',
          code: 'STOP_OUT',
          severity: 'CRITICAL',
          message: `Margin level ${valuation.state.marginLevel?.toDecimalPlaces(2).toString() ?? 'n/a'}% reached the ${stopOutLevel}% stop-out level`,
          snapshot: {
            equity: valuation.state.equity.toString(),
            usedMargin: valuation.state.usedMargin.toString(),
            freeMargin: valuation.state.freeMargin.toString(),
            liquidated: worst.positionId,
          },
        },
      });

      const closed = await this.closeTriggered(worst.positionId, CloseReason.LIQUIDATION, null);
      // If the close could not proceed, stop rather than spinning: the next
      // tick will try again with a fresh price.
      if (!closed) return;
    }
  }

  private async closeTriggered(
    positionId: string,
    reason: CloseReason,
    tick: Tick | null,
  ): Promise<boolean> {
    try {
      const result = await this.positions.closeForSystem(positionId, null, reason);
      this.metrics.ordersSubmitted.inc({
        symbol: tick?.symbol ?? 'unknown',
        type: 'TRIGGER',
        outcome: reason.toLowerCase(),
      });
      this.logger.log(
        { positionId, reason, exitPrice: result.exitPrice, netPnl: result.netPnl },
        'Position closed by the trigger engine',
      );
      return true;
    } catch (error) {
      // Losing the CLOSING race is the expected outcome when a trader closed
      // manually a moment earlier, and is not an error worth alarming about.
      if (
        isDomainError(error) &&
        (error.code === TradingErrorCode.POSITION_ALREADY_CLOSING ||
          error.code === TradingErrorCode.POSITION_NOT_FOUND)
      ) {
        return false;
      }
      this.logger.error({ err: error, positionId, reason }, 'Trigger close failed');
      return false;
    }
  }
}
