import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  createAccount,
  createTestClient,
  hasTestDatabase,
  resetDatabase,
  seedTradingSymbols,
} from './harness';
import { buildTradingStack, type TradingStack } from './trading-stack';

const suite = hasTestDatabase ? describe : describe.skip;

/**
 * A modification is one statement: the update, conditional on the version the
 * request read, and its MODIFIED event, written only if the update changed a
 * row.
 */
suite('Position modification in one statement (integration)', () => {
  let prisma: PrismaClient;
  let stack: TradingStack;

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
  });

  const open = async () => {
    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    const opened = await stack.orders.openPosition(userId, {
      accountId,
      symbol: 'XAUUSD',
      side: 'BUY',
      volume: '1.00',
      stopLoss: '4500',
    });
    return { userId, positionId: opened.positionId! };
  };

  it('moves the levels, bumps the version and records the change', async () => {
    const { userId, positionId } = await open();
    await stack.positions.modify(userId, { positionId, stopLoss: '4550', takeProfit: '4650' });

    const position = await prisma.position.findUniqueOrThrow({ where: { id: positionId } });
    expect(position.stopLoss?.toString()).toBe('4550');
    expect(position.takeProfit?.toString()).toBe('4650');
    expect(position.version).toBe(1);

    const events = await prisma.positionEvent.findMany({
      where: { positionId, type: 'MODIFIED' },
    });
    expect(events.map((e) => [e.fromStatus, e.toStatus])).toEqual([['OPEN', 'OPEN']]);
    expect(events[0]?.payload).toEqual({
      stopLoss: '4550',
      takeProfit: '4650',
      trailingStopDistance: null,
      previousStopLoss: '4500',
      previousTakeProfit: null,
    });
  });

  it('leaves a level it was not asked about where it was', async () => {
    const { userId, positionId } = await open();
    await stack.positions.modify(userId, { positionId, takeProfit: '4650' });
    const position = await prisma.position.findUniqueOrThrow({ where: { id: positionId } });
    expect(position.stopLoss?.toString()).toBe('4500');
    expect(position.takeProfit?.toString()).toBe('4650');
  });

  it('refuses a change prepared against a version somebody else has moved, and records nothing', async () => {
    const { userId, positionId } = await open();
    // Another writer moves the position between this request's read and its write.
    const service = stack.positions as unknown as {
      load: (...args: unknown[]) => Promise<unknown>;
    };
    const real = service.load.bind(stack.positions);
    const spy = vi.spyOn(service, 'load').mockImplementation(async (...args: unknown[]) => {
      const loaded = await real(...args);
      await prisma.position.update({
        where: { id: positionId },
        data: { version: { increment: 1 } },
      });
      return loaded;
    });

    await expect(
      stack.positions.modify(userId, { positionId, stopLoss: '4550' }),
    ).rejects.toMatchObject({ code: 'CONCURRENT_MODIFICATION' });
    spy.mockRestore();

    const position = await prisma.position.findUniqueOrThrow({ where: { id: positionId } });
    expect(position.stopLoss?.toString()).toBe('4500');
    expect(await prisma.positionEvent.count({ where: { positionId, type: 'MODIFIED' } })).toBe(0);
  });
});
