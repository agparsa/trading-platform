import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma, PrismaClient } from '@prisma/client';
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

  /**
   * Another writer moves the position between this request's read and its
   * write — `times` times, once per attempt.
   */
  const movedMeanwhile = (positionId: string, times: number, data: Prisma.PositionUpdateInput) => {
    const real = stack.reads.forPosition.bind(stack.reads);
    let left = times;
    return vi.spyOn(stack.reads, 'forPosition').mockImplementation(async (input) => {
      const read = await real(input);
      if (left > 0) {
        left -= 1;
        await prisma.position.update({
          where: { id: positionId },
          data: { ...data, version: { increment: 1 } },
        });
      }
      return read;
    });
  };

  it('applies the change to the position as it has become when something moved it first', async () => {
    const { userId, positionId } = await open();
    // A trailing stop does this on every tick that improves it. The target it
    // did not ask about is the other writer's, and stays as they left it.
    const spy = movedMeanwhile(positionId, 1, { takeProfit: '4700' });
    const changed = await stack.positions.modify(userId, { positionId, stopLoss: '4550' });
    spy.mockRestore();

    expect(changed).toMatchObject({ stopLoss: '4550', takeProfit: '4700' });
    const position = await prisma.position.findUniqueOrThrow({ where: { id: positionId } });
    expect(position.stopLoss?.toString()).toBe('4550');
    expect(position.takeProfit?.toString()).toBe('4700');
    const events = await prisma.positionEvent.findMany({ where: { positionId, type: 'MODIFIED' } });
    expect(events.map((event) => event.payload)).toEqual([
      {
        stopLoss: '4550',
        takeProfit: '4700',
        trailingStopDistance: null,
        previousStopLoss: '4500',
        previousTakeProfit: '4700',
      },
    ]);
  });

  it('refuses a change to a position that never stops moving, and records nothing', async () => {
    const { userId, positionId } = await open();
    const spy = movedMeanwhile(positionId, 100, {});
    await expect(
      stack.positions.modify(userId, { positionId, stopLoss: '4550' }),
    ).rejects.toMatchObject({ code: 'CONCURRENT_MODIFICATION' });
    spy.mockRestore();

    const position = await prisma.position.findUniqueOrThrow({ where: { id: positionId } });
    expect(position.stopLoss?.toString()).toBe('4500');
    expect(await prisma.positionEvent.count({ where: { positionId, type: 'MODIFIED' } })).toBe(0);
  });
});
