import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

const BID = '4583.58';
const ASK = '4583.72';

/**
 * A close's records are written in one statement (`close-fill.ts`). This holds
 * every row to what the step-by-step code wrote.
 */
suite('Close records in one statement (integration)', () => {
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
    await stack.publishQuote('XAUUSD', BID, ASK);
  });

  const open = async () => {
    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    const opened = await stack.orders.openPosition(userId, {
      accountId,
      symbol: 'XAUUSD',
      side: 'BUY',
      volume: '1.00',
    });
    return { userId, accountId, positionId: opened.positionId! };
  };

  it('writes the closing order, its trail, the execution, the trade and the position trail', async () => {
    const { userId, accountId, positionId } = await open();
    await stack.publishQuote('XAUUSD', '4600.00', '4600.14');
    const closed = await stack.positions.close(userId, positionId, null);
    expect(closed.balanceAfter).toBe('101628.00');

    const order = await prisma.order.findFirstOrThrow({
      where: { positionId, side: 'SELL' },
    });
    expect(order).toMatchObject({
      accountId,
      type: 'MARKET',
      status: 'FILLED',
      timeInForce: 'IOC',
    });
    expect(order.volume.toString()).toBe('1');

    const events = await prisma.orderEvent.findMany({
      where: { orderId: order.id },
      orderBy: { seq: 'asc' },
    });
    expect(events.map((e) => [e.type, e.fromStatus, e.toStatus])).toEqual([
      ['CREATED', null, 'NEW'],
      ['ACCEPTED', 'NEW', 'ACCEPTED'],
      ['FILLED', 'ACCEPTED', 'FILLED'],
    ]);
    expect(events[2]?.payload).toEqual({ price: '4600', reason: 'MANUAL' });

    const execution = await prisma.execution.findFirstOrThrow({ where: { orderId: order.id } });
    expect(execution.side).toBe('SELL');
    expect(execution.price.toString()).toBe('4600');
    expect(execution.quoteBid.toString()).toBe('4600');
    expect(execution.quoteAsk.toString()).toBe('4600.14');

    const trade = await prisma.trade.findFirstOrThrow({ where: { positionId } });
    expect(trade).toMatchObject({ accountId, side: 'BUY', closeReason: 'MANUAL' });
    expect(trade.entryPrice.toString()).toBe(ASK);
    expect(trade.exitPrice.toString()).toBe('4600');
    expect(trade.grossPnl.toString()).toBe('1628');
    expect(trade.netPnl.toString()).toBe('1628');

    const trail = await prisma.positionEvent.findMany({
      where: { positionId, type: { not: 'OPENED' } },
      orderBy: { type: 'asc' },
    });
    expect(trail.map((e) => [e.type, e.fromStatus, e.toStatus])).toEqual([
      ['CLOSED', 'CLOSING', 'CLOSED'],
      ['CLOSE_REQUESTED', 'OPEN', 'CLOSING'],
    ]);
    expect(trail[0]?.payload).toEqual({
      exitPrice: '4600',
      volume: '1',
      grossPnl: '1628.00',
      netPnl: '1628.00',
      reason: 'MANUAL',
    });

    // In time order, as a reader of the trail sees it.
    const ordered = await prisma.positionEvent.findMany({
      where: { positionId },
      orderBy: { createdAt: 'asc' },
    });
    expect(ordered.map((e) => e.type)).toEqual(['OPENED', 'CLOSE_REQUESTED', 'CLOSED']);

    const position = await prisma.position.findUniqueOrThrow({ where: { id: positionId } });
    expect(position.status).toBe('CLOSED');
    const account = await prisma.account.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.balance.toString()).toBe('101628');
  });

  it('records a partial close as PARTIALLY_CLOSED and leaves the rest open', async () => {
    const { userId, positionId } = await open();
    await stack.publishQuote('XAUUSD', '4600.00', '4600.14');
    const closed = await stack.positions.close(userId, positionId, '0.40');
    expect(closed.fullyClosed).toBe(false);

    const trail = await prisma.positionEvent.findMany({
      where: { positionId, type: 'PARTIALLY_CLOSED' },
    });
    expect(trail.map((e) => [e.fromStatus, e.toStatus])).toEqual([['CLOSING', 'OPEN']]);
    const position = await prisma.position.findUniqueOrThrow({ where: { id: positionId } });
    expect(position.status).toBe('OPEN');
    expect(position.volume.toString()).toBe('0.6');
  });

  it('refuses a second close of the same position and writes nothing for it', async () => {
    const { userId, positionId } = await open();
    await stack.positions.close(userId, positionId, null);
    await expect(stack.positions.close(userId, positionId, null)).rejects.toThrow();
    expect(await prisma.trade.count({ where: { positionId } })).toBe(1);
  });
});
