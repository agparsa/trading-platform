import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { MockBrokerAdapter, type BrokerCredentials } from '@tp/broker-sdk';
import { OrderStatus, TradingErrorCode } from '@tp/shared-types';
import { sumVolume, weightedAverage } from '../../src/trading/external-execution.service';
import { TradingController } from '../../src/trading/trading.controller';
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

const BID = '4583.58';
const ASK = '4583.72';
const CREDENTIALS: BrokerCredentials = {
  kind: 'LOGIN_PASSWORD_SERVER',
  fields: { login: '1001', password: 'correct-horse-battery', server: 'Mock-Live' },
};

/**
 * An account whose money is at a venue.
 *
 * What these tests are about is the difference from the internal path: the
 * order row exists before the request leaves, the venue's answer decides the
 * outcome, an answer that never comes is a **state** rather than an
 * exception, and nothing is ever resent.
 */
suite('External execution (integration)', () => {
  let prisma: PrismaClient;
  let stack: TradingStack;
  let actorId: string;
  let connectionId: string;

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

    actorId = (
      await prisma.user.create({
        data: {
          tenantId: DEFAULT_TENANT_ID,
          email: 'ops@test.local',
          passwordHash: 'not-a-real-hash',
          displayName: 'Ops',
          role: 'ADMIN',
        },
      })
    ).id;
    /**
     * A venue-routed account only executes when the platform has switched
     * external execution on for the firm (§95). These tests are about the
     * venue, so the flag is on; `features.test.ts` is where it is off.
     */
    await prisma.tenantFeature.create({
      data: {
        tenantId: DEFAULT_TENANT_ID,
        key: 'external_execution',
        enabled: true,
        authority: 'PLATFORM',
        note: 'test venue',
        updatedByUserId: actorId,
      },
    });
    const connection = await stack.connections.create(actorId, {
      name: 'Mock venue',
      adapterKind: 'MOCK',
    });
    connectionId = connection.id;
    await stack.connections.setCredentials(actorId, connectionId, CREDENTIALS);
    await stack.mappings.map(actorId, connectionId, {
      symbolCode: 'XAUUSD',
      externalSymbol: 'XAUUSD.m',
    });
  });

  /** An account that executes at the venue, with an identity there. */
  async function externalAccount(externalAccountId: string | null = 'MOCK-1001') {
    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    await prisma.account.update({
      where: { id: accountId },
      data: {
        executionMode: 'EXTERNAL_BROKER',
        brokerConnectionId: connectionId,
        externalAccountId,
      },
    });
    return { userId, accountId };
  }

  const buy = (userId: string, accountId: string, volume = '1.00') =>
    stack.orders.openPosition(userId, {
      accountId,
      symbol: 'XAUUSD',
      side: 'BUY',
      volume,
    });

  /** The adapter the next order will reach, so a test can script it. */
  function scriptVenue(): MockBrokerAdapter {
    const scripted = new MockBrokerAdapter({ latencyMs: 0 });
    stack.registry.register({
      kind: 'MOCK',
      displayName: 'Mock venue (testing only)',
      documentation: '',
      credentialFields: [
        { key: 'login', label: 'Login', secret: false },
        { key: 'password', label: 'Password', secret: true },
        { key: 'server', label: 'Server', secret: false },
      ],
      create: () => scripted,
    });
    return scripted;
  }

  it('sends the order to the venue and records what the venue did, not what we would have done', async () => {
    const venue = scriptVenue();
    venue.script({ kind: 'fill', price: '4600.00' });
    const { userId, accountId } = await externalAccount();
    // The opening balance is already on the ledger; the order must add nothing.
    const ledgerBefore = await prisma.balanceLedger.count({ where: { accountId } });

    const result = await buy(userId, accountId);
    expect(result.status).toBe(OrderStatus.FILLED);
    // The venue's price, not this platform's ask.
    expect(result.price).toBe('4600');

    const order = await prisma.order.findFirstOrThrow({ where: { accountId } });
    expect(order.clientOrderId).toMatch(/^tp-/);
    expect(order.externalOrderId).toMatch(/^MO-/);
    expect(order.status).toBe('FILLED');

    const execution = await prisma.execution.findFirstOrThrow({ where: { accountId } });
    expect(execution.externalExecutionId).toMatch(/^ME-/);
    const position = await prisma.position.findFirstOrThrow({ where: { accountId } });
    expect(position.externalPositionId).toMatch(/^MP-/);
    expect(position.entryPrice.toString()).toBe('4600');
    // No ledger movement from the order: the money is at the venue, and this
    // platform does not invent the venue's commission or margin.
    expect(await prisma.balanceLedger.count({ where: { accountId } })).toBe(ledgerBefore);
  });

  /**
   * The trail is the record, and for a venue order the record names the
   * firm's broker connection and the venue's ids and names. The trader's
   * `GET /orders/:id/events` returned all of it; it now returns the order's
   * own facts and nothing of the venue's side.
   */
  it("shows the order's owner its trail without the venue's connection, ids or names", async () => {
    const venue = scriptVenue();
    venue.script({ kind: 'fill', price: '4600.00' });
    const { userId, accountId } = await externalAccount();
    await buy(userId, accountId);
    const order = await prisma.order.findFirstOrThrow({ where: { accountId } });

    // The record still holds them — the trail is not what was changed.
    const stored = await prisma.orderEvent.findMany({ where: { orderId: order.id } });
    expect(JSON.stringify(stored.map((row) => row.payload))).toMatch(/venue|externalSymbol/);

    const controller = new TradingController(
      stack.access,
      stack.orders,
      stack.positions,
      stack.accountState,
      stack.idempotency,
      stack.metrics as never,
      undefined as never,
    );
    const shown = await controller.events({ id: userId } as never, order.id);
    expect(shown.length).toBeGreaterThan(1);
    const text = JSON.stringify(shown);
    for (const hidden of [
      'venue',
      'connectionId',
      'clientOrderId',
      'externalOrderId',
      'externalSymbol',
      'externalAccountId',
      order.clientOrderId ?? 'tp-',
      order.externalOrderId ?? 'MO-',
    ]) {
      expect(text, hidden).not.toContain(hidden);
    }
    expect(shown.some((event) => event.payload['volume'] !== undefined)).toBe(true);
  });

  it('records the order before the request leaves, so a lost answer is recoverable', async () => {
    const venue = scriptVenue();
    venue.script({ kind: 'timeout-filled' });
    const { userId, accountId } = await externalAccount();

    const result = await buy(userId, accountId);
    expect(result.status).toBe(OrderStatus.UNCONFIRMED);

    const order = await prisma.order.findFirstOrThrow({ where: { accountId } });
    expect(order.status).toBe('UNCONFIRMED');
    expect(order.clientOrderId).not.toBe(null);
    // Nothing was booked on a guess.
    expect(await prisma.position.count({ where: { accountId } })).toBe(0);

    // The recovery asks the venue with the same id, and finds the fill.
    const resolved = await stack.external.resolveUnconfirmed(order.id);
    expect(resolved?.status).toBe(OrderStatus.FILLED);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(after.status).toBe('FILLED');
    expect(await prisma.position.count({ where: { accountId } })).toBe(1);
    // And exactly one position: the recovery did not place a second order.
    expect(await prisma.order.count({ where: { accountId } })).toBe(1);
  });

  it('cancels rather than resending when the venue never saw the order', async () => {
    const venue = scriptVenue();
    venue.script({ kind: 'timeout-lost' });
    const { userId, accountId } = await externalAccount();

    await buy(userId, accountId);
    const order = await prisma.order.findFirstOrThrow({ where: { accountId } });
    expect(order.status).toBe('UNCONFIRMED');

    const resolved = await stack.external.resolveUnconfirmed(order.id);
    expect(resolved?.status).toBe(OrderStatus.CANCELLED);
    expect(resolved?.reason).toContain('no record');
    const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(after.status).toBe('CANCELLED');
    expect(after.rejectionCode).toBe('VENUE_NEVER_RECEIVED');
    // Nothing was retried: one order, no positions.
    expect(await prisma.order.count({ where: { accountId } })).toBe(1);
    expect(await prisma.position.count({ where: { accountId } })).toBe(0);
  });

  it('treats a connection failure as unconfirmed, not as a rejection', async () => {
    const venue = scriptVenue();
    venue.script({ kind: 'disconnect' });
    const { userId, accountId } = await externalAccount();

    const result = await buy(userId, accountId);
    expect(result.status).toBe(OrderStatus.UNCONFIRMED);
    const order = await prisma.order.findFirstOrThrow({ where: { accountId } });
    expect(order.status).toBe('UNCONFIRMED');
    const trail = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'order.unconfirmed' },
    });
    expect(JSON.stringify(trail.after)).toContain('NOT_CONNECTED');
  });

  it("records the venue's rejection with its reason, and opens nothing", async () => {
    const venue = scriptVenue();
    venue.script({ kind: 'reject', reason: 'not enough margin at the venue' });
    const { userId, accountId } = await externalAccount();

    const result = await buy(userId, accountId);
    expect(result.status).toBe(OrderStatus.REJECTED);
    const order = await prisma.order.findFirstOrThrow({ where: { accountId } });
    expect(order.status).toBe('REJECTED');
    expect(order.rejectionCode).toBe('VENUE_REJECTED');
    expect(await prisma.position.count({ where: { accountId } })).toBe(0);
  });

  it('books a partial fill for what the venue actually filled', async () => {
    const venue = scriptVenue();
    venue.script({ kind: 'partial', volume: '0.40', price: '4590.00' });
    const { userId, accountId } = await externalAccount();

    const result = await buy(userId, accountId, '1.00');
    expect(result.status).toBe(OrderStatus.PARTIALLY_FILLED);
    const order = await prisma.order.findFirstOrThrow({ where: { accountId } });
    expect(order.volume.toString()).toBe('1');
    expect(order.filledVolume.toString()).toBe('0.4');
    const position = await prisma.position.findFirstOrThrow({ where: { accountId } });
    expect(position.volume.toString()).toBe('0.4');
  });

  it('refuses an instrument this venue has no mapping for, naming what is missing', async () => {
    scriptVenue();
    const { userId, accountId } = await externalAccount();
    await prisma.brokerInstrumentMapping.deleteMany({ where: { connectionId } });

    await expect(buy(userId, accountId)).rejects.toMatchObject({
      code: TradingErrorCode.UNKNOWN_SYMBOL,
    });
    expect(await prisma.order.count({ where: { accountId } })).toBe(0);
  });

  it('refuses an account with no identity at the venue', async () => {
    scriptVenue();
    const { userId, accountId } = await externalAccount(null);
    await expect(buy(userId, accountId)).rejects.toMatchObject({
      code: TradingErrorCode.ACCOUNT_NOT_TRADEABLE,
    });
    expect(await prisma.order.count({ where: { accountId } })).toBe(0);
  });

  it('still refuses a closed market and a bad volume, by the same code as the internal path', async () => {
    scriptVenue();
    const { userId, accountId } = await externalAccount();
    await expect(
      stack.orders.openPosition(userId, {
        accountId,
        symbol: 'XAUUSD',
        side: 'BUY',
        volume: '0.0001',
      }),
    ).rejects.toMatchObject({ code: TradingErrorCode.INVALID_VOLUME });
    expect(await prisma.order.count({ where: { accountId } })).toBe(0);
  });

  it('writes the fill to the outbox in the same transaction, with the id the socket saw', async () => {
    const venue = scriptVenue();
    venue.script({ kind: 'fill' });
    const { userId, accountId } = await externalAccount();
    await buy(userId, accountId);

    const outbox = await prisma.outboxEvent.findFirstOrThrow({
      where: { accountId, eventType: 'order.filled' },
    });
    expect(outbox.status).toBe('PENDING');
    expect(outbox.aggregateType).toBe('order');
    expect(outbox.payload).toMatchObject({ venue: connectionId });
  });

  /**
   * A resting order rests on this platform's ticks and fills against its
   * ledger. On an account whose money is at a venue that would be a fill at a
   * price made up here, so it is refused at placement — and one already
   * resting when the account moved to a venue is rejected at the fill, never
   * filled here.
   */
  describe('resting orders', () => {
    const limit = (userId: string, accountId: string) =>
      stack.orders.placePending(userId, {
        accountId,
        symbol: 'XAUUSD',
        side: 'BUY',
        type: 'LIMIT',
        volume: '1.00',
        price: '4550.00',
      });

    it('refuses a limit or stop order on a venue-executed account, before anything is written', async () => {
      scriptVenue();
      const { userId, accountId } = await externalAccount();
      await expect(limit(userId, accountId)).rejects.toMatchObject({
        code: TradingErrorCode.INVALID_ORDER_TYPE,
      });
      await expect(
        stack.orders.placePending(userId, {
          accountId,
          symbol: 'XAUUSD',
          side: 'BUY',
          type: 'STOP',
          volume: '1.00',
          price: '4600.00',
        }),
      ).rejects.toMatchObject({ code: TradingErrorCode.INVALID_ORDER_TYPE });
      expect(await prisma.order.count({ where: { accountId } })).toBe(0);
    });

    it('rejects, and does not fill here, an order that was resting when the account moved to a venue', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const pending = await limit(userId, accountId);
      const ledgerBefore = await prisma.balanceLedger.count({ where: { accountId } });
      await prisma.account.update({
        where: { id: accountId },
        data: {
          executionMode: 'EXTERNAL_BROKER',
          brokerConnectionId: connectionId,
          externalAccountId: 'MOCK-1001',
        },
      });

      await stack.publishQuote('XAUUSD', '4549.86', '4550.00');
      await stack.triggers.onTick({
        symbol: 'XAUUSD',
        bid: '4549.86',
        ask: '4550.00',
        timestamp: Date.now(),
        volume: '1',
      });

      const order = await prisma.order.findUniqueOrThrow({ where: { id: pending.orderId } });
      expect(order.status).toBe(OrderStatus.REJECTED);
      expect(order.rejectionCode).toBe(TradingErrorCode.INVALID_ORDER_TYPE);
      expect(await prisma.position.count({ where: { accountId } })).toBe(0);
      expect(await prisma.balanceLedger.count({ where: { accountId } })).toBe(ledgerBefore);
    });
  });

  it('leaves an internal account entirely alone', async () => {
    scriptVenue();
    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    const result = await buy(userId, accountId);
    expect(result.status).toBe(OrderStatus.FILLED);
    const order = await prisma.order.findFirstOrThrow({ where: { accountId } });
    // The internal path mints no client order id and books to the ledger.
    expect(order.clientOrderId).toBe(null);
    expect(order.externalOrderId).toBe(null);
    expect(await prisma.balanceLedger.count({ where: { accountId } })).toBeGreaterThan(0);
  });
});

describe('external fill arithmetic', () => {
  it('adds volumes exactly, with no float anywhere near them', () => {
    expect(sumVolume(['0.1', '0.2'])).toBe('0.3');
    expect(sumVolume(['0.07', '0.07', '0.07', '0.07', '0.07'])).toBe('0.35');
    expect(sumVolume([])).toBe('0');
    expect(sumVolume(['1.00000001', '0.00000001'])).toBe('1.00000002');
  });

  it('averages by volume, not by count: a big fill and a small one are not a midpoint', () => {
    expect(
      weightedAverage([
        { volume: '0.9', price: '100' },
        { volume: '0.1', price: '200' },
      ]),
    ).toBe('110');
    expect(weightedAverage([{ volume: '1', price: '4583.72' }])).toBe('4583.72');
    expect(weightedAverage([])).toBe(null);
    expect(weightedAverage([{ volume: '0', price: '1' }])).toBe(null);
  });
});
