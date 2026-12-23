import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AccountRiskLimits, RiskContext } from '@tp/risk-core';
import { PrismaService } from '../prisma/prisma.service';
import { RiskLimitsService, tighten, type LimitLayers, type LimitRow } from './risk-limits.service';
import type { AccountValuation } from './account-state.service';
import { requireTenantId } from '@tp/tenancy';

/**
 * Turns a live account valuation plus its configured limits into the context a
 * risk rule sees.
 *
 * A limit that is not configured is passed as `undefined`, which the rules read
 * as "not enforced". No default is invented here — a limit the operator never
 * set must not quietly start rejecting orders.
 *
 * ## The account's own settings are the floor of the hierarchy, not all of it
 *
 * Above the account sit the desk, the broker and the platform, each able to
 * tighten what the account is configured for and none able to loosen it
 * (`RiskLimitsService`). Resolving them here rather than at each call site is
 * deliberate: every path that risk-checks an order builds its context through
 * this method — market orders, pending fills, the trigger engine — so none of
 * them can be the one that forgets to apply a broker's ceiling.
 *
 * `masterAccountId` is the desk an order arrived through, when it did. The
 * engine's own paths pass null, and so does an owner trading their own
 * account: a ceiling a broker places on a desk binds that desk's operators,
 * not the account holder, who never agreed to it.
 */
@Injectable()
export class RiskContextBuilder {
  constructor(
    private readonly prisma: PrismaService,
    private readonly riskLimits: RiskLimitsService,
  ) {}

  async build(
    valuation: AccountValuation,
    nowMs: number,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
    masterAccountId: string | null = null,
  ): Promise<RiskContext> {
    const limits = await this.limitsFor(valuation.accountId, client, masterAccountId);
    return this.contextOf(valuation, limits, nowMs);
  }

  /**
   * The limits that bind this account: its own, tightened by every layer
   * above it. Configuration, not money — so an order may read it before it
   * takes the account's lock, and keep the lock for the reads that are money.
   */
  async limitsFor(
    accountId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
    masterAccountId: string | null = null,
  ): Promise<RiskContext['limits']> {
    const settings = await client.accountSettings.findUnique({
      where: { accountId },
    });
    const limits = accountLimits(settings);

    const effective = await this.riskLimits.effective(
      { tenantId: requireTenantId(), accountLimits: limits, masterAccountId },
      client,
    );
    return withLevels(effective.limits, limits);
  }

  /**
   * The same limits, from rows the caller has already read: the account's
   * settings and each layer above it. One definition of what binds an account,
   * whichever way the rows arrived.
   */
  limitsFrom(
    settings: AccountLimitSettings | null,
    above: Omit<LimitLayers, 'account'>,
  ): RiskContext['limits'] {
    const limits = accountLimits(settings);
    return withLevels(tighten({ ...above, account: limits }).limits, limits);
  }

  /** The context the risk engine evaluates: this valuation, under these limits. */
  contextOf(
    valuation: AccountValuation,
    limits: RiskContext['limits'],
    nowMs: number,
  ): RiskContext {
    return {
      accountId: valuation.accountId,
      accountCurrency: valuation.currency,
      accountLeverage: valuation.leverage,
      equity: valuation.state.equity,
      freeMargin: valuation.state.freeMargin,
      usedMargin: valuation.state.usedMargin,
      exposureBySymbol: valuation.exposureBySymbol,
      openPositionCount: valuation.openPositionCount,
      limits,
      now: nowMs,
    };
  }
}

/** An account's own limits as stored: the four caps, and the levels it is stopped out at. */
export interface AccountLimitSettings extends LimitRow {
  readonly marginCallLevelPercent: { toString(): string };
  readonly stopOutLevelPercent: { toString(): string };
}

/**
 * The account's settings as limits. A field nobody set is absent, which the
 * rules read as "not enforced"; no default is invented here.
 */
function accountLimits(settings: AccountLimitSettings | null): AccountRiskLimits {
  return {
    ...(settings?.maxPositionVolume == null
      ? {}
      : { maxPositionVolume: settings.maxPositionVolume.toString() }),
    ...(settings?.maxOpenPositions == null ? {} : { maxOpenPositions: settings.maxOpenPositions }),
    ...(settings?.maxGrossNotional == null
      ? {}
      : { maxGrossNotional: settings.maxGrossNotional.toString() }),
    ...(settings?.maxSymbolNetVolume == null
      ? {}
      : { maxSymbolNetVolume: settings.maxSymbolNetVolume.toString() }),
    ...(settings?.marginCallLevelPercent == null
      ? {}
      : { marginCallLevelPercent: settings.marginCallLevelPercent.toString() }),
    ...(settings?.stopOutLevelPercent == null
      ? {}
      : { stopOutLevelPercent: settings.stopOutLevelPercent.toString() }),
  };
}

/**
 * The effective caps with the account's own intervention levels.
 *
 * The stop-out and margin-call levels pass straight through the hierarchy:
 * they are not caps and "stricter" runs the other way for them, so folding
 * them into a minimum would make every account's stop-out the loosest on the
 * platform.
 */
function withLevels(effective: AccountRiskLimits, account: AccountRiskLimits): AccountRiskLimits {
  return {
    ...effective,
    ...(account.marginCallLevelPercent === undefined
      ? {}
      : { marginCallLevelPercent: account.marginCallLevelPercent }),
    ...(account.stopOutLevelPercent === undefined
      ? {}
      : { stopOutLevelPercent: account.stopOutLevelPercent }),
  };
}
