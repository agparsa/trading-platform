import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { Money } from '@tp/financial-core';
import { LedgerService } from '../../src/accounts/ledger.service';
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

/**
 * An order, a close and a stop move are each one read and one statement.
 *
 * What that must not cost: a key that means one thing however often it is
 * sent, a margin check that cannot be overtaken, and books that balance. Each
 * case here arranges the interleaving the shape makes possible and the old,
 * step-by-step shape did not.
 */
suite('Trading commands as one statement (integration)', () => {
  let prisma: PrismaClient;
  /** A second connection, for being in the middle of something. */
  let other: PrismaClient;
  let stack: TradingStack;
  const ledger = new LedgerService();

  beforeAll(async () => {
    prisma = createTestClient();
    other = createTestClient();
    await Promise.all([prisma.$connect(), other.$connect()]);
  });
  afterAll(async () => {
    await Promise.all([prisma.$disconnect(), other.$disconnect()]);
  });
  beforeEach(async () => {
    await resetDatabase(prisma);
    await prisma.marketSession.deleteMany();
    await prisma.symbolSpec.deleteMany();
    await prisma.symbol.deleteMany();
    await seedTradingSymbols(prisma);
    const symbol = await prisma.symbol.findUniqueOrThrow({ where: { code: 'XAUUSD' } });
    await prisma.symbolSpec.update({
      where: { symbolId: symbol.id },
      data: { commissionPerLot: '7' },
    });
    stack = await buildTradingStack(prisma);
    await stack.publishQuote('XAUUSD', BID, ASK);
  });

  const order = (accountId: string, volume = '1.00') => ({
    accountId,
    symbol: 'XAUUSD',
    side: 'BUY' as const,
    volume,
  });
  const ticket = (scope: string, key: string, body: unknown) =>
    stack.idempotency.ticket(scope, key, body);

  /** One attempt at an order under a key, as the controller makes it. */
  const submit = async (userId: string, accountId: string, key: string, volume = '1.00') => {
    const request = order(accountId, volume);
    const { result, after } = await stack.orders.submitMarket(
      userId,
      request,
      ticket(`orders:${userId}`, key, request),
    );
    await after;
    return result;
  };
  const close = async (userId: string, id: string, key: string, volume: string | null = null) => {
    const { result, after } = await stack.positions.submitClose(
      userId,
      id,
      volume,
      ticket(`close:${userId}`, key, { id, volume }),
    );
    await after;
    return result;
  };

  const books = async (accountId: string) => {
    const replay = await prisma.$transaction((tx) => ledger.replayBalance(tx, accountId));
    expect(replay.matches).toBe(true);
    // Every line's running balance follows from the one before it.
    const lines = await prisma.balanceLedger.findMany({
      where: { accountId },
      orderBy: { createdAt: 'asc' },
    });
    for (let i = 1; i < lines.length; i += 1) {
      expect(
        lines[i - 1]!.balanceAfter.plus(lines[i]!.amount).toString(),
        `line ${i}: ${lines[i]!.description}`,
      ).toBe(lines[i]!.balanceAfter.toString());
    }
    return lines;
  };

  describe('a key', () => {
    it('is recorded with the fill, answer included, and answers a retry with the same order', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const first = await submit(userId, accountId, 'k1');

      const row = await prisma.idempotencyKey.findFirstOrThrow({ where: { key: 'k1' } });
      expect(row).toMatchObject({ status: 'COMPLETED', responseCode: 200 });

      expect(await submit(userId, accountId, 'k1')).toEqual(first);
      expect(await prisma.position.count({ where: { accountId } })).toBe(1);
      // The answer describes the position as stored, whichever attempt gives it.
      const listed = await stack.positions.list(userId, accountId, false, 10);
      expect(first.position).toMatchObject({
        id: listed[0]!.id,
        openedAt: listed[0]!.openedAt,
        margin: listed[0]!.margin,
        commission: '7',
      });
      expect(first.executedAt).toBe(first.position!.openedAt);
    });

    it('still answers with the order when the order has used up the margin a second one would need', async () => {
      // One lot fits, two do not: evaluated again, the retry would be refused.
      const { userId, accountId } = await createAccount(prisma, { balance: '5000' });
      const first = await submit(userId, accountId, 'spent');
      await expect(submit(userId, accountId, 'another')).rejects.toMatchObject({
        code: 'INSUFFICIENT_MARGIN',
      });
      expect(await submit(userId, accountId, 'spent')).toEqual(first);
    });

    it('sent several times at once fills once, and every one is given that fill', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '5000' });
      const answers = await Promise.all(
        Array.from({ length: 6 }, () => submit(userId, accountId, 'burst')),
      );
      expect(new Set(answers.map((answer) => answer.orderId)).size).toBe(1);
      expect(await prisma.position.count({ where: { accountId } })).toBe(1);
      expect(await prisma.balanceLedger.count({ where: { accountId, type: 'COMMISSION' } })).toBe(
        1,
      );
      await books(accountId);
    });

    it('refuses a different order under the same key, and leaves nothing behind for a refused one', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '5000' });
      await expect(submit(userId, accountId, 'big', '50.00')).rejects.toMatchObject({
        code: 'INSUFFICIENT_MARGIN',
      });
      expect(await prisma.idempotencyKey.count({ where: { key: 'big' } })).toBe(0);
      // So the trader can correct it and send it again under the same key.
      await submit(userId, accountId, 'big', '0.10');
      await expect(submit(userId, accountId, 'big', '0.20')).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
      });
    });

    it('left in progress by an attempt that died is taken over', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const request = order(accountId);
      const { requestHash } = ticket(`orders:${userId}`, 'dead', request);
      const claim = (age: number) =>
        prisma.idempotencyKey.create({
          data: {
            tenantId: DEFAULT_TENANT_ID,
            scope: `orders:${userId}`,
            key: 'dead',
            requestHash,
            status: 'IN_PROGRESS',
            createdAt: new Date(Date.now() - age),
            expiresAt: new Date(Date.now() + 60_000),
          },
        });
      await claim(0);
      await expect(submit(userId, accountId, 'dead')).rejects.toMatchObject({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
      });
      await prisma.idempotencyKey.deleteMany();
      await claim(5 * 60_000);
      const answer = await submit(userId, accountId, 'dead');
      expect(answer.status).toBe('FILLED');
      expect(await submit(userId, accountId, 'dead')).toMatchObject({ orderId: answer.orderId });
      expect(await prisma.position.count({ where: { accountId } })).toBe(1);
    });

    it('answers a repeated close with the balance that close left, not today’s', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const opened = await submit(userId, accountId, 'o1');
      await stack.publishQuote('XAUUSD', '4600.00', '4600.14');
      const first = await close(userId, opened.positionId!, 'c1');
      // 100,000 − 7 to open + 1,628 made − 7 to close.
      expect(first).toMatchObject({ grossPnl: '1628.00', balanceAfter: '101614.00' });

      await submit(userId, accountId, 'o2');
      expect(await close(userId, opened.positionId!, 'c1')).toEqual(first);
      expect(await prisma.trade.count({ where: { accountId } })).toBe(1);
      await books(accountId);
    });

    it('sent several times at once closes once, and every one is given that close', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const opened = await submit(userId, accountId, 'o1');
      const answers = await Promise.all(
        Array.from({ length: 6 }, () => close(userId, opened.positionId!, 'burst')),
      );
      for (const answer of answers) expect(answer).toEqual(answers[0]);
      expect(await prisma.trade.count({ where: { accountId } })).toBe(1);
      await books(accountId);
    });

    it('covers a change of levels', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const opened = await submit(userId, accountId, 'o1');
      const move = () =>
        stack.positions.submitModify(
          userId,
          { positionId: opened.positionId!, stopLoss: '4500' },
          ticket(`modify:${userId}`, 'm1', { stopLoss: '4500' }),
        );
      const first = await move();
      await first.after;
      expect((await move()).result).toEqual(first.result);
      expect(
        await prisma.positionEvent.count({
          where: { positionId: opened.positionId!, type: 'MODIFIED' },
        }),
      ).toBe(1);
    });

    /**
     * What every phone before 2.1.0 does: the key is made from what is asked, so a stop
     * moved to 4500, to 4510 and back to 4500 asks the first question twice.
     */
    describe('made from what is asked', () => {
      const position = async () => {
        const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
        const { positionId } = await submit(userId, accountId, 'o1');
        const id = positionId!;
        return {
          move: async (stopLoss: string) => {
            const { result, after } = await stack.positions.submitModify(
              userId,
              { positionId: id, stopLoss },
              ticket(`modify:${userId}`, `levels:${stopLoss}`, { id, stopLoss }),
            );
            await after;
            return result.stopLoss;
          },
          stop: async () =>
            (await prisma.position.findUniqueOrThrow({ where: { id } })).stopLoss?.toString(),
          moves: () => prisma.positionEvent.count({ where: { positionId: id, type: 'MODIFIED' } }),
        };
      };
      /** As if the answers so far were a minute old: longer than any machine retries. */
      const aMinuteLater = () =>
        prisma.$executeRaw`UPDATE idempotency_keys SET created_at = created_at - interval '1 minute'`;

      it('moves a stop back to where it was earlier', async () => {
        const { move, stop, moves } = await position();
        await move('4500');
        await move('4510');
        await aMinuteLater();
        expect(await move('4500')).toBe('4500');
        expect(await stop()).toBe('4500');
        expect(await moves()).toBe(3);
        // And its answer is on record again.
        expect(await move('4500')).toBe('4500');
        expect(await moves()).toBe(3);
      });

      it('takes the same request straight after for a retry, which undoes nothing', async () => {
        const { move, stop, moves } = await position();
        await move('4500');
        await move('4510');
        expect(await move('4500')).toBe('4500');
        expect(await stop()).toBe('4510');
        expect(await moves()).toBe(2);
      });

      it('repeats the answer, however old, while nothing has changed since', async () => {
        const { move, moves } = await position();
        await move('4500');
        await aMinuteLater();
        expect(await move('4500')).toBe('4500');
        expect(await moves()).toBe(1);
      });

      it('asked for several times at once, moves it once', async () => {
        const { move, stop, moves } = await position();
        await move('4500');
        await move('4510');
        await aMinuteLater();
        const answers = await Promise.all(Array.from({ length: 6 }, () => move('4500')));
        expect(new Set(answers)).toEqual(new Set(['4500']));
        expect(await stop()).toBe('4500');
        expect(await moves()).toBe(3);
      });
    });
  });

  describe('the margin check', () => {
    /** Something else trades on the account after this order was evaluated. */
    const afterEvaluating = (interfere: () => Promise<unknown>) => {
      const real = stack.accountState.valuationOf.bind(stack.accountState);
      return vi.spyOn(stack.accountState, 'valuationOf').mockImplementationOnce(async (...args) => {
        const valuation = await real(...args);
        await interfere();
        return valuation;
      });
    };

    it('is made again when another order spent the margin after it was made', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '5000' });
      const spy = afterEvaluating(() => submit(userId, accountId, 'first'));
      await expect(submit(userId, accountId, 'second')).rejects.toMatchObject({
        code: 'INSUFFICIENT_MARGIN',
      });
      spy.mockRestore();
      expect(await prisma.position.count({ where: { accountId } })).toBe(1);
      expect(await prisma.idempotencyKey.count({ where: { key: 'second' } })).toBe(0);
      await books(accountId);
    });

    it('is made again when the other order cost nothing, and still counts it', async () => {
      const symbol = await prisma.symbol.findUniqueOrThrow({ where: { code: 'XAUUSD' } });
      await prisma.symbolSpec.update({
        where: { symbolId: symbol.id },
        data: { commissionPerLot: '0' },
      });
      await stack.symbols.reload();
      // No commission, so no ledger line and no change of balance: only the
      // account's version says that a position was opened.
      const { userId, accountId } = await createAccount(prisma, { balance: '5000' });
      const spy = afterEvaluating(() => submit(userId, accountId, 'first'));
      await expect(submit(userId, accountId, 'second')).rejects.toMatchObject({
        code: 'INSUFFICIENT_MARGIN',
      });
      spy.mockRestore();
      expect(await prisma.position.count({ where: { accountId } })).toBe(1);
    });

    it('is made again, and passes, when what happened in between leaves room', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const spy = afterEvaluating(() => submit(userId, accountId, 'first'));
      const second = await submit(userId, accountId, 'second');
      spy.mockRestore();
      expect(second.status).toBe('FILLED');
      expect(await prisma.position.count({ where: { accountId } })).toBe(2);
      expect((await submit(userId, accountId, 'second')).orderId).toBe(second.orderId);
      await books(accountId);
    });

    it('holds for an account hammered from every side', async () => {
      // Room for three lots at once and no more.
      const { userId, accountId } = await createAccount(prisma, { balance: '15000' });
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, (_, i) => submit(userId, accountId, `h${i}`)),
      );
      const filled = results.filter((result) => result.status === 'fulfilled').length;
      for (const result of results) {
        if (result.status === 'rejected') {
          expect(result.reason).toMatchObject({ code: 'INSUFFICIENT_MARGIN' });
        }
      }
      expect(filled).toBe(3);
      expect(await prisma.position.count({ where: { accountId } })).toBe(3);
      const { state } = await stack.accountState.valuate(accountId);
      expect(state.freeMargin.isNegative()).toBe(false);
      await books(accountId);
    });
  });

  /**
   * A statement that waits for a row lock and finds the row changed goes back
   * to the row, not to the start: PostgreSQL re-checks the conditions against
   * the new version. These hold the lock from another connection, change the
   * row under it, and let go — the one path where a statement like this could
   * act on what it saw before it waited.
   */
  describe('waiting for a lock', () => {
    const held = async (
      accountId: string,
      change: (tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]) => Promise<unknown>,
      meanwhile: () => Promise<unknown>,
    ) => {
      let release!: () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      let ready!: () => void;
      const locked = new Promise<void>((resolve) => {
        ready = resolve;
      });
      const holder = other.$transaction(async (tx) => {
        await ledger.lockAccount(tx, accountId);
        await change(tx);
        ready();
        await released;
      });
      await locked;
      const outcome = meanwhile().then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      // Long enough for the statement to have reached the lock and be waiting.
      await new Promise((resolve) => setTimeout(resolve, 150));
      release();
      await holder;
      return outcome;
    };

    it('posts a close on top of what changed the balance while it waited', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const opened = await submit(userId, accountId, 'o1');
      const outcome = await held(
        accountId,
        (tx) =>
          ledger.post(tx, {
            accountId,
            type: 'DEPOSIT',
            amount: moneyOf('500'),
            description: 'while a close waited',
          }),
        () => close(userId, opened.positionId!, 'c1'),
      );
      // 100,000 − 7 + 500 − 14 (one lot bought at the ask, sold at the bid) − 7.
      expect(outcome).toMatchObject({ value: { balanceAfter: '100472.00' } });
      await books(accountId);
    });

    it('works a close out again when the night’s swap was charged while it waited', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const opened = await submit(userId, accountId, 'o1');
      const outcome = await held(
        accountId,
        async (tx) => {
          await ledger.post(tx, {
            accountId,
            type: 'SWAP',
            amount: moneyOf('-12.50'),
            referenceType: 'Position',
            referenceId: opened.positionId!,
          });
          await tx.position.update({
            where: { id: opened.positionId! },
            data: { swap: { increment: '-12.50' } },
          });
        },
        () => close(userId, opened.positionId!, 'c1'),
      );
      // The trade carries the swap; the balance was charged it once, that night.
      expect(outcome).toMatchObject({
        value: { swap: '-12.50', netPnl: '-40.50', balanceAfter: '99959.50' },
      });
      await books(accountId);
    });

    it('judges an order again when the money went while it waited', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '5000' });
      const outcome = await held(
        accountId,
        (tx) => ledger.post(tx, { accountId, type: 'WITHDRAWAL', amount: moneyOf('-4000') }),
        () => submit(userId, accountId, 'o1'),
      );
      expect(outcome).toMatchObject({ error: { code: 'INSUFFICIENT_MARGIN' } });
      expect(await prisma.position.count({ where: { accountId } })).toBe(0);
      await books(accountId);
    });

    it('refuses a close that waited behind the one that closed it', async () => {
      const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
      const opened = await submit(userId, accountId, 'o1');
      const outcome = await held(
        accountId,
        (tx) =>
          tx.position.update({
            where: { id: opened.positionId! },
            data: { status: 'CLOSED', volume: '0', closedAt: new Date() },
          }),
        () => close(userId, opened.positionId!, 'c1'),
      );
      expect(outcome).toMatchObject({ error: { code: 'POSITION_ALREADY_CLOSING' } });
      expect(await prisma.trade.count({ where: { accountId } })).toBe(0);
      expect(await prisma.idempotencyKey.count({ where: { key: 'c1' } })).toBe(0);
      await books(accountId);
    });
  });

  it('answers before the paperwork, and the paperwork is still done', async () => {
    const { userId, accountId } = await createAccount(prisma, { balance: '100000' });
    const { result, after } = await stack.orders.submitMarket(userId, order(accountId));
    // Committed already, whatever the paperwork does.
    expect(await prisma.position.count({ where: { id: result.positionId! } })).toBe(1);
    await after;
    expect(
      await prisma.auditLog.count({
        where: { action: 'ORDER_CREATE', resourceId: result.orderId, actorId: userId },
      }),
    ).toBe(1);
  });
});

function moneyOf(amount: string): Money {
  return Money.of(amount, 'USD');
}
