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
 * The market fill is written in one statement (`opening-fill.ts`). This holds
 * every row it writes to what the step-by-step path wrote: same rows, same
 * links between them, same figures, same outbox — nothing dropped by the
 * shortcut.
 */
suite('Market fill in one statement (integration)', () => {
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

  it('writes the order, its trail, the execution, the position and the outbox, linked', async () => {
    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    const result = await stack.orders.openPosition(userId, {
      accountId,
      symbol: 'XAUUSD',
      side: 'SELL',
      volume: '0.50',
      stopLoss: '4600',
      takeProfit: '4550',
    });

    expect(result.status).toBe('FILLED');
    expect(result.price).toBe(BID);

    const order = await prisma.order.findUniqueOrThrow({ where: { id: result.orderId } });
    expect(order).toMatchObject({
      accountId,
      side: 'SELL',
      type: 'MARKET',
      status: 'FILLED',
      timeInForce: 'IOC',
      positionId: result.positionId,
      placedByMasterAccountId: null,
      version: 0,
    });
    expect(order.volume.toString()).toBe('0.5');
    expect(order.filledVolume.toString()).toBe('0.5');
    expect(order.stopLoss?.toString()).toBe('4600');
    expect(order.takeProfit?.toString()).toBe('4550');

    const events = await prisma.orderEvent.findMany({
      where: { orderId: order.id },
      orderBy: { seq: 'asc' },
    });
    expect(events.map((e) => [e.type, e.fromStatus, e.toStatus])).toEqual([
      ['CREATED', null, 'NEW'],
      ['ACCEPTED', 'NEW', 'ACCEPTED'],
      ['FILLED', 'ACCEPTED', 'FILLED'],
    ]);
    expect(events[0]?.payload).toEqual({ volume: '0.5' });
    expect(events[1]?.payload).toEqual({});
    expect(events[2]?.payload).toEqual({ price: BID, bid: BID, ask: ASK });

    const execution = await prisma.execution.findFirstOrThrow({ where: { orderId: order.id } });
    expect(execution).toMatchObject({ accountId, side: 'SELL' });
    expect(execution.price.toString()).toBe(BID);
    expect(execution.quoteBid.toString()).toBe(BID);
    expect(execution.quoteAsk.toString()).toBe(ASK);

    const position = await prisma.position.findUniqueOrThrow({
      where: { id: result.positionId! },
    });
    expect(position).toMatchObject({ accountId, side: 'SELL', status: 'OPEN', version: 0 });
    expect(position.volume.toString()).toBe('0.5');
    expect(position.initialVolume.toString()).toBe('0.5');
    expect(position.entryPrice.toString()).toBe(BID);
    expect(position.currentPrice?.toString()).toBe(BID);
    expect(position.stopLoss?.toString()).toBe('4600');
    expect(position.takeProfit?.toString()).toBe('4550');
    expect(position.highWaterPrice).toBeNull();
    // 0.5 lot x 100 x 4583.58 x 1%
    expect(position.margin.toString()).toBe('2291.79');
    expect(position.commission.toString()).toBe('0');

    const opened = await prisma.positionEvent.findMany({ where: { positionId: position.id } });
    expect(opened.map((e) => [e.type, e.fromStatus, e.toStatus])).toEqual([
      ['OPENED', null, 'OPEN'],
    ]);
    expect(opened[0]?.payload).toEqual({ entryPrice: BID, volume: '0.5', margin: '2291.79' });

    const outbox = await prisma.outboxEvent.findMany({
      where: { accountId, eventType: { in: ['order.filled', 'position.opened'] } },
      orderBy: { eventType: 'asc' },
    });
    expect(outbox.map((row) => [row.eventType, row.status, row.aggregateType])).toEqual([
      ['order.filled', 'PENDING', expect.any(String)],
      ['position.opened', 'PENDING', expect.any(String)],
    ]);
    expect(outbox[0]?.payload).toMatchObject({
      orderId: order.id,
      positionId: position.id,
      price: BID,
    });
    expect(outbox[1]?.payload).toMatchObject({ positionId: position.id, margin: '2291.79' });

    // The answer describes the position as stored.
    expect(result.position).toMatchObject({
      id: position.id,
      entryPrice: BID,
      margin: '2291.79',
      stopLoss: '4600',
    });
  });

  it('charges the opening commission to the ledger, once', async () => {
    const symbol = await prisma.symbol.findUniqueOrThrow({ where: { code: 'XAUUSD' } });
    await prisma.symbolSpec.update({
      where: { symbolId: symbol.id },
      data: { commissionPerLot: '7' },
    });
    await stack.symbols.reload();
    stack = await buildTradingStack(prisma);
    await stack.publishQuote('XAUUSD', BID, ASK);

    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    const result = await stack.orders.openPosition(userId, {
      accountId,
      symbol: 'XAUUSD',
      side: 'BUY',
      volume: '1.00',
    });

    const position = await prisma.position.findUniqueOrThrow({
      where: { id: result.positionId! },
    });
    expect(position.commission.toString()).toBe('7');
    const entries = await prisma.balanceLedger.findMany({
      where: { accountId, type: 'COMMISSION' },
    });
    expect(entries.map((e) => [e.amount.toString(), e.referenceId])).toEqual([['-7', position.id]]);
    const account = await prisma.account.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.balance.toString()).toBe('99993');
  });

  it('refuses an order the margin cannot carry, and writes nothing', async () => {
    const { userId, accountId } = await createAccount(prisma, { balance: '1000' });
    await expect(
      stack.orders.openPosition(userId, {
        accountId,
        symbol: 'XAUUSD',
        side: 'BUY',
        volume: '1.00',
      }),
    ).rejects.toThrow();
    expect(await prisma.order.count({ where: { accountId } })).toBe(0);
    expect(await prisma.position.count({ where: { accountId } })).toBe(0);
    expect(await prisma.outboxEvent.count({ where: { accountId } })).toBe(0);
  });
});
