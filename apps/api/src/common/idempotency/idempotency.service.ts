import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { DomainError, TradingErrorCode } from '@tp/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import type { Env } from '../../config/env.schema';
import { requireTenantId } from '@tp/tenancy';
import { noteIdempotencyClaim } from '../request-scope';

export type IdempotencyOutcome<T> =
  | { kind: 'fresh'; complete: (result: T) => Promise<void>; abandon: () => Promise<void> }
  | { kind: 'replayed'; result: T };

/** One intention, identified before anything is read or written for it. */
export interface IdempotencyTicket {
  readonly scope: string;
  readonly key: string;
  readonly requestHash: string;
  readonly expiresAt: Date;
}

/** What is stored under a key, whoever read it. */
export interface StoredClaim {
  readonly id: string;
  readonly status: string;
  readonly requestHash: string;
  readonly responseBody: unknown;
  readonly createdAt: Date;
}

/** What a stored claim means for a request that carries the same key. */
export type StoredAnswer<T> =
  | { kind: 'replayed'; result: T }
  /** Older than the takeover window with nothing committed: nobody will finish it. */
  | { kind: 'abandoned' };

/**
 * How long the answer to a change is only ever repeated. The same request within it is
 * a machine's retry, and must not undo what was asked in between; after it, somebody is
 * asking.
 */
const REPEATED_FOR_SECONDS = 10;

/**
 * That a position's levels, or a resting order, were changed again after the change
 * claim `k` records. That change is itself the first event from the claim on, so a
 * second one is what says so. A trailing stop's own steps leave no such event.
 */
export const changedAgain = {
  position: (id: string): Prisma.Sql => Prisma.sql`(
    SELECT count(*) FROM position_events e
     WHERE e.position_id = ${id}::uuid AND e.type = 'MODIFIED' AND e.created_at >= k.created_at
  ) > 1`,
  order: (id: string): Prisma.Sql => Prisma.sql`(
    SELECT count(*) FROM order_events e
     WHERE e.order_id = ${id}::uuid AND e.type = 'MODIFIED' AND e.created_at >= k.created_at
  ) > 1`,
};

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  /** The identity of one intention: whose it is, its key, and what it asked for. */
  ticket(scope: string, key: string, requestBody: unknown): IdempotencyTicket {
    return {
      scope,
      key,
      requestHash: createHash('sha256')
        .update(JSON.stringify(requestBody ?? null))
        .digest('hex'),
      expiresAt: new Date(
        Date.now() + this.config.getOrThrow('IDEMPOTENCY_KEY_TTL_SECONDS', { infer: true }) * 1000,
      ),
    };
  }

  /**
   * Runs an operation under a claim.
   *
   * A replayed key returns the stored result without touching the engine. A
   * failed attempt releases the key so the client can fix the request and
   * retry.
   *
   * This is the general form: claim, run, record — three writes around
   * whatever the operation does. An operation that is **one atomic statement**
   * does not need the first and the last: it writes the finished record inside
   * the same statement (`recorded`), so the effect and its answer are durable
   * together and there is no moment in between for a crash to land in. A
   * market order, a close and a stop move are written that way.
   *
   * `changed` is for an operation that sets something rather than adds to it: see
   * `outdated`.
   */
  async run<T>(
    ticket: IdempotencyTicket,
    operation: () => Promise<T>,
    changed?: Prisma.Sql,
  ): Promise<T> {
    const claim = await this.claimTicket<T>(ticket);
    if (claim.kind === 'replayed') {
      if (changed === undefined || !(await this.outdated(ticket, changed))) return claim.result;
      return this.run(ticket, operation);
    }
    try {
      const result = await operation();
      await claim.complete(result);
      return result;
    } catch (error) {
      await claim.abandon();
      throw error;
    }
  }

  /**
   * Claims an idempotency key, or returns the stored result of a previous
   * completed attempt.
   *
   * The claim is an INSERT against a unique `(scope, key)` index. That insert
   * either succeeds or raises P2002; there is no read-then-write window for two
   * concurrent retries to slip through. Checking for an existing row first and
   * inserting afterwards would reintroduce exactly the race this prevents.
   *
   * The claim commits on its own, deliberately outside the caller's
   * transaction: rolled back alongside a failed order, it would let a retry
   * execute again instead of being told what happened.
   */
  async claim<T>(scope: string, key: string, requestBody: unknown): Promise<IdempotencyOutcome<T>> {
    return this.claimTicket<T>(this.ticket(scope, key, requestBody));
  }

  private async claimTicket<T>(ticket: IdempotencyTicket): Promise<IdempotencyOutcome<T>> {
    const { scope, key, requestHash, expiresAt } = ticket;
    try {
      const claimed = await this.prisma.idempotencyKey.create({
        data: {
          tenantId: requireTenantId(),
          scope,
          key,
          requestHash,
          status: 'IN_PROGRESS',
          expiresAt,
        },
      });
      return this.fresh<T>(claimed.id);
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
        throw error;
      }
    }

    const existing = await this.find(ticket);
    if (existing === null) {
      // The row vanished between the failed insert and this read — another
      // attempt abandoned it. Treat it as a live conflict rather than guessing.
      throw new DomainError(
        TradingErrorCode.IDEMPOTENCY_KEY_CONFLICT,
        'A request with this Idempotency-Key is already being processed',
      );
    }

    const answer = this.answerFor<T>(ticket, existing);
    if (answer.kind === 'replayed') return answer;

    // Abandoned. Taken over atomically: the conditional update succeeds for
    // exactly one contender.
    const cutoff = this.takeoverCutoff();
    const taken = await this.prisma.idempotencyKey.updateMany({
      where: { id: existing.id, status: 'IN_PROGRESS', createdAt: { lt: cutoff } },
      data: { createdAt: new Date(), expiresAt },
    });
    if (taken.count === 1) {
      this.logger.warn(
        { scope, claimId: existing.id },
        'An idempotency claim abandoned by a crash was taken over by a retry',
      );
      return this.fresh<T>(existing.id);
    }
    throw inFlight(key);
  }

  /** What is stored under this key, or `null`. */
  async find(ticket: IdempotencyTicket): Promise<StoredClaim | null> {
    return this.prisma.idempotencyKey.findUnique({
      where: {
        tenantId_scope_key: {
          tenantId: requireTenantId(),
          scope: ticket.scope,
          key: ticket.key,
        },
      },
      select: { id: true, status: true, requestHash: true, responseBody: true, createdAt: true },
    });
  }

  /**
   * What a stored claim answers a request that carries its key: the stored
   * result, a refusal, or that the claim was abandoned and may be taken over.
   *
   * One definition for the general claim and for the statements that read the
   * key beside everything else they need.
   */
  answerFor<T>(ticket: IdempotencyTicket, existing: StoredClaim): StoredAnswer<T> {
    const { key } = ticket;
    if (existing.requestHash !== ticket.requestHash) {
      // Same key, different body. Serving the cached response would answer a
      // question the client did not ask.
      throw new DomainError(
        TradingErrorCode.IDEMPOTENCY_KEY_CONFLICT,
        'This Idempotency-Key was already used with a different request body',
        { key },
      );
    }

    if (existing.status === 'COMPLETED' && existing.responseBody !== null) {
      return { kind: 'replayed', result: existing.responseBody as T };
    }

    if (existing.status === 'COMMITTED') {
      /**
       * The effects exist — the transaction marked the claim as it committed —
       * but the result was never recorded, because the process died in the
       * few milliseconds between. Running the operation again would double it;
       * answering from a result that was never written is impossible. So the
       * client is told, in a code it can act on, to read the account.
       */
      throw new DomainError(
        TradingErrorCode.IDEMPOTENCY_RESULT_UNAVAILABLE,
        'This request was already applied, but its result was not recorded. Do not retry with a new key — read the account to see the effect.',
        { key },
      );
    }

    /**
     * IN_PROGRESS. Either another attempt is running now, or one died before
     * it committed anything — and the two are told apart by age. A live
     * request cannot outlast the takeover window (it is bounded by the
     * transaction budget many times over), so a claim older than that with
     * nothing committed is a claim nobody is going to finish, and the retry
     * takes it over.
     *
     * Without this, a crash before commit blocked every retry with the same key
     * for the key's whole lifetime — a day — and the client's only way forward
     * was a fresh key, which is the one thing the design asks them never to do.
     */
    if (existing.status === 'IN_PROGRESS' && existing.createdAt < this.takeoverCutoff()) {
      return { kind: 'abandoned' };
    }
    throw inFlight(key);
  }

  /**
   * Drops the stored answer to a change that has been changed again since, so the same
   * request is carried out rather than told "done" about a state that is gone.
   *
   * An order sent twice must be one order. A level set twice is the same level, and what
   * a repeated answer can get wrong is the present: a stop moved to 4500, to 4510 and
   * back to 4500 under a key made from what is asked — which is how every phone before
   * 2.1.0 makes them — was answered with the first "done", and stayed at 4510 under a
   * screen that said 4500.
   *
   * `changed` is a condition on the claim, `k` (`changedAgain`). One statement, so of
   * two who ask at once, one carries it out and the other is told it is done.
   */
  async outdated(ticket: IdempotencyTicket, changed: Prisma.Sql): Promise<boolean> {
    const dropped = await this.prisma.$executeRaw`
      DELETE FROM idempotency_keys k
       WHERE k.tenant_id = ${requireTenantId()}::uuid
         AND k.scope = ${ticket.scope}
         AND k.key = ${ticket.key}
         AND k.status = 'COMPLETED'
         AND k.created_at < now() - ${REPEATED_FOR_SECONDS}::int * interval '1 second'
         AND ${changed}`;
    return dropped === 1;
  }

  private takeoverCutoff(): Date {
    return new Date(
      Date.now() - this.config.getOrThrow('IDEMPOTENCY_TAKEOVER_AFTER_MS', { infer: true }),
    );
  }

  private fresh<T>(claimId: string): IdempotencyOutcome<T> {
    noteIdempotencyClaim(claimId);
    return {
      kind: 'fresh',
      complete: async (result: T) => {
        noteIdempotencyClaim(null);
        // From IN_PROGRESS or from COMMITTED — whichever the transaction left.
        // One statement: `updateMany` wraps itself in a transaction of its
        // own, three round trips on the path of every trading answer for a
        // single-row update that is atomic anyway. The tenant is named as the
        // scope extension would have named it.
        await this.prisma.$executeRaw`
          UPDATE idempotency_keys
             SET status = 'COMPLETED', response_code = 200,
                 response_body = ${JSON.stringify(result ?? null)}::jsonb
           WHERE id = ${claimId}::uuid
             AND tenant_id = ${requireTenantId()}::uuid
             AND status IN ('IN_PROGRESS', 'COMMITTED')
        `;
      },
      /**
       * A failed attempt releases the key so the client can correct and retry.
       * Keeping it would make a transient error permanent for that key.
       *
       * Only while nothing committed. A claim the transaction already marked
       * COMMITTED is *kept*: its effects are real, and deleting the row would
       * let a retry apply them again. Whatever failed after the commit — the
       * event publish, the audit row — did not un-happen the fill.
       */
      abandon: async () => {
        noteIdempotencyClaim(null);
        await this.prisma.idempotencyKey
          .deleteMany({ where: { id: claimId, status: 'IN_PROGRESS' } })
          .catch(() => undefined);
      },
    };
  }

  /** Removes expired records. Called by the worker's sweep job. */
  async sweepExpired(now: Date = new Date()): Promise<number> {
    const result = await this.prisma.idempotencyKey.deleteMany({
      where: { expiresAt: { lt: now } },
    });
    if (result.count > 0) this.logger.log(`Swept ${result.count} expired idempotency key(s)`);
    return result.count;
  }
}

function inFlight(key: string): DomainError {
  return new DomainError(
    TradingErrorCode.IDEMPOTENCY_KEY_CONFLICT,
    'A request with this Idempotency-Key is still in flight',
    { key },
  );
}

/**
 * The finished record of an intention, as a CTE of the statement that carries
 * it out.
 *
 * `from` is the CTE whose row means "the effect happened"; no row, no record.
 * `response` is the answer as SQL, so a figure only the statement knows — the
 * balance it left behind — can go into the stored answer too.
 *
 * It does not say `ON CONFLICT DO NOTHING`, on purpose. A second attempt with
 * the same key must not apply the effect and skip the record: the unique index
 * raises, the whole statement is undone with it, and `isKeyTaken` tells the
 * caller to answer from the record the first attempt left.
 */
export function recorded(input: {
  readonly ticket: IdempotencyTicket;
  readonly tenantId: string;
  readonly response: Prisma.Sql;
  readonly from: Prisma.Sql;
}): Prisma.Sql {
  const { ticket } = input;
  return Prisma.sql`
    recorded AS (
      INSERT INTO idempotency_keys (
        id, tenant_id, scope, key, request_hash, status, response_code, response_body,
        created_at, expires_at
      )
      SELECT ${randomUUID()}::uuid, ${input.tenantId}::uuid, ${ticket.scope}, ${ticket.key},
             ${ticket.requestHash}, 'COMPLETED', 200, ${input.response},
             now(), ${ticket.expiresAt.toISOString()}::timestamptz
        FROM ${input.from}
    )`;
}

/**
 * The claim this request is already running under, marked COMMITTED by the
 * statement that applies its effect — what `PrismaService.$transaction` does
 * for a transaction, for an effect that is a single statement.
 */
export function markedCommitted(input: {
  readonly claimId: string;
  readonly tenantId: string;
  readonly from: Prisma.Sql;
}): Prisma.Sql {
  return Prisma.sql`
    marked AS (
      UPDATE idempotency_keys k
         SET status = 'COMMITTED'
        FROM ${input.from}
       WHERE k.id = ${input.claimId}::uuid
         AND k.tenant_id = ${input.tenantId}::uuid
         AND k.status = 'IN_PROGRESS'
    )`;
}

/** Thrown by work that looked, and found its key already recorded by another attempt. */
export class KeyTaken extends Error {
  constructor() {
    super('Another attempt with this idempotency key has already finished');
    this.name = 'KeyTaken';
  }
}

/**
 * Whether work was undone because its key had been recorded by another attempt
 * in the meantime. Nothing this attempt wrote exists.
 */
export function isKeyTaken(error: unknown): boolean {
  if (error instanceof KeyTaken) return true;
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const text = `${error.message} ${JSON.stringify(error.meta ?? {})}`;
  return text.includes('23505') && /idempotency_keys|\(tenant_id, scope, key\)/.test(text);
}
