import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { positionView } from './position-view';
import {
  commissionForLeg,
  exitPriceFor,
  grossPnl,
  minorUnits,
  Money,
  normalizePrice,
  normalizeVolume,
  toDecimal,
} from '@tp/financial-core';
import { transitionPosition, validateProtectiveLevels } from '@tp/trading-core';
import {
  CloseReason,
  DomainError,
  DomainEvent,
  Permission,
  TradingErrorCode,
  accountStatusPolicy,
  Feature,
} from '@tp/shared-types';
import { PrismaService } from '../prisma/prisma.service';
import { andTenant } from '../common/tenant-sql';
import {
  changedAgain,
  IdempotencyService,
  isKeyTaken,
  KeyTaken,
  markedCommitted,
  recorded,
  type IdempotencyTicket,
} from '../common/idempotency/idempotency.service';
import { currentIdempotencyClaim } from '../common/request-scope';
import { FeaturesService } from '../features/features.service';
import { SymbolsService } from '../symbols/symbols.service';
import { QuoteService } from '../market/quote.service';
import { ConversionService } from '../market/conversion.service';
import { AccountAccessService } from '../accounts/account-access.service';
import { KillSwitchService } from '../operations/kill-switch.service';
import { LedgerService } from '../accounts/ledger.service';
import { withCommission } from '../fees/fees.service';
import { AuditService } from '../common/audit/audit.service';
import { EventsService } from '../realtime/events.service';
import { TradingThrottle } from './trading-throttle.service';
import { AccountStateService } from './account-state.service';
import { OrdersService } from './orders.service';
import {
  NOTHING_LEFT,
  replayed,
  type Answered,
  type CloseAllResult,
  type CloseResult,
  type ModifyPositionRequest,
  type OrderResult,
} from './trading.types';
import { requireTenantId } from '@tp/tenancy';
import { SETTLED, writeClose } from './close-fill';
import { TradingReads, type PositionFacts } from './trading-reads';

/**
 * How long a position may stay `CLOSING` before it is taken to be the leftover
 * of a close that died.
 *
 * A close is one statement now and leaves nothing behind (`close-fill.ts`), so
 * nothing in this version writes `CLOSING` on its own. A version before it
 * did: it claimed the position in one write and settled it in a later one, and
 * a process killed in between left a position no stop-loss, take-profit or
 * stop-out reads and every close is refused for. The sweep that reopens those
 * stays, for a deploy that catches the old version mid-close.
 */
export const ABANDONED_CLOSE_AFTER_MS = 2 * 60_000;

/**
 * How often a command works itself out again when the position changed between
 * being read and being written. Each time against what is really there; and
 * each time it loses, something else on the position has succeeded.
 */
const ATTEMPTS = 4;

/** What a stop or target change answers with. */
export interface ModifyResult {
  readonly positionId: string;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
  readonly trailingStopDistance: string | null;
}

@Injectable()
export class PositionsService {
  private readonly logger = new Logger(PositionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccountAccessService,
    private readonly killSwitch: KillSwitchService,
    private readonly symbols: SymbolsService,
    private readonly quotes: QuoteService,
    private readonly conversion: ConversionService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
    private readonly orders: OrdersService,
    private readonly events: EventsService,
    private readonly accountState: AccountStateService,
    private readonly throttle: TradingThrottle,
    private readonly features: FeaturesService,
    private readonly reads: TradingReads,
    private readonly idempotency: IdempotencyService,
  ) {}

  /**
   * Closes every open position on an account.
   *
   * ## Why this is a server command and not a loop in the browser
   *
   * "Close all" was a loop in the client, one request per position, tolerating
   * partial failure silently. Three things are wrong with that. A trader who
   * pressed it during a fast market got some positions closed and some not,
   * with no record of what they had asked for. A dropped connection halfway
   * through left the rest open while the screen said the button had been
   * pressed. And the platform had no idea the request had ever been made — the
   * audit trail showed a burst of unrelated closes.
   *
   * So the intent is stated once, here, and the outcome is reported per
   * position: what closed, what did not, and why.
   *
   * ## It is not one transaction, and must not be
   *
   * Each close takes its own lock, its own quote and its own ledger entry.
   * Wrapping them in one transaction would hold a lock on every account row
   * for the duration and deadlock against the tick loop closing a stop on the
   * same position — and, worse, would mean one unpriceable instrument rolled
   * back closes that had already happened at real prices.
   *
   * So this is deliberately **not atomic**, and says so in its result rather
   * than pretending. A close that fails is reported with its reason, the
   * others stand, and the trader sees exactly where they are.
   *
   * ## Ordering
   *
   * Largest margin first. If the account is close to a stop-out, closing the
   * heaviest position first releases the most margin soonest, which makes it
   * more likely the rest can be closed at all rather than being liquidated
   * mid-way through by the engine.
   *
   * ## A selection is the same command
   *
   * `positionIds` narrows it to the positions the trader ticked. It is the
   * same command and not a loop of single closes for the same three reasons
   * — one stated intent, one report, one audit row — and it answers for every
   * name it was given: a name that is not an open position on this account
   * is refused with `POSITION_NOT_FOUND`, not dropped, because a selection
   * that silently shrank is the partial failure this exists to end.
   */
  async closeAll(
    userId: string,
    accountId: string,
    reason: CloseReason = CloseReason.MANUAL,
    positionIds?: readonly string[],
  ): Promise<CloseAllResult> {
    // The same access check every single close makes, made once up front so a
    // caller with no right to the account is refused before anything moves.
    await this.access.resolve(userId, accountId, Permission.POSITIONS_CLOSE);

    const open = await this.prisma.position.findMany({
      where: {
        accountId,
        status: 'OPEN',
        ...(positionIds === undefined ? {} : { id: { in: [...positionIds] } }),
      },
      orderBy: [{ margin: 'desc' }, { openedAt: 'asc' }],
      select: { id: true },
    });

    const closed: CloseResult[] = [];
    const refused: { positionId: string; code: string; message: string }[] = [];

    // Names that are not open positions on *this* account. The query above is
    // scoped to the account, so another account's position — the caller's own
    // or anyone else's — lands here and tells nothing but "not open here".
    for (const named of positionIds ?? []) {
      if (!open.some((position) => position.id === named)) {
        refused.push({
          positionId: named,
          code: TradingErrorCode.POSITION_NOT_FOUND,
          message: 'Not an open position on this account.',
        });
      }
    }

    for (const position of open) {
      try {
        closed.push(await this.close(userId, position.id, null, reason));
      } catch (error) {
        /**
         * Kept, not thrown. One position that cannot be closed — a stale
         * quote, a market that shut a second ago, a stop that got there first
         * — must not stop the others, and must not be silent either.
         */
        const domain = error instanceof DomainError ? error : null;
        refused.push({
          positionId: position.id,
          code: domain?.code ?? TradingErrorCode.INTERNAL_ERROR,
          message: domain?.message ?? 'This position could not be closed.',
        });
      }
    }

    if (refused.length > 0) {
      this.logger.warn(
        { accountId, userId, closed: closed.length, refused },
        'A close-all left positions open',
      );
    }
    const asked = positionIds === undefined ? open.length : positionIds.length;
    await this.audit.record({
      actorId: userId,
      actorType: 'USER',
      action: 'POSITION_CLOSE_ALL',
      resourceType: 'Account',
      resourceId: accountId,
      after: {
        asked,
        selected: positionIds === undefined ? null : [...positionIds],
        closed: closed.length,
        refused: refused.map((one) => `${one.positionId}: ${one.code}`),
      },
    });

    return { asked, closed, refused };
  }

  /**
   * Closes a position, in whole or in part, answered when everything about it
   * is done. For callers with nobody waiting on a screen.
   */
  async close(
    userId: string,
    positionId: string,
    requestedVolume: string | null,
    reason: CloseReason = CloseReason.MANUAL,
  ): Promise<CloseResult> {
    const { result, after } = await this.submitClose(
      userId,
      positionId,
      requestedVolume,
      null,
      reason,
    );
    await after;
    return result;
  }

  /**
   * Closes a position, in whole or in part, answered as soon as it is settled.
   *
   * One read and one write. The write settles the position only if it is still
   * exactly what the read said, so a second request, a stop-loss trigger and a
   * liquidation cannot each be paid for one position: whoever's write finds it
   * unchanged has the close, and the others have written nothing. The guard is
   * in the database, not in a process, so it holds across instances. See
   * `close-fill.ts`.
   *
   * With a `ticket`, the request's idempotency record is part of that write.
   */
  async submitClose(
    userId: string,
    positionId: string,
    requestedVolume: string | null,
    ticket: IdempotencyTicket | null = null,
    reason: CloseReason = CloseReason.MANUAL,
  ): Promise<Answered<CloseResult>> {
    const position = await this.reads.forPosition({ userId, positionId, ticket });
    if (ticket !== null && position?.stored != null) {
      const answer = this.idempotency.answerFor<CloseResult>(ticket, position.stored);
      if (answer.kind === 'replayed') return replayed(answer.result);
      // An older attempt died before it wrote anything; see `OrdersService.submit`.
      return {
        result: await this.idempotency.run(ticket, () =>
          this.close(userId, positionId, requestedVolume, reason),
        ),
        after: NOTHING_LEFT,
      };
    }
    const owned = this.reachable(position, positionId, userId, Permission.POSITIONS_CLOSE);
    try {
      return await this.settle(owned, requestedVolume, reason, userId, ticket);
    } catch (error) {
      if (ticket === null || !isKeyTaken(error)) throw error;
      const existing = await this.idempotency.find(ticket);
      if (existing === null) throw error;
      const answer = this.idempotency.answerFor<CloseResult>(ticket, existing);
      if (answer.kind !== 'replayed') throw error;
      return replayed(answer.result);
    }
  }

  /**
   * Closes a position on the platform's own initiative — a stop-loss firing, a
   * take-profit, a liquidation.
   *
   * Skips the ownership check because there is no user making the request, and
   * audits the action as SYSTEM. Everything after that is the same code path as
   * a manual close, including who wins, so an engine close and a trader's close
   * cannot both settle the same position.
   */
  async closeForSystem(
    positionId: string,
    requestedVolume: string | null,
    reason: CloseReason,
  ): Promise<CloseResult> {
    const position = await this.reads.forPosition({ userId: null, positionId, ticket: null });
    if (position === null) throw notThere(positionId);
    const { result, after } = await this.settle(position, requestedVolume, reason, null, null);
    await after;
    return result;
  }

  /**
   * Put back a position a close claimed and never finished.
   *
   * Called by the trigger engine's sweep for positions `CLOSING` for longer
   * than `ABANDONED_CLOSE_AFTER_MS`. Conditional on the claim it saw, so a
   * close that finishes, or is released by its own error path, meanwhile
   * wins; and a close still running when this lands loses its claim and
   * settles nothing (`CloseClaimLost`). Recorded in the position's trail,
   * because a position that was briefly unclosable is something its owner may
   * ask about.
   */
  async releaseAbandonedClose(positionId: string, seenVersion: number): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const released = await tx.position.updateMany({
        where: { id: positionId, status: 'CLOSING', version: seenVersion },
        data: { status: transitionPosition('CLOSING', 'OPEN'), version: { increment: 1 } },
      });
      if (released.count === 0) return false;
      await tx.positionEvent.create({
        data: {
          tenantId: requireTenantId(),
          positionId,
          type: 'CLOSE_ABANDONED',
          fromStatus: 'CLOSING',
          toStatus: 'OPEN',
          payload: { afterMs: ABANDONED_CLOSE_AFTER_MS },
        },
      });
      this.logger.warn(
        { positionId },
        'A close that never finished was abandoned; position reopened',
      );
      return true;
    });
  }

  /**
   * Works a close out and writes it, again if the position changed meanwhile.
   *
   * Losing the write is not a failure yet. If the position is no longer open,
   * somebody else has the close and this one is refused. If it is still open
   * but not as it was read — a partial close landed, or the night's swap was
   * charged — the figures are worked out again from what is there now.
   */
  private async settle(
    read: PositionFacts,
    requestedVolume: string | null,
    reason: CloseReason,
    actorUserId: string | null,
    ticket: IdempotencyTicket | null,
  ): Promise<Answered<CloseResult>> {
    /**
     * A person closing is bound by the account's status; the engine is not.
     * A stop-loss or a liquidation on a locked account must still fire —
     * the lock is on the holder, not on the risk.
     */
    if (actorUserId !== null && !accountStatusPolicy(read.accountStatus).close) {
      throw new DomainError(
        TradingErrorCode.ACCOUNT_NOT_TRADEABLE,
        `This account is ${read.accountStatus.toLowerCase()} and its positions cannot be closed by its holder`,
        { status: read.accountStatus, positionId: read.id },
      );
    }
    // The engine's closes are not throttled: a stop that fires is not a request.
    if (actorUserId !== null) await this.throttle.assertAllowed(read.accountId);

    let position = read;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const answered = await this.settleOnce(
        position,
        requestedVolume,
        reason,
        actorUserId,
        ticket,
      );
      if (answered !== null) return answered;
      const now = await this.reads.forPosition({ userId: null, positionId: read.id, ticket });
      if (now === null) throw notThere(read.id);
      // What changed it may have been this very request, sent twice.
      if (now.stored !== null) throw new KeyTaken();
      position = now;
    }
    throw new DomainError(
      TradingErrorCode.CONCURRENT_MODIFICATION,
      'This position kept changing while it was being closed; nothing was closed. Try again.',
      { positionId: read.id },
    );
  }

  /** One attempt, from one reading of the position. `null` when the write found it changed. */
  private async settleOnce(
    position: PositionFacts,
    requestedVolume: string | null,
    reason: CloseReason,
    actorUserId: string | null,
    ticket: IdempotencyTicket | null,
  ): Promise<Answered<CloseResult> | null> {
    const positionId = position.id;
    if (position.status !== 'OPEN') {
      throw new DomainError(
        TradingErrorCode.POSITION_ALREADY_CLOSING,
        `Position is ${position.status.toLowerCase()} and cannot be closed again`,
        { positionId, status: position.status },
      );
    }

    const spec = this.symbols.requireSpec(position.symbolCode);
    const openVolume = toDecimal(position.volume);
    const closeVolume =
      requestedVolume == null ? openVolume : normalizeVolume(spec, requestedVolume);

    if (closeVolume.lte(0)) {
      throw new DomainError(TradingErrorCode.INVALID_VOLUME, 'Close volume must be positive');
    }
    if (closeVolume.gt(openVolume)) {
      throw new DomainError(
        TradingErrorCode.PARTIAL_CLOSE_EXCEEDS_VOLUME,
        `Cannot close ${closeVolume.toString()} lots of a ${openVolume.toString()} lot position`,
        { requested: closeVolume.toString(), open: openVolume.toString() },
      );
    }
    const remaining = openVolume.minus(closeVolume);
    // A remainder below the minimum tradeable size could never be closed
    // afterwards, so the whole position goes instead.
    const fullyClosed = remaining.lt(toDecimal(spec.minVolume));
    const effectiveCloseVolume = fullyClosed ? openVolume : closeVolume;
    const effectiveRemaining = fullyClosed ? toDecimal(0) : remaining;
    // The path the position takes, checked by the machine that owns it, and
    // recorded in its trail even though it is now taken in one step.
    transitionPosition('OPEN', 'CLOSING');
    transitionPosition('CLOSING', fullyClosed ? 'CLOSED' : 'OPEN');

    try {
      const tick = await this.quotes.requireFresh(position.symbolCode);
      const exitPrice = normalizePrice(spec, exitPriceFor(position.side, tick));
      const rate = await this.conversion.rate(spec.quoteCurrency, position.accountCurrency);
      const money = (amount: string) => Money.of(amount, position.accountCurrency);
      const closedFraction = effectiveCloseVolume.div(openVolume);

      /**
       * This close's share of the commission charged when the position opened.
       *
       * Two rules, and the second exists because of the first.
       *
       * The share is against the volume the position *opened* with, never the
       * volume still open: the commission was charged once, on the whole
       * position, and dividing by what remains charges more than was ever
       * taken as the position is closed piece by piece.
       *
       * And the **last** close takes whatever is left rather than its own
       * proportion. Three closes of a third each, of a commission of 0.05,
       * round to 0.02 apiece and sum to 0.06 — a cent that was never charged,
       * appearing in a report as though it had been. Giving the final close
       * the remainder makes the shares sum to the charge exactly, whatever the
       * arithmetic in between.
       */
      const entryCommission = fullyClosed
        ? money(position.commission).minus(money(position.entryCommissionSettled))
        : money(position.commission)
            .times(effectiveCloseVolume.div(toDecimal(position.initialVolume)))
            .round();

      /**
       * Every component is rounded here, once, and every later use is of the
       * rounded value — the trade row, the ledger posting and `net` alike.
       *
       * Rounding at the point of *use* instead looks identical and is not: the
       * ledger would move by `round(gross) − round(exitCommission) + round(swap)`
       * while the trade row recorded `round(gross − commission + swap)`, and
       * those differ by a cent whenever a component lands off one. A trade
       * report that disagrees with the ledger by a cent is a dispute nobody can
       * settle, and realized P&L on the terminal is summed from these rows.
       */
      const gross = grossPnl({
        spec,
        side: position.side,
        volume: effectiveCloseVolume,
        entryPrice: position.entryPrice,
        exitPrice,
        accountCurrency: position.accountCurrency,
        quoteToAccountRate: rate,
      }).round();
      const exitCommission = commissionForLeg(
        withCommission(spec, position.commissionPerLot),
        effectiveCloseVolume,
        position.accountCurrency,
        rate,
      ).round();
      // Accrued swap is released in proportion to the volume still open, because
      // that is the volume it accrued on.
      const swap = money(position.swap).times(closedFraction).round();
      const commission = entryCommission.plus(exitCommission);

      // Net is the round trip: what the trader actually kept. It reconciles
      // with the balance over the position's whole life — the entry
      // commission charged when it opened, the swap settled each night it was
      // held, and what this close moves — and not with this close alone.
      // Every term is already at cent precision, so this sum needs no rounding
      // of its own — and must not get one.
      const net = gross.minus(commission).plus(swap);

      const result: Omit<CloseResult, 'balanceAfter'> = {
        positionId,
        closedVolume: effectiveCloseVolume.toString(),
        remainingVolume: effectiveRemaining.toString(),
        exitPrice: exitPrice.toString(),
        grossPnl: gross.toString(),
        entryCommission: entryCommission.toString(),
        exitCommission: exitCommission.toString(),
        commission: commission.toString(),
        swap: swap.toString(),
        netPnl: net.toString(),
        closeReason: reason,
        fullyClosed,
      };

      const tenantId = requireTenantId();
      const written = await writeClose(this.prisma, {
        tenantId,
        accountId: position.accountId,
        positionId,
        symbolId: position.symbolId,
        positionSide: position.side,
        volume: effectiveCloseVolume.toString(),
        exitPrice: exitPrice.toString(),
        quote: { bid: tick.bid, ask: tick.ask, timestamp: tick.timestamp },
        reason,
        fullyClosed,
        at: new Date(),
        read: {
          volume: position.volume,
          margin: position.margin,
          swap: position.swap,
          commission: position.commission,
          realizedPnl: position.realizedPnl,
        },
        next: {
          volume: effectiveRemaining.toString(),
          margin: fullyClosed
            ? '0'
            : money(position.margin).minus(money(position.margin).times(closedFraction)).toString(),
          // A closed position keeps the swap it was charged; an open one keeps
          // what this close did not take.
          swap: fullyClosed ? position.swap : money(position.swap).minus(swap).toString(),
          realizedPnl: money(position.realizedPnl).plus(net).toString(),
        },
        trade: {
          entryPrice: position.entryPrice,
          entryTime: position.openedAt,
          grossPnl: result.grossPnl,
          entryCommission: result.entryCommission,
          exitCommission: result.exitCommission,
          commission: result.commission,
          swap: result.swap,
          netPnl: result.netPnl,
        },
        posting: this.ledger.statement({
          accountId: position.accountId,
          tenantId,
          currency: position.accountCurrency,
          after: SETTLED,
          entries: [
            /**
             * Price result and costs are separate entries. Netting them into
             * one line would make a statement unreadable and a commission
             * dispute unanswerable.
             *
             * The result is posted whether or not it moved anything. A round
             * trip that rounds to zero — a 0.01-lot scalp inside the spread —
             * is still a trade, and "every trade has a ledger entry" is one of
             * the reconciliation checks this platform owes itself. A `0.00`
             * line on a statement is honest; an absent one is where a
             * genuinely missing entry would hide.
             */
            {
              type: gross.isPositive() ? 'TRADE_PROFIT' : 'TRADE_LOSS',
              amount: gross,
              referenceType: 'Position',
              referenceId: positionId,
              description: `${position.symbolCode} ${position.side} ${effectiveCloseVolume.toString()} lots`,
            },
            // Only the closing leg moves money here. The opening leg was posted
            // when the position was opened; posting it again would charge it
            // twice.
            ...(exitCommission.isPositive()
              ? [
                  {
                    type: 'COMMISSION' as const,
                    amount: exitCommission.negated(),
                    referenceType: 'Position',
                    referenceId: positionId,
                    description: `Commission on closing ${position.symbolCode}`,
                  },
                ]
              : []),
            /**
             * Swap is **not** posted here, and the absence is the point.
             *
             * Overnight financing is settled into the balance on the night it
             * accrues — `swap-accrual.service.ts` in the worker writes the
             * ledger entry, moves the balance and adds the amount to
             * `position.swap` in one transaction. So `position.swap` is the
             * record of what has *already been charged*, and its share is
             * carried onto the trade row so the trade's net is the whole round
             * trip. Posting it to the ledger again at close charged — or
             * credited — every overnight position twice. Reconciliation found
             * it the first hour it ran: the ledger held exactly double the swap
             * the trades reported, and the realized total was out by the same
             * amount.
             */
          ],
        }),
        record: ticket === null ? null : { ticket, response: { ...result, balanceAfter: null } },
        claimId: currentIdempotencyClaim(),
        minorUnits: minorUnits(position.accountCurrency),
      });
      if (written === null) return null;

      const balanceAfter = money(written.balance).toString();
      return {
        result: { ...result, balanceAfter },
        after: Promise.all([
          this.events.publishAll([
            {
              event: DomainEvent.POSITION_CLOSED,
              accountId: position.accountId,
              data: {
                positionId,
                symbol: position.symbolCode,
                closedVolume: result.closedVolume,
                remainingVolume: result.remainingVolume,
                exitPrice: result.exitPrice,
                netPnl: result.netPnl,
                reason,
                fullyClosed,
              },
            },
            {
              event: DomainEvent.BALANCE_CHANGED,
              accountId: position.accountId,
              data: { balance: balanceAfter, cause: 'POSITION_CLOSE' },
            },
          ]),
          this.audit.record({
            actorId: actorUserId,
            actorType: actorUserId === null ? 'SYSTEM' : 'USER',
            action: 'POSITION_CLOSE',
            resourceType: 'Position',
            resourceId: positionId,
            after: {
              volume: result.closedVolume,
              exitPrice: result.exitPrice,
              netPnl: result.netPnl,
              reason,
            },
          }),
        ]).then(() => undefined),
      };
    } catch (error) {
      if (!isKeyTaken(error)) {
        await this.recordFailedClose(positionId, effectiveCloseVolume.toString(), reason, error);
      }
      throw error;
    }
  }

  /**
   * Says in the position's trail that a close was tried and why it did not
   * happen. The position itself was never touched; its owner may still ask why
   * their close, or their stop, did nothing at that moment.
   */
  private async recordFailedClose(
    positionId: string,
    volume: string,
    reason: CloseReason,
    error: unknown,
  ): Promise<void> {
    const tenantId = requireTenantId();
    const at = Date.now();
    await this.prisma.positionEvent
      .createMany({
        data: [
          {
            tenantId,
            positionId,
            type: 'CLOSE_REQUESTED',
            fromStatus: 'OPEN',
            toStatus: 'CLOSING',
            payload: { volume, reason },
            createdAt: new Date(at),
          },
          {
            tenantId,
            positionId,
            type: 'CLOSE_FAILED',
            fromStatus: 'CLOSING',
            toStatus: 'OPEN',
            // After the request in the trail, not tied with it.
            createdAt: new Date(at + 1),
            payload: {
              code: error instanceof DomainError ? error.code : TradingErrorCode.INTERNAL_ERROR,
              reason,
            },
          },
        ],
      })
      .catch((recordError: unknown) => {
        this.logger.error({ err: recordError, positionId }, 'Failed to record a close that failed');
      });
  }

  /**
   * Changes stop-loss and take-profit.
   *
   * Levels are validated against the current *executable exit* price, not the
   * entry price: a stop that is already through the market would fire on the
   * next tick, closing a position the trader was trying to protect.
   */
  /**
   * Protective levels stay modifiable during a halt, deliberately.
   *
   * The specification leaves this to policy, and the policy here follows from
   * what a halt is for. A trader living through a market event most wants to
   * *tighten* a stop, and refusing that would trap them in risk they were trying
   * to reduce. The same door lets somebody widen one — which is a decision about
   * their own position that they could equally make by closing and reopening
   * once trading resumes.
   */
  async modify(userId: string, request: ModifyPositionRequest): Promise<ModifyResult> {
    const { result, after } = await this.submitModify(userId, request);
    await after;
    return result;
  }

  /**
   * The same, answered as soon as the change is committed: one read, and one
   * statement that makes the change, records it and stores the answer.
   */
  async submitModify(
    userId: string,
    request: ModifyPositionRequest,
    ticket: IdempotencyTicket | null = null,
  ): Promise<Answered<ModifyResult>> {
    const { positionId } = request;
    let read = await this.reads.forPosition({ userId, positionId, ticket });
    if (ticket !== null && read?.stored != null) {
      const answer = this.idempotency.answerFor<ModifyResult>(ticket, read.stored);
      if (answer.kind === 'abandoned') {
        // An older attempt died before it wrote anything; see `OrdersService.submit`.
        return {
          result: await this.idempotency.run(ticket, () => this.modify(userId, request)),
          after: NOTHING_LEFT,
        };
      }
      // Asked again after the levels had become something else: carried out again.
      if (!(await this.idempotency.outdated(ticket, changedAgain.position(positionId)))) {
        return replayed(answer.result);
      }
    }
    this.reachable(read, positionId, userId, Permission.POSITIONS_MODIFY);
    try {
      for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
        const position = this.reachable(read, positionId, userId, Permission.POSITIONS_MODIFY);
        const answered = await this.modifyOnce(userId, position, request, ticket, attempt === 1);
        if (answered !== null) return answered;
        /**
         * The position moved between the read and the write. Most often it is
         * its own trailing stop, which moves it on every tick that improves
         * it — so the levels asked for are applied to the position as it is
         * now, checked against it afresh. A level the request did not mention
         * keeps whatever it has become, not what it was.
         */
        read = await this.reads.forPosition({ userId, positionId, ticket });
        // Or it was this very request, sent twice.
        if (read?.stored != null) throw new KeyTaken();
      }
    } catch (error) {
      if (ticket === null || !isKeyTaken(error)) throw error;
      const existing = await this.idempotency.find(ticket);
      if (existing === null) throw error;
      const answer = this.idempotency.answerFor<ModifyResult>(ticket, existing);
      if (answer.kind !== 'replayed') throw error;
      return replayed(answer.result);
    }
    throw new DomainError(
      TradingErrorCode.CONCURRENT_MODIFICATION,
      'The position changed while this modification was being prepared. Retry against the current state.',
      { positionId },
    );
  }

  /** One attempt, from one reading of the position. `null` when the write found it changed. */
  private async modifyOnce(
    userId: string,
    position: PositionFacts,
    request: ModifyPositionRequest,
    ticket: IdempotencyTicket | null,
    first: boolean,
  ): Promise<Answered<ModifyResult> | null> {
    if (!accountStatusPolicy(position.accountStatus).modify) {
      throw new DomainError(
        TradingErrorCode.ACCOUNT_NOT_TRADEABLE,
        `This account is ${position.accountStatus.toLowerCase()} and its positions cannot be modified`,
        { status: position.accountStatus, positionId: position.id },
      );
    }
    // Once per request, however many times the position moves under it.
    if (first) await this.throttle.assertAllowed(position.accountId);
    if (position.status !== 'OPEN') {
      throw new DomainError(
        TradingErrorCode.POSITION_ALREADY_CLOSING,
        'A position that is closing cannot be modified',
        { positionId: position.id },
      );
    }

    const spec = this.symbols.requireSpec(position.symbolCode);
    const tick = await this.quotes.requireFresh(position.symbolCode);
    const reference = normalizePrice(spec, exitPriceFor(position.side, tick));

    const stopLoss = request.stopLoss === undefined ? position.stopLoss : request.stopLoss;
    const takeProfit = request.takeProfit === undefined ? position.takeProfit : request.takeProfit;
    const trailing =
      request.trailingStopDistance === undefined
        ? position.trailingStopDistance
        : request.trailingStopDistance;
    /**
     * Setting or changing a trail is behind the firm's flag (§95). Clearing one
     * is not: a firm that switches trailing off must still let its traders
     * remove the trails they have, and an existing trail keeps ratcheting —
     * a stop that stopped following the price would be a worse surprise than
     * one that keeps doing what it was set to do.
     */
    if (request.trailingStopDistance != null) {
      await this.features.assertEnabled(Feature.TRAILING_STOP);
    }
    validateProtectiveLevels(spec, position.side, reference.toString(), { stopLoss, takeProfit });

    // The ratchet anchors on the current executable price when trailing is
    // switched on, and the anchor is dropped when it is switched off, so a
    // later re-enable does not inherit a high-water mark from last week.
    const highWater = trailing === null ? null : (position.highWaterPrice ?? reference.toString());
    const payload = {
      stopLoss: stopLoss ?? null,
      takeProfit: takeProfit ?? null,
      trailingStopDistance: trailing ?? null,
      previousStopLoss: position.stopLoss,
      previousTakeProfit: position.takeProfit,
    };
    const result: ModifyResult = {
      positionId: position.id,
      stopLoss: stopLoss ?? null,
      takeProfit: takeProfit ?? null,
      trailingStopDistance: trailing ?? null,
    };

    /**
     * The change, the MODIFIED event that records it and the request's own
     * record, in one statement: durable together, or not at all. A modified
     * stop with no event row is an audit gap.
     *
     * Conditional on the version this request read. Everything else selects
     * from `updated`, so nothing is written for a row the update did not
     * change, and none changed means something else moved it first.
     */
    const tenantId = requireTenantId();
    const claimId = currentIdempotencyClaim();
    const from = Prisma.sql`updated`;
    const extras = [
      ticket === null
        ? null
        : recorded({
            ticket,
            tenantId,
            response: Prisma.sql`${JSON.stringify(result)}::jsonb`,
            from,
          }),
      claimId === null ? null : markedCommitted({ claimId, tenantId, from }),
    ].filter((cte): cte is Prisma.Sql => cte !== null);
    const written = await this.prisma.$queryRaw<Array<{ id: string }>>`
      WITH updated AS (
        UPDATE positions
           SET stop_loss = ${stopLoss ?? null}::numeric,
               take_profit = ${takeProfit ?? null}::numeric,
               trailing_stop_distance = ${trailing ?? null}::numeric,
               high_water_price = ${highWater}::numeric,
               version = version + 1,
               updated_at = now()
         WHERE id = ${position.id}::uuid
           ${andTenant(Prisma.sql`tenant_id`)}
           AND status = 'OPEN'
           AND version = ${position.version}
        RETURNING id, tenant_id
      ),
      pev AS (
        INSERT INTO position_events (id, tenant_id, position_id, type, from_status, to_status, payload, created_at)
        SELECT ${randomUUID()}::uuid, updated.tenant_id, updated.id, 'MODIFIED',
               'OPEN'::"PositionStatus", 'OPEN'::"PositionStatus",
               ${JSON.stringify(payload)}::jsonb, now()
          FROM updated
      )${extras.length === 0 ? Prisma.empty : Prisma.sql`, ${Prisma.join(extras, ',')}`}
      SELECT id FROM updated
    `;
    if (written.length === 0) return null;

    return {
      result,
      after: Promise.all([
        this.events.publish(DomainEvent.POSITION_MODIFIED, position.accountId, {
          positionId: position.id,
          symbol: position.symbolCode,
          stopLoss: result.stopLoss,
          takeProfit: result.takeProfit,
          trailingStopDistance: result.trailingStopDistance,
        }),
        this.audit.record({
          actorId: userId,
          actorType: 'USER',
          action: 'POSITION_MODIFY',
          resourceType: 'Position',
          resourceId: position.id,
          before: { stopLoss: position.stopLoss, takeProfit: position.takeProfit },
          after: { stopLoss: result.stopLoss, takeProfit: result.takeProfit },
        }),
      ]).then(() => undefined),
    };
  }

  /**
   * Reverses a position: close it, then open the same size the other way.
   *
   * These are two operations, not one, and that is a deliberate choice rather
   * than an oversight. If the close succeeds and the reopen is rejected — no
   * margin, market closed, risk limit — the trader ends up flat. Flat is the
   * safe failure: it is the state they explicitly asked to leave, and it can be
   * corrected with one more order. Making it atomic would mean holding the
   * close hostage to whether the new position is permitted.
   */
  async reverse(
    userId: string,
    positionId: string,
  ): Promise<{ closed: CloseResult; opened: OrderResult }> {
    /**
     * Refused up front during a halt, not halfway through.
     *
     * Reverse is a close and then an open. Letting it start would close the
     * position, hit the halt on the open, and leave the trader flat when they
     * asked to be the other way round — a worse outcome than being told no. They
     * can still close, which is the half a halt permits.
     */
    this.killSwitch.assertMayOpenRisk();

    // Reverse is a close and an open, so it needs the capability for both.
    const position = this.reachable(
      await this.reads.forPosition({ userId, positionId, ticket: null }),
      positionId,
      userId,
      Permission.POSITIONS_CLOSE,
    );
    const volume = position.volume;
    const closed = await this.close(userId, positionId, null, CloseReason.REVERSE);
    const opened = await this.orders.openPosition(userId, {
      accountId: position.accountId,
      symbol: position.symbolCode,
      side: position.side === 'BUY' ? 'SELL' : 'BUY',
      volume,
    });
    return { closed, opened };
  }

  /**
   * A trader's positions, each marked to market.
   *
   * ## Why the floating P&L is here and not left to the caller
   *
   * A positions list without it is not a positions list — it is a list of
   * things that were once bought, with no indication of whether holding them
   * was a good idea. Every client needs the number, and the only alternative to
   * serving it is each client computing it from `entryPrice`, `currentPrice`
   * and the contract size: money arithmetic in floating point, reimplemented on
   * web, Android and iOS, drifting from `AccountStateService` and from each
   * other. The web terminal happens to get it from the WebSocket; a phone
   * opening the app cold has no socket frame yet.
   *
   * `valuate()` is the single place this is computed, and it is already the
   * source for the risk engine, the account screen and the stop-out check. This
   * reads from it rather than adding a second calculation.
   */
  async list(userId: string, accountId: string, includeClosed: boolean, limit: number) {
    await this.access.resolve(userId, accountId, Permission.POSITIONS_READ);
    const positions = await this.prisma.position.findMany({
      where: {
        accountId,
        ...(includeClosed ? {} : { status: { in: ['OPEN', 'CLOSING'] } }),
      },
      include: { symbol: true },
      orderBy: { openedAt: 'desc' },
      take: limit,
    });

    /**
     * Valued once for the whole list, not once per row.
     *
     * A closed position has no floating P&L by definition, so when the caller
     * asked only for closed ones there is nothing to value and the extra query
     * is skipped.
     */
    const valuations = positions.some(
      (position) => position.status === 'OPEN' || position.status === 'CLOSING',
    )
      ? new Map(
          (await this.accountState.valuate(accountId)).positions.map((valuation) => [
            valuation.positionId,
            valuation,
          ]),
        )
      : new Map();

    return positions.map((position) =>
      positionView(position, position.symbol.code, valuations.get(position.id)),
    );
  }

  async trades(userId: string, accountId: string, limit: number) {
    await this.access.resolve(userId, accountId, Permission.POSITIONS_READ);
    const trades = await this.prisma.trade.findMany({
      where: { accountId },
      include: { symbol: true },
      orderBy: { exitTime: 'desc' },
      take: limit,
    });
    return trades.map((trade) => ({
      id: trade.id,
      symbol: trade.symbol.code,
      side: trade.side,
      volume: trade.volume.toString(),
      entryPrice: trade.entryPrice.toString(),
      exitPrice: trade.exitPrice.toString(),
      entryTime: trade.entryTime.toISOString(),
      exitTime: trade.exitTime.toISOString(),
      grossPnl: trade.grossPnl.toString(),
      entryCommission: trade.entryCommission.toString(),
      exitCommission: trade.exitCommission.toString(),
      commission: trade.commission.toString(),
      swap: trade.swap.toString(),
      netPnl: trade.netPnl.toString(),
      closeReason: trade.closeReason,
    }));
  }

  /**
   * The position, if the caller may act on it.
   *
   * The account is resolved through `AccountAccessService` rather than by
   * comparing owners here, so that whatever reaches an account — ownership, a
   * master link — reaches its positions by the same decision. A second copy of
   * the rule is a second thing to keep in step.
   *
   * A refusal reads as "position not found", not "account not found": the
   * caller asked about a position and must not learn that the id is real but
   * belongs to someone else.
   */
  private reachable(
    position: PositionFacts | null,
    positionId: string,
    userId: string,
    needs: Permission,
  ): PositionFacts {
    if (position === null) throw notThere(positionId);
    try {
      this.access.decide(
        { id: position.accountId, userId: position.ownerUserId },
        position.link,
        userId,
        needs,
      );
    } catch {
      throw notThere(positionId);
    }
    return position;
  }
}

function notThere(positionId: string): DomainError {
  return new DomainError(TradingErrorCode.POSITION_NOT_FOUND, 'Position not found', {
    positionId,
  });
}
