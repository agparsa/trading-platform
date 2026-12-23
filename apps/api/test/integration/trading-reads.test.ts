import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { MASTER_ROLE_CAPABILITIES, MasterRole, Permission } from '@tp/shared-types';
import { AuditService } from '../../src/common/audit/audit.service';
import { withCommission } from '../../src/fees/fees.service';
import { MasterAccountsService } from '../../src/master/master-accounts.service';
import { RiskHierarchyService } from '../../src/admin/risk-hierarchy.service';
import type { PrismaService } from '../../src/prisma/prisma.service';
import {
  createAccount,
  createTestClient,
  hasTestDatabase,
  resetDatabase,
  seedTradingSymbols,
  DEFAULT_TENANT_ID,
} from './harness';
import { buildTradingStack, type TradingStack } from './trading-stack';

const suite = hasTestDatabase ? describe : describe.skip;

/**
 * An order reads everything it needs in one statement (`trading-reads.ts`).
 * The services that used to read it piece by piece still exist, and still
 * answer everywhere speed does not matter. This holds the one to the others:
 * same access, same commission, same limits, same valuation, for every kind of
 * account an order can arrive on. If either side changes alone, a trader is
 * quoted one thing and charged another.
 */
suite('Trading reads agree with the services they stand in for (integration)', () => {
  let prisma: PrismaClient;
  let stack: TradingStack;
  let masters: MasterAccountsService;
  let hierarchy: RiskHierarchyService;

  beforeAll(async () => {
    prisma = createTestClient();
    await prisma.$connect();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDatabase(prisma);
    await prisma.marketSession.deleteMany();
    await prisma.symbolSpec.deleteMany();
    await prisma.symbol.deleteMany();
    await seedTradingSymbols(prisma);
    stack = await buildTradingStack(prisma);
    await stack.publishQuote('XAUUSD', '4583.58', '4583.72');
    const audit = new AuditService(prisma as unknown as PrismaService);
    masters = new MasterAccountsService(prisma as unknown as PrismaService, audit);
    hierarchy = new RiskHierarchyService(prisma as unknown as PrismaService, audit);
  });

  const SPEC = () => stack.symbols.requireSpec('XAUUSD');

  /** Asks both ways and insists on one answer. */
  async function agree(userId: string, accountId: string): Promise<void> {
    const facts = await stack.reads.forOrder({
      userId,
      accountId,
      symbolCode: 'XAUUSD',
      ticket: null,
    });
    if (facts === null) throw new Error('the read found no account');

    const slow = await stack.access.resolve(userId, accountId, Permission.ORDERS_CREATE);
    const fast = stack.access.decide(facts.account, facts.link, userId, Permission.ORDERS_CREATE);
    expect({ ...fast, capabilities: [...fast.capabilities].sort() }).toEqual({
      ...slow,
      capabilities: [...slow.capabilities].sort(),
    });

    expect(withCommission(SPEC(), facts.commissionPerLot)).toEqual(
      await stack.fees.commissionSpec(SPEC(), 'XAUUSD', accountId),
    );

    expect(stack.riskContext.limitsFrom(facts.settings, facts.above)).toEqual(
      await stack.riskContext.limitsFor(accountId, undefined, slow.masterAccountId),
    );

    const valued = await stack.accountState.valuationOf(accountId, {
      account: {
        balance: facts.account.balance.toString(),
        currency: facts.account.currency,
        leverage: facts.account.leverage.toString(),
      },
      positions: facts.positions,
    });
    const reference = await stack.accountState.valuate(accountId);
    expect(stack.accountState.toDto(valued)).toEqual({
      ...stack.accountState.toDto(reference),
      updatedAt: expect.any(Number),
    });
    expect(valued.positions.map((position) => position.positionId).sort()).toEqual(
      reference.positions.map((position) => position.positionId).sort(),
    );
  }

  it('for a plain account, empty and then holding positions', async () => {
    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    await agree(userId, accountId);
    for (const side of ['BUY', 'SELL', 'BUY'] as const) {
      await stack.orders.openPosition(userId, {
        accountId,
        symbol: 'XAUUSD',
        side,
        volume: '0.10',
      });
    }
    await agree(userId, accountId);
  });

  it('for an account on a fee schedule: its default, then a rule for the instrument', async () => {
    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    const schedule = await prisma.feeSchedule.create({
      data: { tenantId: DEFAULT_TENANT_ID, name: 'Gold desk', defaultCommissionPerLot: '4.5' },
    });
    await prisma.account.update({
      where: { id: accountId },
      data: { feeScheduleId: schedule.id },
    });
    await agree(userId, accountId);
    expect(
      (await stack.reads.forOrder({ userId, accountId, symbolCode: 'XAUUSD', ticket: null }))
        ?.commissionPerLot,
    ).toBe('4.5');

    const symbol = await prisma.symbol.findUniqueOrThrow({ where: { code: 'XAUUSD' } });
    await prisma.feeRule.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        scheduleId: schedule.id,
        symbolId: symbol.id,
        commissionPerLot: '2.25',
      },
    });
    await agree(userId, accountId);
    expect(
      (await stack.reads.forOrder({ userId, accountId, symbolCode: 'XAUUSD', ticket: null }))
        ?.commissionPerLot,
    ).toBe('2.25');

    // A schedule that says nothing leaves the instrument's own rate.
    await prisma.feeRule.deleteMany();
    await prisma.feeSchedule.update({
      where: { id: schedule.id },
      data: { defaultCommissionPerLot: null },
    });
    await agree(userId, accountId);
  });

  it('for limits set on the account, the firm and the platform, whichever is tightest', async () => {
    const { userId, accountId } = await createAccount(prisma, { balance: '1000000' });
    const actor = userId;
    await prisma.accountSettings.update({
      where: { accountId },
      data: {
        maxPositionVolume: '5',
        maxOpenPositions: 12,
        maxGrossNotional: '9000000.5',
        marginCallLevelPercent: '120',
        stopOutLevelPercent: '60',
      },
    });
    await agree(userId, accountId);
    await hierarchy.setBroker(actor, { maxPositionVolume: '4', maxSymbolNetVolume: '30' });
    await agree(userId, accountId);
    await hierarchy.setPlatform(actor, { maxPositionVolume: '3.5', maxOpenPositions: 5 });
    await agree(userId, accountId);

    const facts = await stack.reads.forOrder({
      userId,
      accountId,
      symbolCode: 'XAUUSD',
      ticket: null,
    });
    expect(stack.riskContext.limitsFrom(facts!.settings, facts!.above)).toMatchObject({
      maxPositionVolume: '3.5',
      maxOpenPositions: 5,
      maxSymbolNetVolume: '30',
      stopOutLevelPercent: '60',
    });
  });

  it("for an operator who comes through a desk, and the desk's own ceiling with them", async () => {
    const admin = await createAccount(prisma, { email: `admin-${Date.now()}@test.local` });
    const operator = await createAccount(prisma, { email: `op-${Date.now()}@test.local` });
    const alice = await createAccount(prisma, {
      balance: '100000',
      email: `alice-${Date.now()}@test.local`,
    });
    const master = await masters.create(admin.userId, {
      operatorUserId: operator.userId,
      name: 'Desk One',
    });

    // Knowing the id is not enough, whichever way the rows were read.
    const before = await stack.reads.forOrder({
      userId: operator.userId,
      accountId: alice.accountId,
      symbolCode: 'XAUUSD',
      ticket: null,
    });
    expect(before?.link).toBeNull();
    expect(() =>
      stack.access.decide(before!.account, before!.link, operator.userId, Permission.ORDERS_CREATE),
    ).toThrow(/not found/i);

    await masters.grantLink(admin.userId, master.id, {
      accountId: alice.accountId,
      capabilities: [...MASTER_ROLE_CAPABILITIES[MasterRole.MASTER_TRADER]],
    });
    await agree(operator.userId, alice.accountId);
    await hierarchy.setDesk(admin.userId, master.id, { maxPositionVolume: '0.2' });
    await agree(operator.userId, alice.accountId);
    // The desk's ceiling is about its operators, not about the account holder.
    await agree(alice.userId, alice.accountId);
  });

  it('finds no account that is not the firm’s, and no position either', async () => {
    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    const missing = '00000000-0000-4000-8000-00000000abcd';
    expect(
      await stack.reads.forOrder({
        userId,
        accountId: missing,
        symbolCode: 'XAUUSD',
        ticket: null,
      }),
    ).toBeNull();
    expect(await stack.reads.forPosition({ userId, positionId: missing, ticket: null })).toBeNull();
    await agree(userId, accountId);
  });
});
