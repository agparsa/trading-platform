import { Injectable, Logger } from '@nestjs/common';
import {
  checkVolume,
  commissionForLeg,
  entryPriceFor,
  exitPriceFor,
  grossPnl,
  isDecimalString,
  Money,
  normalizePrice,
  normalizeVolume,
  requiredMargin,
  notionalValue,
  toDecimal,
  type Decimal,
  type SymbolSpec,
} from '@tp/financial-core';
import {
  activeLeg,
  orderTrail,
  traderEventPayload,
  shouldTriggerPending,
  transitionOrder,
  validatePendingPrice,
  validateProtectiveLevels,
  validateStopLimit,
} from '@tp/trading-core';
import {
  DEFAULT_RISK_RULES,
  RiskEngine,
  type ProposedOrder,
  type RiskContext,
} from '@tp/risk-core';
import {
  DomainError,
  DomainEvent,
  type OrderEndedPayload,
  type OrderSide,
  OrderStatus,
  Permission,
  TradingErrorCode,
  accountStatusPolicy,
  Feature,
} from '@tp/shared-types';
import { Prisma, type Account } from '@prisma/client';
import { OrderTimeline } from './order-timeline';
import { PrismaService } from '../prisma/prisma.service';
import { FeaturesService } from '../features/features.service';
import { FeesService, withCommission } from '../fees/fees.service';
import { SymbolsService } from '../symbols/symbols.service';
import { QuoteService } from '../market/quote.service';
import { ConversionService } from '../market/conversion.service';
import { AccountAccessService } from '../accounts/account-access.service';
import { KillSwitchService } from '../operations/kill-switch.service';
import { LedgerService } from '../accounts/ledger.service';
import { MetricsService } from '../metrics/metrics.service';
import { AuditService } from '../common/audit/audit.service';
import { EventsService } from '../realtime/events.service';
import { TradingThrottle } from './trading-throttle.service';
import {
  prepareFill,
  RESTING,
  writeFill,
  type FillInput,
  type FillWrite,
  type PreparedFill,
} from './opening-fill';
import { TradingReads, type AccountFacts } from './trading-reads';
import {
  IdempotencyService,
  isKeyTaken,
  KeyTaken,
  type IdempotencyTicket,
} from '../common/idempotency/idempotency.service';
import { currentIdempotencyClaim } from '../common/request-scope';
import { ExternalExecutionService } from './external-execution.service';
import { endOfTradingDay, isSessionOpen } from '../market/session';
import { AccountStateService, type AccountValuation } from './account-state.service';
import { RiskContextBuilder } from './risk-context.builder';
import {
  NOTHING_LEFT,
  replayed,
  type Answered,
  type ModifyPendingRequest,
  type OpenPositionRequest,
  type OrderPreview,
  type OrderResult,
  type PendingOrderResult,
  type PlacePendingRequest,
} from './trading.types';
import type { Tick } from '@tp/market-core';
import { ConfigService } from '@nestjs/config';
import { Inject } from '@nestjs/common';
import type { Env } from '../config/env.schema';
import { requireTenantId } from '@tp/tenancy';
import { positionView } from './position-view';

/**
 * Carries a risk rejection out of the work that discovered it.
 *
 * Risk may be evaluated inside the account's write lock, which means a rejection
 * has to escape a transaction that must roll back. It cannot record the risk
 * event on its way out — a write inside a rolled-back transaction is a write
 * that never happened, and the rejection would leave no trace at all.
 *
 * So the decision travels out in this, and the caller records it once the
 * rollback is complete.
 */
class RiskRejection extends Error {
  constructor(
    readonly violations: readonly { rule: string; code: string; message: string }[],
    readonly valuation: { state: { equity: Money; freeMargin: Money; usedMargin: Money } },
  ) {
    super('Order rejected by risk');
    this.name = 'RiskRejection';
  }
}

/**
 * How long an order may stay `TRIGGERED` before it is taken to be the leftover
 * of a fill that died.
 *
 * A fill is one statement now and leaves nothing behind, so nothing in this
 * version writes `TRIGGERED` on its own. A version before it did: it claimed
 * the order in one write and filled it in a later one, and a process killed in
 * between left an order out of the pending list, out of every later pass, not
 * cancellable, and the trader never told. The sweep that rejects those stays,
 * for a deploy that catches the old version mid-fill.
 */
export const INTERRUPTED_FILL_AFTER_MS = 2 * 60_000;

/** An order with everything it is judged and written by. */
interface PricedOrder {
  readonly facts: AccountFacts;
  readonly limits: RiskContext['limits'];
  readonly now: number;
  readonly proposed: ProposedOrder;
  readonly commission: Money;
  readonly input: FillInput;
}

/**
 * Market-order submission.
 *
 * The ordering below is not arbitrary, and it changed once for a reason worth
 * knowing.
 *
 * Everything that can reject on the *request alone* — validation, session,
 * volume, pricing — happens before the transaction opens, so a malformed order
 * costs one read-only pass and holds no row locks.
 *
 * **Margin and risk are only as good as the moment they are read**, and for a
 * long time nothing held that moment still. They read the account's free margin,
 * which another order can spend between the read and the write. Two orders
 * arriving together both saw the same free margin, both concluded they fitted,
 * and both opened: a $5,000 account holding $9,167 of margin, past its stop-out
 * level from the instant it was created.
 *
 * So an evaluation is never acted on unless the account is still the one that
 * was evaluated. There are two ways to be sure of that, and a fill uses both:
 *
 *  1. **Compare and write.** The account's version is read with its money, the
 *     order is evaluated, and the fill — one statement — asks for that version.
 *     Everything that moves the balance or opens, closes or re-sizes a position
 *     moves the version in the same write, so if it is unchanged, so is the
 *     answer; if it has changed, the statement writes nothing. No lock is held
 *     while anything is decided, and the database is asked twice in all.
 *  2. **Lock and look again.** When the account did change in between, the order
 *     takes the account's row, reads the money afresh under the lock and is
 *     evaluated a second time against what is really there. That is the path
 *     every order used to take. It always decides, however busy the account is.
 *
 * Neither path skips a check, and neither can act on a stale one.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);
  private readonly risk = new RiskEngine(DEFAULT_RISK_RULES);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccountAccessService,
    private readonly killSwitch: KillSwitchService,
    private readonly symbols: SymbolsService,
    private readonly quotes: QuoteService,
    private readonly conversion: ConversionService,
    private readonly accountState: AccountStateService,
    private readonly riskContext: RiskContextBuilder,
    private readonly ledger: LedgerService,
    private readonly metrics: MetricsService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly external: ExternalExecutionService,
    private readonly throttle: TradingThrottle,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    private readonly features: FeaturesService,
    private readonly fees: FeesService,
    private readonly reads: TradingReads,
    private readonly idempotency: IdempotencyService,
  ) {}

  /**
   * What this order would cost, without placing it.
   *
   * ## Why this is on the server
   *
   * §14 wants the order ticket to show estimated commission and margin before
   * submission. The obvious alternative is to compute them in the client — and
   * that means money arithmetic in JavaScript floats, reimplemented on the web,
   * on Android and on iOS, drifting apart from each other and from the engine
   * that actually charges the trader. Every figure below comes from the same
   * functions `openPosition` uses a few lines down.
   *
   * ## Why the answer is explicitly an estimate
   *
   * The risk evaluation here runs **outside** the account lock. `openPosition`
   * takes that lock before it evaluates, for a reason its own comment sets out
   * at length: two orders that each read the same free margin and each conclude
   * they fit will both open, and the account ends up past its stop-out level on
   * positions it should never have held.
   *
   * A preview cannot hold a lock — it would serialise every keystroke in every
   * order ticket against real order flow. So it reports what risk says right
   * now and calls that `wouldBeAccepted`, and the real decision is still made
   * under the lock. Two tickets that both preview as fine can still not both
   * fill, and that is correct rather than a defect.
   *
   * ## What it deliberately does not do
   *
   * Write anything. No order row, no audit entry, no idempotency key. It is a
   * read, it is safe to call on every keystroke, and it consults the kill
   * switch only to *report* a halt rather than to refuse the question.
   */
  async preview(userId: string, request: OpenPositionRequest): Promise<OrderPreview> {
    const now = Date.now();
    const symbolCode = request.symbol.toUpperCase();
    const instrument = this.symbols.require(symbolCode);
    const spec = instrument.spec;

    const { account } = await this.access.resolve(
      userId,
      request.accountId,
      Permission.ORDERS_READ,
    );

    const warnings: string[] = [];
    if (!accountStatusPolicy(account.status).open) {
      warnings.push(accountStatusPolicy(account.status).explanation);
    }
    if (!isSessionOpen(instrument.session, now)) {
      warnings.push(`${symbolCode} is outside its trading session.`);
    }
    try {
      // Asked rather than asserted: a preview reports a halt, it does not refuse
      // to answer because of one. A trader who cannot open should still be able
      // to see what they would have been committing to.
      this.killSwitch.assertMayOpenRisk();
    } catch (error) {
      warnings.push(error instanceof DomainError ? error.message : 'Trading is halted.');
    }

    // Snapped down to the lot grid, exactly as the real order would, so the
    // ticket shows the volume that will actually trade rather than the one the
    // trader typed.
    const volume = normalizeVolume(spec, request.volume);
    const volumeCheck = checkVolume(spec, volume);
    if (!volumeCheck.ok) {
      throw new DomainError(
        TradingErrorCode.INVALID_VOLUME,
        `Volume ${request.volume} is not tradeable for ${symbolCode} (${volumeCheck.reason})`,
        {
          requested: request.volume,
          min: spec.minVolume,
          max: spec.maxVolume,
          step: spec.volumeStep,
        },
      );
    }

    const tick = await this.quotes.requireFresh(symbolCode, now);
    const entryPrice = normalizePrice(spec, entryPriceFor(request.side, tick));

    try {
      validateProtectiveLevels(spec, request.side, entryPrice.toString(), {
        stopLoss: request.stopLoss ?? null,
        takeProfit: request.takeProfit ?? null,
      });
    } catch (error) {
      // Reported, not thrown. A trader dragging a stop loss through the current
      // price should see why the ticket refuses, not have the preview vanish.
      warnings.push(error instanceof DomainError ? error.message : 'Invalid protective levels.');
    }

    const rate = await this.conversion.rate(spec.quoteCurrency, account.currency);
    const margin = requiredMargin({
      spec,
      volume,
      price: entryPrice,
      accountLeverage: account.leverage,
      accountCurrency: account.currency,
      quoteToAccountRate: rate,
    });
    const notional = Money.of(
      notionalValue(spec, volume, entryPrice),
      spec.quoteCurrency,
    ).convertTo(account.currency, rate);
    // What this account pays: its fee schedule's rate when it has one.
    const commission = commissionForLeg(
      await this.fees.commissionSpec(spec, symbolCode, account.id),
      volume,
      account.currency,
      rate,
    );

    const valuation = await this.accountState.valuate(account.id);
    const context = await this.riskContext.build(valuation, now);
    const decision = this.risk.evaluate(
      {
        symbol: symbolCode,
        spec,
        side: request.side,
        volume: volume.toString(),
        price: entryPrice.toString(),
        requiredMargin: margin,
        notional,
      },
      context,
    );

    /**
     * What the position would make or lose if its stop or target were hit:
     * price P&L at that level, in the account's currency, by the same
     * `grossPnl` a close settles with. Before commission and swap, and at
     * today's conversion rate — an estimate, labelled as one on the ticket.
     * A level that is not a number answers nothing rather than a guess.
     */
    const outcomeAt = (level: string | null | undefined): string | null =>
      level === null || level === undefined || !isDecimalString(level)
        ? null
        : grossPnl({
            spec,
            side: request.side,
            volume,
            entryPrice,
            exitPrice: level,
            accountCurrency: account.currency,
            quoteToAccountRate: rate,
          })
            .round()
            .toString();

    const usedAfter = valuation.state.usedMargin.plus(margin);
    const freeAfter = valuation.state.equity.minus(usedAfter);
    const marginLevelAfter = usedAfter.isZero()
      ? null
      : // Percentage, and null rather than Infinity when nothing is used — the
        // same convention `computeAccountState` follows, so the ticket and the
        // account screen agree.
        valuation.state.equity.amount.div(usedAfter.amount).mul(100).toFixed(2);

    return {
      symbol: symbolCode,
      side: request.side,
      volume: volume.toString(),
      price: entryPrice.toString(),
      bid: tick.bid,
      ask: tick.ask,
      spread: toDecimal(tick.ask).minus(toDecimal(tick.bid)).toString(),
      notional: notional.toString(),
      requiredMargin: margin.toString(),
      estimatedCommission: commission.toString(),
      accountCurrency: account.currency,
      freeMarginBefore: valuation.state.freeMargin.toString(),
      freeMarginAfter: freeAfter.toString(),
      marginLevelAfter,
      atStopLoss: outcomeAt(request.stopLoss),
      atTakeProfit: outcomeAt(request.takeProfit),
      wouldBeAccepted: decision.allowed && warnings.length === 0,
      violations: decision.violations.map((violation) => violation.message),
      warnings,
    };
  }

  /**
   * A market order, answered when everything about it is done.
   *
   * For callers with nobody waiting on a screen: a reversal, a script, a test.
   */
  async openPosition(userId: string, request: OpenPositionRequest): Promise<OrderResult> {
    const { result, after } = await this.submitMarket(userId, request);
    await after;
    return result;
  }

  /**
   * A market order, answered as soon as it is committed.
   *
   * `after` is what the answer does not wait for: telling the sockets, the
   * other instances and the notifier, and the audit row. The caller owns it —
   * see `AfterAnswer`.
   *
   * With a `ticket`, the request's idempotency record is written by the same
   * statement as the fill, answer included. There is no claim to make first and
   * nothing to complete afterwards, so there is no moment at which a crash can
   * leave an order filled and its key saying otherwise.
   *
   * §50's timeline wraps the whole submission, refusals included.
   *
   * A refused order's timings are the interesting ones: a refusal usually
   * happens *after* the risk valuation rather than before it, so the path that
   * ends in "no" is often the slower of the two. Recording only successes would
   * leave the expensive half of the traffic unmeasured — and the half a trader
   * is most likely to complain about.
   */
  async submitMarket(
    userId: string,
    request: OpenPositionRequest,
    ticket: IdempotencyTicket | null = null,
  ): Promise<Answered<OrderResult>> {
    const timeline = new OrderTimeline();
    try {
      return await this.submit(userId, request, ticket, timeline);
    } catch (error) {
      if (ticket === null || !isKeyTaken(error)) throw error;
      // Another attempt with this key finished while this one was being
      // decided. This one wrote nothing; what that one did is the answer.
      const existing = await this.idempotency.find(ticket);
      if (existing === null) throw error;
      const answer = this.idempotency.answerFor<OrderResult>(ticket, existing);
      if (answer.kind !== 'replayed') throw error;
      return replayed(answer.result);
    } finally {
      this.recordTimeline(timeline, timeline.instrument ?? undefined);
    }
  }

  /**
   * What each stage cost, into the metrics and into one log line.
   *
   * Unmarked stages are absent rather than zero. An order refused at validation
   * never priced anything, and reporting a zero for it would put a spike of
   * zeros into the `priced` histogram and quietly move its median.
   */
  private recordTimeline(timeline: OrderTimeline, symbol?: string): void {
    for (const { stage, ms } of timeline.spans()) {
      this.metrics.orderStage.observe({ stage }, ms / 1000);

      /**
       * `tp_execution_latency_seconds` — acceptance to fill, by instrument.
       *
       * The same span as `tp_order_stage_seconds{stage="executed"}`, cut by
       * symbol instead of by stage, and that is not an oversight to tidy away
       * later: one illiquid instrument dragging is invisible in an aggregate
       * and is what the shipped dashboard's three panels and the
       * `ExecutionLatencyHigh` alert are drawn against. Until now that
       * histogram had never had a sample, so all four were permanently blank —
       * and `observability.md` calls this "the number that tells you whether
       * the engine is healthy under load".
       *
       * Only when the order reached `executed`: an order refused at validation
       * never executed anything, and a zero there would move the median of the
       * one histogram somebody pages on.
       */
      if (stage === 'executed' && symbol !== undefined) {
        this.metrics.executionLatency.observe({ symbol }, ms / 1000);
      }
    }
    this.logger.debug({ ...timeline.toLog(), totalMs: timeline.totalMs() }, 'Order timeline');
  }

  private async submit(
    userId: string,
    request: OpenPositionRequest,
    ticket: IdempotencyTicket | null,
    timeline: OrderTimeline,
  ): Promise<Answered<OrderResult>> {
    const now = timeline.startedAt;
    const symbolCode = request.symbol.toUpperCase();
    const instrument = this.symbols.require(symbolCode);
    // Past `require`, so it is a listed instrument and safe as a metrics
    // label — never the string the client sent. See OrderTimeline.
    timeline.recognised(symbolCode);
    const spec = instrument.spec;

    const facts = await this.reads.forOrder({
      userId,
      accountId: request.accountId,
      symbolCode,
      ticket,
    });
    /**
     * The key before everything else. A retry of an order that already filled
     * must be given that order — not told the account has no margin left,
     * which is true precisely because it filled.
     */
    if (ticket !== null && facts !== null && facts.stored !== null) {
      const answer = this.idempotency.answerFor<OrderResult>(ticket, facts.stored);
      if (answer.kind === 'replayed') return replayed(answer.result);
      // An older attempt died before it wrote anything. Taking its claim over
      // is the general form's business.
      return {
        result: await this.idempotency.run(ticket, () => this.openPosition(userId, request)),
        after: NOTHING_LEFT,
      };
    }

    // Opening a position takes on risk, so the halt applies. Closing one does
    // not, and deliberately does not consult this.
    this.killSwitch.assertMayOpenRisk();
    if (facts === null) throw this.access.notFound(request.accountId);
    const { account, masterAccountId } = this.access.decide(
      facts.account,
      facts.link,
      userId,
      Permission.ORDERS_CREATE,
    );
    if (!accountStatusPolicy(account.status).open) {
      throw new DomainError(
        TradingErrorCode.ACCOUNT_NOT_TRADEABLE,
        `This account is ${account.status.toLowerCase()} and cannot open positions`,
        { status: account.status },
      );
    }
    await this.throttle.assertAllowed(account.id);

    if (!isSessionOpen(instrument.session, now)) {
      throw new DomainError(
        TradingErrorCode.MARKET_CLOSED,
        `${symbolCode} is outside its trading session`,
        {
          symbol: symbolCode,
        },
      );
    }

    // Snap the requested volume down to the lot grid, then validate. Rounding
    // up would hand the trader more risk than they asked for.
    timeline.mark('received');
    const volume = normalizeVolume(spec, request.volume);
    const volumeCheck = checkVolume(spec, volume);
    if (!volumeCheck.ok) {
      throw new DomainError(
        TradingErrorCode.INVALID_VOLUME,
        `Volume ${request.volume} is not tradeable for ${symbolCode} (${volumeCheck.reason})`,
        {
          requested: request.volume,
          min: spec.minVolume,
          max: spec.maxVolume,
          step: spec.volumeStep,
        },
      );
    }

    /**
     * A trail from the fill onward is behind the firm's flag (§95), like a
     * trail set on an open position. Checked before the two paths part so a
     * firm with trailing off refuses it the same way whichever way the order
     * would have gone.
     */
    if (request.trailingStopDistance != null) {
      await this.features.assertEnabled(Feature.TRAILING_STOP);
    }

    /**
     * The one place the two execution paths part.
     *
     * Everything above is true of both: the account may trade, the market is
     * open, the volume is on the grid. Everything below prices from *this*
     * platform's quote and fills against its own ledger, which an account
     * whose money is at a venue must not do — so it goes to
     * `ExternalExecutionService`, whose shape is different for reasons that
     * do not fit in a branch (see that class).
     *
     * Deliberately after the checks and before the pricing: a venue-executed
     * order is still refused for a closed market and a bad volume by the same
     * code, and is never given a price this platform made up.
     */
    if (ExternalExecutionService.isExternal(account)) {
      const place = () => this.placeAtVenue(userId, request, account, symbolCode, volume);
      // Several writes around a call to somebody else's server: this one needs
      // its claim committed before anything leaves.
      return {
        result: await (ticket === null ? place() : this.idempotency.run(ticket, place)),
        after: NOTHING_LEFT,
      };
    }

    timeline.mark('validated');
    const tick = await this.quotes.requireFresh(symbolCode, now);
    const entryPrice = normalizePrice(spec, entryPriceFor(request.side, tick));

    validateProtectiveLevels(spec, request.side, entryPrice.toString(), {
      stopLoss: request.stopLoss ?? null,
      takeProfit: request.takeProfit ?? null,
    });

    const priced = await this.priced({
      facts,
      spec,
      side: request.side,
      volume,
      entryPrice,
      tick,
      now,
      symbolId: this.symbols.requireId(symbolCode),
      symbolCode,
      stopLoss: request.stopLoss ?? null,
      takeProfit: request.takeProfit ?? null,
      trailingStopDistance: request.trailingStopDistance ?? null,
      placedByMasterAccountId: masterAccountId,
      resting: null,
    });
    timeline.mark('priced');

    const fill = await this.fill({ ...priced, ticket });
    timeline.mark('executed');
    this.metrics.ordersSubmitted.inc({ symbol: symbolCode, type: 'MARKET', outcome: 'filled' });

    return {
      result: marketResult(fill),
      // The trader's own screen hears as the answer goes out; the rest of this
      // finishes behind it.
      after: Promise.all([
        this.announce(fill),
        this.audit.record({
          actorId: userId,
          actorType: 'USER',
          action: 'ORDER_CREATE',
          resourceType: 'Order',
          resourceId: fill.orderId,
          after: {
            symbol: symbolCode,
            side: request.side,
            volume: volume.toString(),
            price: entryPrice.toString(),
            positionId: fill.position.id,
          },
        }),
      ]).then(() => undefined),
    };
  }

  /** The order of an account whose money is at a venue. See `ExternalExecutionService`. */
  private async placeAtVenue(
    userId: string,
    request: OpenPositionRequest,
    account: Account,
    symbolCode: string,
    volume: Decimal,
  ): Promise<OrderResult> {
    /**
     * A flag the platform sets per firm (§95). Off, the order is refused
     * here — never quietly executed internally, which would be a fill at a
     * price this platform made up for an account that was promised a venue.
     */
    await this.features.assertEnabled(Feature.EXTERNAL_EXECUTION);
    /**
     * Not on a venue-executed account. The trailing ratchet moves a stop in
     * this platform's database on this platform's ticks; a position that
     * lives at a venue would be told nothing, and a trail that exists only
     * here is a stop the trader believes in and the venue has never heard
     * of. Refused at entry rather than accepted and not honoured.
     */
    if (request.trailingStopDistance != null) {
      throw new DomainError(
        TradingErrorCode.VALIDATION_FAILED,
        'A trailing stop is not available at entry on a venue-executed account.',
        { accountId: account.id },
      );
    }
    const outcome = await this.external.place({
      account,
      symbolId: this.symbols.requireId(symbolCode),
      symbolCode,
      side: request.side,
      type: 'MARKET',
      volume: volume.toString(),
      price: null,
      stopPrice: null,
      stopLoss: request.stopLoss ?? null,
      takeProfit: request.takeProfit ?? null,
      userId,
    });
    this.metrics.ordersSubmitted.inc({
      symbol: symbolCode,
      type: 'MARKET',
      outcome: outcome.status === OrderStatus.FILLED ? 'filled' : 'external',
    });
    return {
      orderId: outcome.orderId,
      positionId: outcome.externalPositionId === null ? undefined : outcome.orderId,
      status: outcome.status,
      symbol: symbolCode,
      side: request.side,
      volume: outcome.filledVolume === '0' ? volume.toString() : outcome.filledVolume,
      price: outcome.averagePrice ?? '0',
      ...(outcome.reason === null ? {} : { reason: outcome.reason }),
    } as OrderResult;
  }

  /**
   * Evaluates a priced order and writes its fill, or refuses it.
   *
   * First against the account as it was read, writing only if it is still that
   * account; then, if something else traded on it in between, under its lock.
   * The class comment says why both are sound and why neither alone is enough.
   */
  private async fill(order: PricedOrder & { ticket: IdempotencyTicket | null }) {
    const { facts, ticket, input } = order;
    const { account } = facts;
    const extras = (fill: PreparedFill) => ({
      record: ticket === null ? null : { ticket, response: marketResult(fill) },
      claimId: currentIdempotencyClaim(),
    });

    return this.refusing(account.id, input.symbolCode, 'MARKET', async () => {
      this.evaluate(order, await this.valued(facts));
      const optimistic = prepareFill(input);
      if (await this.write(this.prisma, order, optimistic, account.version, extras(optimistic))) {
        return optimistic;
      }

      return this.prisma.$transaction(async (tx) => {
        // First statement, deliberately: the lock before anything that reads
        // what it protects, and before any insert that references the account.
        // See LedgerService.lockAccount.
        await this.ledger.lockAccount(tx, account.id);
        /**
         * What changed the account may have been this very request: a retry
         * sent while the first attempt was still being answered. Asked under
         * the lock, where the first attempt has either committed or has not
         * started; asking later — after the margin it spent has refused this
         * one — would answer a filled order with "not enough margin".
         */
        if (ticket !== null) {
          const existing = await tx.idempotencyKey.count({
            where: { scope: ticket.scope, key: ticket.key },
          });
          if (existing > 0) throw new KeyTaken();
        }
        this.evaluate(
          order,
          await this.accountState.valuateForTrade(account.id, input.tenantId, tx),
        );
        const locked = prepareFill(input);
        if (!(await this.write(tx, order, locked, undefined, extras(locked)))) {
          throw new Error('The fill wrote nothing under the account lock');
        }
        return locked;
      });
    });
  }

  /** The account valued as it was read with the order's other facts. */
  private valued({ account, positions }: AccountFacts): Promise<AccountValuation> {
    return this.accountState.valuationOf(account.id, {
      account: {
        balance: account.balance.toString(),
        currency: account.currency,
        leverage: account.leverage.toString(),
      },
      positions,
    });
  }

  /** Asks the risk engine about an order, against one valuation. Throws `RiskRejection`. */
  private evaluate(order: PricedOrder, valuation: AccountValuation): void {
    const decision = this.risk.evaluate(
      order.proposed,
      this.riskContext.contextOf(valuation, order.limits, order.now),
    );
    if (!decision.allowed) throw new RiskRejection(decision.violations, valuation);
  }

  /** One attempt at the statement. `false`: what it was conditional on no longer held. */
  private async write(
    client: Pick<Prisma.TransactionClient, '$queryRaw'>,
    order: PricedOrder,
    fill: PreparedFill,
    expectedVersion: number | undefined,
    extras: Pick<FillWrite, 'record' | 'claimId'> = { record: null, claimId: null },
  ): Promise<boolean> {
    const { input, commission, facts } = order;
    const written = await writeFill(client, fill, {
      ...extras,
      posting: this.ledger.statement({
        accountId: input.accountId,
        tenantId: input.tenantId,
        currency: facts.account.currency,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
        ...(input.resting === null ? {} : { after: RESTING }),
        // Commission is realized at open, so it belongs in the ledger now — not
        // folded into floating P&L, where it would be counted twice.
        entries: commission.isPositive()
          ? [
              {
                type: 'COMMISSION',
                amount: commission.negated(),
                referenceType: 'Position',
                referenceId: fill.position.id,
                idempotencyKey: `commission:open:${fill.position.id}`,
                description: `Commission on opening ${input.symbolCode}`,
              },
            ]
          : [],
      }),
    });
    return written !== null;
  }

  /**
   * What a priced order comes to: its margin, its notional, what it costs, and
   * the limits it is held to. One definition for a market order and for a
   * resting one the market has reached.
   */
  private async priced(input: {
    readonly facts: AccountFacts;
    readonly spec: SymbolSpec;
    readonly side: OrderSide;
    readonly volume: Decimal;
    readonly entryPrice: Decimal;
    readonly tick: Tick;
    readonly now: number;
    readonly symbolId: string;
    readonly symbolCode: string;
    readonly stopLoss: string | null;
    readonly takeProfit: string | null;
    readonly trailingStopDistance: string | null;
    readonly placedByMasterAccountId: string | null;
    readonly resting: FillInput['resting'];
  }): Promise<PricedOrder> {
    const { facts, spec, side, volume, entryPrice, tick } = input;
    const { account } = facts;
    const rate = await this.conversion.rate(spec.quoteCurrency, account.currency);
    const margin = requiredMargin({
      spec,
      volume,
      price: entryPrice,
      accountLeverage: account.leverage,
      accountCurrency: account.currency,
      quoteToAccountRate: rate,
    });
    const notional = Money.of(
      notionalValue(spec, volume, entryPrice),
      spec.quoteCurrency,
    ).convertTo(account.currency, rate);
    // What this account pays: its fee schedule's rate when it has one.
    const commission = commissionForLeg(
      withCommission(spec, facts.commissionPerLot),
      volume,
      account.currency,
      rate,
    );
    return {
      facts,
      now: input.now,
      commission,
      // The limits that bind it: configuration, read with everything else.
      limits: this.riskContext.limitsFrom(facts.settings, facts.above),
      proposed: {
        symbol: input.symbolCode,
        spec,
        side,
        volume: volume.toString(),
        price: entryPrice.toString(),
        requiredMargin: margin,
        notional,
      },
      input: {
        tenantId: requireTenantId(),
        accountId: account.id,
        symbolId: input.symbolId,
        symbolCode: input.symbolCode,
        side,
        volume: volume.toString(),
        entryPrice: entryPrice.toString(),
        stopLoss: input.stopLoss,
        takeProfit: input.takeProfit,
        trailingStopDistance: input.trailingStopDistance,
        // The ratchet's anchor: the price the position could exit at now, as
        // a trail set on an open position anchors on the price when it is set.
        exitPriceNow: normalizePrice(spec, exitPriceFor(side, tick)).toString(),
        margin: margin.toString(),
        commission: commission.toString(),
        placedByMasterAccountId: input.placedByMasterAccountId,
        quote: { bid: tick.bid, ask: tick.ask, timestamp: tick.timestamp },
        resting: input.resting,
      },
    };
  }

  /**
   * Tells everybody a fill happened. Only after it is committed: a subscriber
   * must not be told about a fill that did not happen. The gateway's frames
   * leave as this is called — see `publishAll`.
   */
  private announce(fill: PreparedFill): Promise<void> {
    const { accountId } = fill.input;
    return this.events.publishAll([
      {
        event: DomainEvent.ORDER_FILLED,
        accountId,
        data: fill.filled,
        eventId: fill.recordedFill.eventId,
      },
      {
        event: DomainEvent.POSITION_OPENED,
        accountId,
        data: fill.opened,
        eventId: fill.recordedOpen.eventId,
      },
    ]);
  }

  // -------------------------------------------------------------------------
  // Resting orders — LIMIT and STOP
  // -------------------------------------------------------------------------

  /**
   * Place a resting order.
   *
   * No margin is reserved. That is the conventional model and the honest one:
   * an order that may never fill should not tie up buying power for a week, and
   * reserving margin at placement would mean maintaining a second, parallel
   * definition of used margin that the account valuation knows nothing about.
   * The consequence is that risk has to be re-evaluated when the order fires —
   * which is exactly what `fillPending` does, and where the answer matters.
   *
   * A fresh quote is required even though nothing executes yet. Without a market
   * price there is no way to tell a real resting order from a mistyped one that
   * would fire on the next tick, and accepting both would turn a typo into a
   * market order at a price the trader never chose.
   */
  async placePending(userId: string, request: PlacePendingRequest): Promise<PendingOrderResult> {
    this.killSwitch.assertMayOpenRisk();
    const now = Date.now();
    const symbolCode = request.symbol.toUpperCase();
    const instrument = this.symbols.require(symbolCode);
    const spec = instrument.spec;

    const { account, masterAccountId } = await this.access.resolve(
      userId,
      request.accountId,
      Permission.ORDERS_CREATE,
    );
    if (!accountStatusPolicy(account.status).open) {
      throw new DomainError(
        TradingErrorCode.ACCOUNT_NOT_TRADEABLE,
        `This account is ${account.status.toLowerCase()} and cannot place orders`,
        { status: account.status },
      );
    }
    /**
     * Not on a venue-executed account. A resting order rests *here*: the
     * trigger engine watches this platform's ticks and fills against this
     * platform's ledger, so on an account whose money is at a venue it would
     * become a fill at a price this platform made up — the thing the market
     * path is built never to do. Resting orders at a venue are the venue's to
     * hold; until they are sent there, they are refused rather than accepted
     * and filled somewhere the trader was promised they would not be.
     */
    if (ExternalExecutionService.isExternal(account)) {
      throw new DomainError(
        TradingErrorCode.INVALID_ORDER_TYPE,
        'Limit and stop orders are not available on a venue-executed account yet. Place a market order, or set a stop-loss or take-profit on the position.',
        { accountId: account.id, type: request.type },
      );
    }
    await this.throttle.assertAllowed(account.id);

    const volume = normalizeVolume(spec, request.volume);
    const volumeCheck = checkVolume(spec, volume);
    if (!volumeCheck.ok) {
      throw new DomainError(
        TradingErrorCode.INVALID_VOLUME,
        `Volume ${request.volume} is not tradeable for ${symbolCode} (${volumeCheck.reason})`,
        {
          requested: request.volume,
          min: spec.minVolume,
          max: spec.maxVolume,
          step: spec.volumeStep,
        },
      );
    }

    /**
     * A stop-limit's stop is a second price, and only a stop-limit has one.
     * The request schema says the same; it is said again here because this
     * method is also called from places that never passed through it.
     */
    if ((request.type === 'STOP_LIMIT') !== (request.stopPrice !== undefined)) {
      throw new DomainError(
        TradingErrorCode.VALIDATION_FAILED,
        request.type === 'STOP_LIMIT'
          ? 'A STOP_LIMIT order needs a stop price as well as its limit price'
          : `A ${request.type} order has one price; a stop price is only for a STOP_LIMIT`,
        { type: request.type },
      );
    }
    if (request.type === 'STOP_LIMIT') {
      await this.features.assertEnabled(Feature.STOP_LIMIT);
    }

    const tick = await this.quotes.requireFresh(symbolCode, now);
    if (request.type === 'STOP_LIMIT') {
      validateStopLimit(spec, request.side, request.stopPrice ?? '', request.price, tick);
    } else {
      validatePendingPrice(spec, request.type, request.side, request.price, tick);
    }

    // Protective levels are measured against the resting price, not the market.
    // The order will open at roughly where it rests, so that is the reference a
    // stop-loss has to sit the right side of; validating against today's market
    // would accept a stop that is nonsense by the time the order fills. For a
    // stop-limit that is its limit: the price it fills at or better.
    validateProtectiveLevels(spec, request.side, request.price, {
      stopLoss: request.stopLoss ?? null,
      takeProfit: request.takeProfit ?? null,
    });
    // Behind the firm's flag at placement. Not re-checked at the fill: an
    // order accepted with a trail opens with it, as an existing trail keeps
    // ratcheting after the flag is switched off (see `modify`).
    if (request.trailingStopDistance != null) {
      await this.features.assertEnabled(Feature.TRAILING_STOP);
    }

    const timeInForce = request.timeInForce ?? 'GTC';
    const expiresAt = this.resolveExpiry(timeInForce, request.expiresAt ?? null, now);

    const symbolId = this.symbols.requireId(symbolCode);
    const order = await this.prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          tenantId: requireTenantId(),
          accountId: account.id,
          symbolId,
          side: request.side,
          type: request.type,
          status: OrderStatus.PENDING,
          timeInForce,
          volume: volume.toString(),
          price: request.price,
          stopPrice:
            request.type === 'STOP'
              ? request.price
              : request.type === 'STOP_LIMIT'
                ? (request.stopPrice ?? null)
                : null,
          stopLoss: request.stopLoss ?? null,
          takeProfit: request.takeProfit ?? null,
          trailingStopDistance: request.trailingStopDistance ?? null,
          expiresAt: expiresAt === null ? null : new Date(expiresAt),
          // Carried on the row so the fill, which happens with no caller, is
          // still bound by the desk ceiling that governed the placement.
          placedByMasterAccountId: masterAccountId,
        },
      });
      await tx.orderEvent.createMany({
        data: [
          {
            tenantId: requireTenantId(),
            orderId: created.id,
            type: 'CREATED',
            toStatus: OrderStatus.NEW,
            payload: {
              volume: volume.toString(),
              price: request.price,
              type: request.type,
              ...(request.stopPrice === undefined ? {} : { stopPrice: request.stopPrice }),
            },
          },
          {
            tenantId: requireTenantId(),
            orderId: created.id,
            type: 'ACCEPTED',
            fromStatus: OrderStatus.NEW,
            // NEW → PENDING: accepted and resting, not yet executable.
            toStatus: transitionOrder(OrderStatus.NEW, OrderStatus.PENDING),
            payload: { bid: tick.bid, ask: tick.ask },
          },
        ],
      });
      return created;
    });

    this.metrics.ordersSubmitted.inc({
      symbol: symbolCode,
      type: request.type,
      outcome: 'pending',
    });

    await this.events.publish(DomainEvent.ORDER_CREATED, account.id, {
      orderId: order.id,
      symbol: symbolCode,
      side: request.side,
      type: request.type,
      volume: volume.toString(),
      price: request.price,
      ...(request.stopPrice === undefined ? {} : { stopPrice: request.stopPrice }),
    });
    await this.audit.record({
      actorId: userId,
      actorType: 'USER',
      action: 'ORDER_CREATE',
      resourceType: 'Order',
      resourceId: order.id,
      after: {
        symbol: symbolCode,
        side: request.side,
        type: request.type,
        volume: volume.toString(),
        price: request.price,
        ...(request.stopPrice === undefined ? {} : { stopPrice: request.stopPrice }),
        timeInForce,
      },
    });

    return this.toPendingResult(order, symbolCode);
  }

  /**
   * GTC never expires; DAY expires at the next trading-server midnight; GTD
   * carries its own timestamp.
   *
   * DAY is resolved to a timestamp here, once, rather than being re-derived
   * whenever the order is examined — so a server that changes timezone cannot
   * silently reinterpret an order already resting.
   */
  private resolveExpiry(timeInForce: string, requested: number | null, now: number): number | null {
    if (timeInForce === 'GTC') return null;
    if (timeInForce === 'DAY') {
      return endOfTradingDay(
        this.config.getOrThrow('TRADING_SERVER_TIMEZONE', { infer: true }),
        now,
      );
    }
    if (requested === null || requested <= now) {
      throw new DomainError(
        TradingErrorCode.VALIDATION_FAILED,
        'A GTD order needs an expiry in the future',
        { expiresAt: requested },
      );
    }
    return requested;
  }

  /**
   * Fire a resting order.
   *
   * Called by the trigger engine, never by a trader, so failures are logged and
   * recorded rather than thrown at a caller who could not act on them.
   *
   * Two ticks arriving close together both see a resting order, and one order
   * must open one position. The fill is one statement that asks for the order
   * *as this pass read it* — resting, at this version — so whoever's statement
   * finds it has the fill, and a cancel, a modify or another pass that got
   * there first leaves this one with nothing written: `'lost'`. It used to be
   * claimed first (PENDING → TRIGGERED) and filled in a later write, which
   * needed a sweep for the process that died in between. The trail still says
   * TRIGGERED, because that is what happened to it.
   *
   * **A limit fills at its price or better, or not now.** The engine detects a
   * resting order over a window's extremes — "did the market reach it at any
   * point" — and fills at the price available *now*, which for a stop is the
   * right pair: a stop touched becomes a market order. For a limit it is not.
   * Touched for an instant inside a burst and filled after the price came back,
   * a buy limit at 4,550 filled at 4,570.14, which is the one thing a limit
   * order promises never to do (and what `order-lifecycle.md` says it never
   * does). Filling at the limit instead would be a price nobody can deal at
   * now. So a limit whose price is not available on this tick is left resting
   * — `'not-reached'` — and fills on the first tick that honours it.
   */
  async fillPending(
    orderId: string,
    tick: Tick,
  ): Promise<'filled' | 'rejected' | 'lost' | 'not-reached'> {
    const facts = await this.reads.forResting(orderId);
    if (facts === null || facts.order.status !== OrderStatus.PENDING) return 'lost';
    const { order, account } = facts;
    // A stop-limit fills only as a limit, after its stop has activated it.
    // Never before: that would be a stop, which is what it was placed not to be.
    if (order.type === 'STOP_LIMIT' && order.activatedAt === null) return 'not-reached';
    const leg = activeLeg({
      type: order.type,
      price: order.price,
      stopPrice: order.stopPrice,
      activated: order.activatedAt !== null,
    });
    if (leg?.type === 'LIMIT' && !shouldTriggerPending('LIMIT', order.side, leg.price, tick)) {
      return 'not-reached';
    }

    const { symbolCode, side } = order;
    const spec = this.symbols.require(symbolCode).spec;
    // Filled at the executable price now, not at the resting price. For a limit
    // that is at least as good as asked; for a stop it may be worse, and that
    // slippage is real. Both prices are recorded so the difference is auditable
    // rather than invisible.
    const fillPrice = normalizePrice(spec, entryPriceFor(side, tick));
    const restingPrice = order.price ?? fillPrice.toString();

    try {
      /**
       * Placement refuses a resting order on a venue-executed account; this is
       * the same rule at the other end, for one that rests from before the
       * refusal existed or whose account was moved to a venue since. Rejected
       * with a reason, never filled here: a fill on this platform's ledger for
       * an account whose money is at a venue is a fill that did not happen.
       */
      if (ExternalExecutionService.isExternal(account)) {
        throw new DomainError(
          TradingErrorCode.INVALID_ORDER_TYPE,
          'This account now executes at a venue, which this resting order was never sent to; it was not filled here.',
          { accountId: account.id },
        );
      }
      const fill = await this.fillResting(
        await this.priced({
          facts,
          spec,
          side,
          volume: toDecimal(order.volume),
          entryPrice: fillPrice,
          tick,
          now: Date.now(),
          symbolId: order.symbolId,
          symbolCode,
          stopLoss: order.stopLoss,
          takeProfit: order.takeProfit,
          trailingStopDistance: order.trailingStopDistance,
          // The desk that placed it, not the desk of whoever is filling it —
          // nobody is. `forResting` read that desk's ceiling with the rest.
          placedByMasterAccountId: order.placedByMasterAccountId,
          resting: { orderId: order.id, version: order.version, price: restingPrice },
        }),
      );
      if (fill === null) return 'lost';

      this.metrics.ordersSubmitted.inc({ symbol: symbolCode, type: order.type, outcome: 'filled' });
      await Promise.all([
        this.announce(fill),
        this.audit.record({
          actorId: null,
          actorType: 'SYSTEM',
          action: 'ORDER_FILL',
          resourceType: 'Order',
          resourceId: order.id,
          after: {
            symbol: symbolCode,
            restingPrice,
            fillPrice: fillPrice.toString(),
            positionId: fill.position.id,
          },
        }),
      ]);
      return 'filled';
    } catch (error) {
      // An order the market reached and that could not be filled is over: left
      // resting it would be tried and refused on every tick from here on.
      const refused = error instanceof RiskRejection;
      if (!refused) {
        this.logger.error({ err: error, orderId: order.id }, 'Triggered order failed to fill');
      }
      const rejected = await this.rejectTriggered(
        order.id,
        { restingAt: order.version },
        account.id,
        symbolCode,
        refused
          ? error.violations
          : [
              {
                rule: 'fill',
                code: error instanceof DomainError ? error.code : TradingErrorCode.INTERNAL_ERROR,
                message: error instanceof Error ? error.message : 'Fill failed',
              },
            ],
        { restingPrice, bid: tick.bid, ask: tick.ask },
      );
      if (!rejected) return 'lost';
      if (refused) {
        await this.recordRiskEvent(account.id, error.violations, error.valuation);
        this.metrics.ordersSubmitted.inc({
          symbol: symbolCode,
          type: order.type,
          outcome: 'rejected',
        });
      }
      return 'rejected';
    }
  }

  /**
   * Evaluates a resting order at the moment the market reaches it, and fills it.
   *
   * Nothing was reserved when it was placed, and the account may have spent its
   * margin since — in the last millisecond, if its owner is trading by hand.
   *
   * The two ways of being sure are a market order's, with one difference. A
   * refusal ends this order, and nobody is there to send it again, so a "no"
   * is never taken from the account as it was read a moment ago: it is asked
   * again under the lock, against what is really there. `null` when the order
   * itself was no longer resting.
   */
  private async fillResting(order: PricedOrder): Promise<PreparedFill | null> {
    const { facts, input } = order;
    const optimistic = prepareFill(input);
    try {
      this.evaluate(order, await this.valued(facts));
      if (await this.write(this.prisma, order, optimistic, facts.account.version)) {
        return optimistic;
      }
    } catch (error) {
      if (!(error instanceof RiskRejection)) throw error;
    }
    return this.prisma.$transaction(async (tx) => {
      await this.ledger.lockAccount(tx, input.accountId);
      this.evaluate(
        order,
        await this.accountState.valuateForTrade(input.accountId, input.tenantId, tx),
      );
      const locked = prepareFill(input);
      return (await this.write(tx, order, locked, undefined)) ? locked : null;
    });
  }

  /**
   * A stop-limit's stop has been reached: from now on it rests as a limit.
   *
   * Called by the trigger engine with the version it read the order at, so
   * an activation decided on a stop the trader has since moved is lost rather
   * than applied — the next tick decides again on the stop the order has.
   *
   * The order stays resting, so its status goes PENDING → MODIFY_REQUESTED →
   * PENDING inside one transaction — the existing edges, with the change
   * written down as a modification the platform made: the stop is spent and
   * the order is now its limit. Not TRIGGERED: that state means a fill is in
   * progress, and the interrupted-fill sweep would reject a stop-limit left
   * resting there for its two minutes.
   */
  async activateStopLimit(
    orderId: string,
    version: number,
    tick: Tick,
  ): Promise<'activated' | 'lost'> {
    const activatedAt = new Date();
    const order = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: {
          id: orderId,
          type: 'STOP_LIMIT',
          status: OrderStatus.PENDING,
          activatedAt: null,
          version,
        },
        data: {
          status: transitionOrder(OrderStatus.PENDING, OrderStatus.MODIFY_REQUESTED),
          version: { increment: 1 },
        },
      });
      if (claimed.count === 0) return null;
      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          status: transitionOrder(OrderStatus.MODIFY_REQUESTED, OrderStatus.PENDING),
          activatedAt,
          version: { increment: 1 },
        },
        include: { symbol: true },
      });
      const stopPrice = updated.stopPrice?.toString() ?? null;
      const limitPrice = updated.price?.toString() ?? null;
      await tx.orderEvent.createMany({
        data: [
          {
            tenantId: requireTenantId(),
            orderId,
            type: 'MODIFY_REQUESTED',
            fromStatus: OrderStatus.PENDING,
            toStatus: OrderStatus.MODIFY_REQUESTED,
            payload: { by: 'SYSTEM', reason: 'STOP_REACHED' },
          },
          {
            tenantId: requireTenantId(),
            orderId,
            type: 'MODIFIED',
            fromStatus: OrderStatus.MODIFY_REQUESTED,
            toStatus: OrderStatus.PENDING,
            payload: {
              activated: true,
              stopPrice,
              limitPrice,
              bid: tick.bid,
              ask: tick.ask,
            },
          },
        ],
      });
      return updated;
    });
    if (order === null) return 'lost';

    const stopPrice = order.stopPrice?.toString() ?? null;
    const limitPrice = order.price?.toString() ?? null;
    await this.events.publish(DomainEvent.ORDER_ACTIVATED, order.accountId, {
      orderId,
      symbol: order.symbol.code,
      side: order.side,
      stopPrice,
      limitPrice,
      activatedAt: activatedAt.toISOString(),
    });
    await this.audit.record({
      actorId: null,
      actorType: 'SYSTEM',
      action: 'ORDER_ACTIVATE',
      resourceType: 'Order',
      resourceId: orderId,
      after: { symbol: order.symbol.code, stopPrice, limitPrice, bid: tick.bid, ask: tick.ask },
    });
    return 'activated';
  }

  /**
   * Reject an order a fill claimed and never finished.
   *
   * Called by the trigger engine's sweep for orders `TRIGGERED` for longer
   * than `INTERRUPTED_FILL_AFTER_MS`. Nothing was opened: the fill moves the
   * order to `FILLED` in the same transaction that opens the position, so an
   * order still `TRIGGERED` has no position. Rejected rather than re-armed —
   * the price that reached it has gone, and a trader told their order ended
   * can place it again; one silently re-armed fills at a price they never
   * chose.
   */
  async rejectInterruptedFill(orderId: string): Promise<boolean> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, status: OrderStatus.TRIGGERED },
      select: { accountId: true, price: true, symbol: { select: { code: true } } },
    });
    if (order === null) return false;
    const rejected = await this.rejectTriggered(
      orderId,
      'already',
      order.accountId,
      order.symbol.code,
      [
        {
          rule: 'fill',
          code: TradingErrorCode.INTERNAL_ERROR,
          message: 'The fill was interrupted before it completed; the order was not filled',
        },
      ],
      { restingPrice: order.price?.toString() ?? null, bid: null, ask: null },
    );
    if (rejected) this.logger.warn({ orderId }, 'An interrupted fill was rejected');
    return rejected;
  }

  /**
   * Move an order the market reached to REJECTED, recording why — and recording
   * that it was reached, so the trail reads PENDING → TRIGGERED → REJECTED
   * rather than jumping from a status it never showed arriving at.
   *
   * `triggered` says how it stands: still resting, at the version the caller
   * read it at, or `'already'` moved there by a fill that then died.
   *
   * Conditional on that; `false` means the order was resolved by something else
   * and nothing was written or announced.
   */
  private async rejectTriggered(
    orderId: string,
    triggered: { readonly restingAt: number } | 'already',
    accountId: string,
    symbolCode: string,
    violations: readonly { rule: string; code: string; message: string }[],
    trigger: { restingPrice: string | null; bid: string | null; ask: string | null },
  ): Promise<boolean> {
    const first = violations[0];
    const reason = violations.map((v) => v.message).join('; ');
    const done = await this.prisma.$transaction(async (tx) => {
      if (triggered !== 'already') {
        const reached = await tx.order.updateMany({
          where: { id: orderId, status: OrderStatus.PENDING, version: triggered.restingAt },
          data: {
            status: transitionOrder(OrderStatus.PENDING, OrderStatus.TRIGGERED),
            version: { increment: 1 },
          },
        });
        if (reached.count === 0) return false;
      }
      const rejected = await tx.order.updateMany({
        where: { id: orderId, status: OrderStatus.TRIGGERED },
        data: {
          status: transitionOrder(OrderStatus.TRIGGERED, OrderStatus.REJECTED),
          rejectionCode: first?.code ?? TradingErrorCode.VALIDATION_FAILED,
          version: { increment: 1 },
        },
      });
      if (rejected.count === 0) return false;
      await tx.orderEvent.createMany({
        data: [
          {
            tenantId: requireTenantId(),
            orderId,
            type: 'TRIGGERED',
            fromStatus: OrderStatus.PENDING,
            toStatus: OrderStatus.TRIGGERED,
            payload: trigger,
          },
          {
            tenantId: requireTenantId(),
            orderId,
            type: 'REJECTED',
            fromStatus: OrderStatus.TRIGGERED,
            toStatus: OrderStatus.REJECTED,
            payload: { reason, symbol: symbolCode },
          },
        ],
      });
      return true;
    });
    if (!done) return false;

    // The trader has to be told: a resting order that quietly vanished is worse
    // than one that failed loudly.
    await this.events.publish(DomainEvent.ORDER_REJECTED, accountId, {
      orderId,
      symbol: symbolCode,
      reason,
      code: first?.code ?? TradingErrorCode.VALIDATION_FAILED,
    } satisfies OrderEndedPayload);
    return true;
  }

  /**
   * Let a resting order lapse. Called by the trigger engine and by maintenance.
   *
   * The status and its event commit together. They were two writes, and a
   * process that died between them left an order `EXPIRED` with nothing in
   * its trail saying when or why.
   */
  async expirePending(orderId: string): Promise<boolean> {
    const order = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: OrderStatus.PENDING },
        data: {
          status: transitionOrder(OrderStatus.PENDING, OrderStatus.EXPIRED),
          version: { increment: 1 },
        },
      });
      if (claimed.count === 0) return null;

      const expired = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { symbol: true },
      });
      await tx.orderEvent.create({
        data: {
          tenantId: requireTenantId(),
          orderId,
          type: 'EXPIRED',
          fromStatus: OrderStatus.PENDING,
          toStatus: OrderStatus.EXPIRED,
          payload: {
            timeInForce: expired.timeInForce,
            expiresAt: expired.expiresAt?.toISOString() ?? null,
          },
        },
      });
      return expired;
    });
    if (order === null) return false;

    await this.events.publish(DomainEvent.ORDER_CANCELLED, order.accountId, {
      orderId,
      symbol: order.symbol.code,
      reason: 'EXPIRED',
    } satisfies OrderEndedPayload);
    return true;
  }

  async cancelPending(userId: string, orderId: string): Promise<PendingOrderResult> {
    const order = await this.loadOwnedOrder(userId, orderId, Permission.ORDERS_CANCEL);
    if (order.status !== OrderStatus.PENDING) {
      throw new DomainError(
        TradingErrorCode.ORDER_NOT_MODIFIABLE,
        `This order is ${order.status} and can no longer be cancelled`,
        { status: order.status },
      );
    }

    /**
     * Conditional on the status, so a cancel racing a fill loses rather than
     * undoing a position that already exists — and inside the transaction
     * that finishes it. The claim used to commit on its own, and a failure
     * before the second write left the order `CANCEL_REQUESTED` for good:
     * gone from the pending list, not cancellable again, never announced.
     */
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: OrderStatus.PENDING },
        data: {
          status: transitionOrder(OrderStatus.PENDING, OrderStatus.CANCEL_REQUESTED),
          version: { increment: 1 },
        },
      });
      if (claimed.count === 0) {
        throw new DomainError(
          TradingErrorCode.ORDER_NOT_MODIFIABLE,
          'This order changed state before the cancel was applied; it may have filled',
          { orderId },
        );
      }
      await tx.order.update({
        where: { id: orderId },
        data: {
          status: transitionOrder(OrderStatus.CANCEL_REQUESTED, OrderStatus.CANCELLED),
          version: { increment: 1 },
        },
      });
      await tx.orderEvent.createMany({
        data: [
          {
            tenantId: requireTenantId(),
            orderId,
            type: 'CANCEL_REQUESTED',
            fromStatus: OrderStatus.PENDING,
            toStatus: OrderStatus.CANCEL_REQUESTED,
          },
          {
            tenantId: requireTenantId(),
            orderId,
            type: 'CANCELLED',
            fromStatus: OrderStatus.CANCEL_REQUESTED,
            toStatus: OrderStatus.CANCELLED,
          },
        ],
      });
    });

    await this.events.publish(DomainEvent.ORDER_CANCELLED, order.accountId, {
      orderId,
      symbol: order.symbol.code,
      reason: 'MANUAL',
    } satisfies OrderEndedPayload);
    await this.audit.record({
      actorId: userId,
      actorType: 'USER',
      action: 'ORDER_CANCEL',
      resourceType: 'Order',
      resourceId: orderId,
      before: { status: OrderStatus.PENDING },
      after: { status: OrderStatus.CANCELLED },
    });

    const updated = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { symbol: true },
    });
    return this.toPendingResult(updated, updated.symbol.code);
  }

  /**
   * Change a resting order's price, volume or protective levels.
   *
   * Every supplied field is validated against the *new* resting price, not the
   * old one — moving a limit down without re-checking its stop-loss would leave
   * a stop on the wrong side of the order it protects.
   */
  async modifyPending(userId: string, request: ModifyPendingRequest): Promise<PendingOrderResult> {
    /**
     * Modifying a resting order is refused during a halt; cancelling one is not.
     * A trader who wants their order gone must always be able to take it away,
     * and moving it is a new decision about where risk sits.
     */
    this.killSwitch.assertMayOpenRisk();
    const order = await this.loadOwnedOrder(userId, request.orderId, Permission.ORDERS_MODIFY);
    if (order.status !== OrderStatus.PENDING) {
      throw new DomainError(
        TradingErrorCode.ORDER_NOT_MODIFIABLE,
        `This order is ${order.status} and can no longer be modified`,
        { status: order.status },
      );
    }

    const symbolCode = order.symbol.code;
    const spec = this.symbols.require(symbolCode).spec;
    const stopLimit = order.type === 'STOP_LIMIT';
    const activated = order.activatedAt !== null;
    const now = Date.now();

    /**
     * Only a stop-limit has a stop of its own, and only until it is reached.
     * After that the stop is spent: the order is a limit, and moving a price
     * it has already passed would describe an order that no longer exists.
     */
    if (request.stopPrice !== undefined && !stopLimit) {
      throw new DomainError(
        TradingErrorCode.VALIDATION_FAILED,
        `A ${order.type} order has one price; move it with price, not stopPrice`,
        { orderId: request.orderId, type: order.type },
      );
    }
    if (request.stopPrice !== undefined && activated) {
      throw new DomainError(
        TradingErrorCode.ORDER_NOT_MODIFIABLE,
        'This stop-limit’s stop has already been reached; it rests as a limit now, and only its limit price can move',
        { orderId: request.orderId, activatedAt: order.activatedAt?.toISOString() ?? null },
      );
    }

    const tick = await this.quotes.requireFresh(symbolCode, now);

    const price = request.price ?? order.price?.toString() ?? '';
    if (price === '') {
      throw new DomainError(TradingErrorCode.INVALID_PRICE, 'This order has no resting price', {
        orderId: request.orderId,
      });
    }
    const stopPrice = stopLimit ? (request.stopPrice ?? order.stopPrice?.toString() ?? '') : null;
    if (stopLimit && !activated) {
      // Still waiting for its stop: both prices, as at placement.
      validateStopLimit(spec, order.side, stopPrice ?? '', price, tick);
    } else {
      // A limit, a stop, or a stop-limit already resting as its limit.
      validatePendingPrice(spec, order.type === 'STOP' ? 'STOP' : 'LIMIT', order.side, price, tick);
    }

    let volume = toDecimal(order.volume.toString());
    if (request.volume !== undefined) {
      volume = normalizeVolume(spec, request.volume);
      const check = checkVolume(spec, volume);
      if (!check.ok) {
        throw new DomainError(
          TradingErrorCode.INVALID_VOLUME,
          `Volume ${request.volume} is not tradeable for ${symbolCode} (${check.reason})`,
          { requested: request.volume, min: spec.minVolume, max: spec.maxVolume },
        );
      }
    }

    const stopLoss =
      request.stopLoss === undefined ? (order.stopLoss?.toString() ?? null) : request.stopLoss;
    const takeProfit =
      request.takeProfit === undefined
        ? (order.takeProfit?.toString() ?? null)
        : request.takeProfit;
    validateProtectiveLevels(spec, order.side, price, { stopLoss, takeProfit });

    /**
     * The claim and the change commit together. The claim used to commit on
     * its own, and a failure before the change left the order
     * `MODIFY_REQUESTED` for good: out of the pending list, skipped by every
     * trigger pass, not cancellable — a resting order that had stopped
     * resting without a word to the trader.
     */
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: { id: request.orderId, status: OrderStatus.PENDING, version: order.version },
        data: {
          status: transitionOrder(OrderStatus.PENDING, OrderStatus.MODIFY_REQUESTED),
          version: { increment: 1 },
        },
      });
      if (claimed.count === 0) {
        throw new DomainError(
          TradingErrorCode.CONCURRENT_MODIFICATION,
          'This order changed while the modification was being prepared',
          { orderId: request.orderId },
        );
      }
      await tx.order.update({
        where: { id: request.orderId },
        data: {
          status: transitionOrder(OrderStatus.MODIFY_REQUESTED, OrderStatus.PENDING),
          price,
          stopPrice: order.type === 'STOP' ? price : stopPrice,
          volume: volume.toString(),
          stopLoss,
          takeProfit,
          version: { increment: 1 },
        },
      });
      await tx.orderEvent.create({
        data: {
          tenantId: requireTenantId(),
          orderId: request.orderId,
          type: 'MODIFY_REQUESTED',
          fromStatus: OrderStatus.PENDING,
          toStatus: OrderStatus.MODIFY_REQUESTED,
        },
      });
      await tx.orderEvent.create({
        data: {
          tenantId: requireTenantId(),
          orderId: request.orderId,
          type: 'MODIFIED',
          fromStatus: OrderStatus.MODIFY_REQUESTED,
          toStatus: OrderStatus.PENDING,
          payload: {
            // The previous values, so the change is reconstructable from the trail.
            previousPrice: order.price?.toString() ?? null,
            previousVolume: order.volume.toString(),
            previousStopLoss: order.stopLoss?.toString() ?? null,
            previousTakeProfit: order.takeProfit?.toString() ?? null,
            ...(stopLimit
              ? { previousStopPrice: order.stopPrice?.toString() ?? null, stopPrice }
              : {}),
            price,
            volume: volume.toString(),
            stopLoss,
            takeProfit,
          },
        },
      });
    });

    await this.audit.record({
      actorId: userId,
      actorType: 'USER',
      action: 'ORDER_MODIFY',
      resourceType: 'Order',
      resourceId: request.orderId,
      before: {
        price: order.price?.toString() ?? null,
        volume: order.volume.toString(),
        ...(stopLimit ? { stopPrice: order.stopPrice?.toString() ?? null } : {}),
      },
      after: { price, volume: volume.toString(), ...(stopLimit ? { stopPrice } : {}) },
    });

    const updated = await this.prisma.order.findUniqueOrThrow({
      where: { id: request.orderId },
      include: { symbol: true },
    });
    return this.toPendingResult(updated, symbolCode);
  }

  /** Resting orders for an account, newest first. */
  async listPending(userId: string, accountId: string) {
    await this.assertOwnership(userId, accountId);
    const orders = await this.prisma.order.findMany({
      where: { accountId, status: OrderStatus.PENDING },
      include: { symbol: true },
      orderBy: { createdAt: 'desc' },
    });
    return orders.map((order) => this.toPendingResult(order, order.symbol.code));
  }

  /**
   * Loads an order the caller may act on.
   *
   * The account is resolved through `AccountAccessService` rather than by
   * comparing `order.account.userId` here, so that whatever reaches an account
   * — ownership today, a master link tomorrow — reaches its orders by the same
   * decision. A second copy of the rule is a second thing to keep in step.
   *
   * A refusal reads as "order not found", not "account not found": the caller
   * asked about an order and must not learn that the id is real but foreign.
   */
  private async loadOwnedOrder(userId: string, orderId: string, needs: Permission) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { account: true, symbol: true },
    });
    if (order === null) {
      throw new DomainError(TradingErrorCode.ORDER_NOT_FOUND, 'Order not found', { orderId });
    }
    try {
      await this.access.resolve(userId, order.accountId, needs);
    } catch {
      throw new DomainError(TradingErrorCode.ORDER_NOT_FOUND, 'Order not found', { orderId });
    }
    return order;
  }

  private toPendingResult(
    order: {
      id: string;
      status: string;
      side: OrderSide;
      type: string;
      volume: { toString(): string };
      price: { toString(): string } | null;
      stopPrice: { toString(): string } | null;
      activatedAt: Date | null;
      stopLoss: { toString(): string } | null;
      takeProfit: { toString(): string } | null;
      trailingStopDistance: { toString(): string } | null;
      timeInForce: string;
      expiresAt: Date | null;
      createdAt: Date;
    },
    symbolCode: string,
  ): PendingOrderResult {
    return {
      orderId: order.id,
      status: order.status,
      symbol: symbolCode,
      side: order.side,
      type: order.type,
      volume: order.volume.toString(),
      price: order.price?.toString() ?? '',
      // Only a stop-limit's stop is a second price; a plain stop stores its one
      // price in both columns, and reporting it twice would suggest two.
      stopPrice: order.type === 'STOP_LIMIT' ? (order.stopPrice?.toString() ?? null) : null,
      activatedAt: order.activatedAt?.toISOString() ?? null,
      stopLoss: order.stopLoss?.toString() ?? null,
      takeProfit: order.takeProfit?.toString() ?? null,
      trailingStopDistance: order.trailingStopDistance?.toString() ?? null,
      timeInForce: order.timeInForce,
      expiresAt: order.expiresAt?.toISOString() ?? null,
      createdAt: order.createdAt.toISOString(),
    };
  }

  async listOrders(userId: string, accountId: string, limit: number) {
    await this.assertOwnership(userId, accountId);
    const orders = await this.prisma.order.findMany({
      where: { accountId },
      include: { symbol: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return orders.map((order) => ({
      id: order.id,
      symbol: order.symbol.code,
      side: order.side,
      type: order.type,
      status: order.status,
      volume: order.volume.toString(),
      filledVolume: order.filledVolume.toString(),
      positionId: order.positionId,
      createdAt: order.createdAt.toISOString(),
    }));
  }

  async orderEvents(userId: string, orderId: string) {
    // Resolved for its authorisation throw; the events are read by id below.
    await this.loadOwnedOrder(userId, orderId, Permission.ORDERS_READ);
    // Not by `createdAt` alone: every row one transaction writes shares it,
    // and a market order's whole trail is one transaction. `orderTrail` says
    // why `seq` alone is not enough either, for rows older than it.
    const events = orderTrail(
      await this.prisma.orderEvent.findMany({
        where: { orderId },
        orderBy: { seq: 'asc' },
      }),
    );
    return events.map((event) => ({
      type: event.type,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      // The owner's view: no venue connection, venue ids or venue names.
      payload: traderEventPayload(event.payload),
      at: event.createdAt.toISOString(),
    }));
  }

  /**
   * The account's order log: every recorded state change of every order on
   * it, newest first — the terminal's Logs tab.
   *
   * The same rows as an order's own trail and the same owner's view of their
   * payload (`traderEventPayload`), with the order each belongs to named, so
   * a line reads "EURUSD buy market — Filled" without a second request.
   *
   * Newest first by `createdAt`, then `seq`: every row one transaction writes
   * shares its `createdAt`, and `seq` is the order they were written in, so a
   * market order's Filled sits above its Placed. `id` last, because a cursor
   * needs a total order and rows written before `seq` existed can share it.
   * A refusal by the risk engine is not here: it rolls the order back, so
   * there is no order for it to belong to.
   */
  async accountOrderLog(userId: string, accountId: string, limit: number, cursor?: string) {
    await this.assertOwnership(userId, accountId);
    const rows = await this.prisma.orderEvent.findMany({
      where: { order: { accountId } },
      include: {
        order: { select: { id: true, side: true, type: true, symbol: { select: { code: true } } } },
      },
      orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
    });
    const page = rows.slice(0, limit);
    return {
      events: page.map((event) => ({
        id: event.id,
        orderId: event.order.id,
        symbol: event.order.symbol.code,
        side: event.order.side,
        orderType: event.order.type,
        type: event.type,
        fromStatus: event.fromStatus,
        toStatus: event.toStatus,
        payload: traderEventPayload(event.payload),
        at: event.createdAt.toISOString(),
      })),
      nextCursor: rows.length > limit ? page[page.length - 1]?.id : undefined,
    };
  }

  private async assertOwnership(userId: string, accountId: string): Promise<void> {
    await this.access.resolve(userId, accountId, Permission.ORDERS_READ);
  }

  /**
   * Runs work that evaluates risk, and answers a refusal properly.
   *
   * The work throws `RiskRejection` when the decision goes against it — out of
   * a transaction, if it had one open, which has rolled back by the time this
   * sees it. Then the three things a rejection owes: record the risk event,
   * count it, and tell the caller why in an error a client can act on.
   *
   * Every violation is reported, not just the first, so a trader fixes all of
   * them in one attempt rather than discovering them one order at a time.
   */
  private async refusing<T>(
    accountId: string,
    symbolCode: string,
    orderType: string,
    work: () => Promise<T>,
  ): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof RiskRejection)) throw error;

      await this.recordRiskEvent(accountId, error.violations, error.valuation);
      this.metrics.ordersSubmitted.inc({
        symbol: symbolCode,
        type: orderType,
        outcome: 'rejected',
      });

      const first = error.violations[0];
      /**
       * `violations` is a **list**, matching `POST /orders/preview`, which has
       * always returned one.
       *
       * It used to be the same messages joined with `'; '` into a single
       * string. Nothing could render that as anything but a sentence, and the
       * one client that read it did not exist: the web terminal showed
       * `message` — the *first* violation — and the trader discovered the rest
       * one order at a time, which is exactly what the comment above says this
       * design avoids.
       */
      throw new DomainError(
        (first?.code as TradingErrorCode) ?? TradingErrorCode.VALIDATION_FAILED,
        first?.message ?? 'Order rejected by risk',
        {
          violations: error.violations.map((v) => v.message),
          rules: error.violations.map((v) => v.rule),
        },
      );
    }
  }

  private async recordRiskEvent(
    accountId: string,
    violations: readonly { rule: string; code: string; message: string }[],
    valuation: { state: { equity: Money; freeMargin: Money; usedMargin: Money } },
  ): Promise<void> {
    const first = violations[0];
    if (first === undefined) return;
    await this.prisma.riskEvent
      .create({
        data: {
          tenantId: requireTenantId(),
          accountId,
          rule: first.rule,
          code: first.code,
          severity: 'REJECTED',
          message: violations.map((v) => v.message).join('; '),
          // The account state at the instant of the decision, so the rejection
          // can be re-examined later without guessing what the numbers were.
          snapshot: {
            equity: valuation.state.equity.toString(),
            freeMargin: valuation.state.freeMargin.toString(),
            usedMargin: valuation.state.usedMargin.toString(),
          },
        },
      })
      .catch((error: unknown) => {
        this.logger.error({ err: error }, 'Failed to record risk event');
      });
  }
}

/** Exposed for tests: the engine the service evaluates orders with. */
export const TRADING_RISK_RULES = DEFAULT_RISK_RULES;

/** Helper used by the close path to size margin release proportionally. */
export function proportionOf(part: string, whole: string): string {
  const w = toDecimal(whole);
  if (w.isZero()) return '0';
  return toDecimal(part).div(w).toString();
}

/** What a market order answers with: the fill, and the position it opened. */
function marketResult(fill: PreparedFill): OrderResult {
  const { input, position } = fill;
  return {
    orderId: fill.orderId,
    positionId: position.id,
    status: OrderStatus.FILLED,
    symbol: input.symbolCode,
    side: input.side,
    volume: input.volume,
    price: input.entryPrice,
    executedAt: fill.at.toISOString(),
    /**
     * The position this fill opened, as `GET /positions` would give it — so
     * a screen can show it the moment the order is answered rather than
     * after a second request. Unvalued: its floating figures are null until
     * the next account frame, never a guessed zero.
     */
    position: positionView(position, input.symbolCode),
  };
}
