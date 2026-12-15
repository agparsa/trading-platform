import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { DomainEvent } from '@tp/shared-types';
import { requireTenantId } from '@tp/tenancy';
import { currentRequestScope } from '../common/request-scope';
import { aggregateOf } from '../realtime/events.service';

/**
 * The transactional outbox.
 *
 * A row here is written **in the same transaction as the change it
 * describes**, so a subscriber is told about a fill if and only if the fill
 * committed. The two alternatives both lose: publishing inside the
 * transaction announces a fill a rollback is about to erase, and publishing
 * after it loses the announcement if the process dies in between — which is
 * exactly the window an order fill sits in.
 *
 * ## It does not replace the socket
 *
 * `EventsService` still publishes immediately after the commit, because a
 * trader watching their position should not wait for a relay. The outbox is
 * the *durable* copy: it is what a webhook (phase 12) is delivered from and
 * what answers "did that event ever go out". Both carry the same `eventId`,
 * minted here, so one occurrence has one id however many ways it travels.
 *
 * ## What it is not
 *
 * Not a queue. There is no consumer inside this transaction and no ordering
 * promise beyond `occurredAt`; the relay reads by status. And nothing here
 * decides anything — an outbox row is a record of something that already
 * happened.
 */
/** An outbox row's values, decided exactly as `OutboxService.record` decides them. */
export interface OutboxRow {
  readonly eventId: string;
  readonly eventType: DomainEvent;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly accountId: string;
  readonly actorId: string | null;
  readonly correlationId: string | null;
  readonly payload: Record<string, unknown>;
}

/**
 * The row `record` would write, without writing it — for a caller that writes
 * several rows in one statement and must not decide the ids or the aggregate
 * differently from everyone else.
 */
export function outboxRow(
  event: DomainEvent,
  accountId: string,
  data: Record<string, unknown>,
): OutboxRow {
  const aggregate = aggregateOf(event, accountId, data);
  const request = currentRequestScope();
  return {
    eventId: randomUUID(),
    eventType: event,
    aggregateType: aggregate.type,
    aggregateId: aggregate.id,
    accountId,
    actorId: request?.actorId ?? null,
    correlationId: request?.requestId ?? null,
    payload: data,
  };
}

@Injectable()
export class OutboxService {
  /**
   * Record an event about to be published. Returns the id it will carry, so
   * the caller can hand the same one to `EventsService.publish` after the
   * commit and a subscriber sees one occurrence, not two.
   */
  record(
    tx: Prisma.TransactionClient,
    event: DomainEvent,
    accountId: string,
    data: Record<string, unknown>,
  ): Promise<{ eventId: string }> {
    const row = outboxRow(event, accountId, data);
    return tx.outboxEvent
      .create({
        data: {
          tenantId: requireTenantId(),
          eventId: row.eventId,
          eventType: row.eventType,
          aggregateType: row.aggregateType,
          aggregateId: row.aggregateId,
          accountId: row.accountId,
          actorId: row.actorId,
          correlationId: row.correlationId,
          causationId: null,
          payload: row.payload as Prisma.InputJsonValue,
        },
        select: { eventId: true },
      })
      .then((row) => ({ eventId: row.eventId }));
  }
}
