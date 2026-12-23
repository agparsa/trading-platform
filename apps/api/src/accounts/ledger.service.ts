import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma, type LedgerEntryType } from '@prisma/client';
import { Money, toDecimal } from '@tp/financial-core';
import { DomainError, TradingErrorCode } from '@tp/shared-types';
import { requireTenantId } from '@tp/tenancy';

export interface LedgerPosting {
  readonly accountId: string;
  readonly type: LedgerEntryType;
  /** Signed: positive credits the account, negative debits it. */
  readonly amount: Money;
  readonly referenceType?: string;
  readonly referenceId?: string;
  /**
   * Makes the posting safe to retry. Unique **within the firm**, not across
   * the platform: two firms retrying their own `payout-42` must both succeed.
   */
  readonly idempotencyKey?: string;
  readonly description?: string;
  /** Set on an ADJUSTMENT that reverses an earlier entry. */
  readonly compensatesId?: string;
}

export interface LedgerResult {
  readonly entryId: string;
  readonly balanceAfter: Money;
}

/** One entry of a posting made inside a larger statement; see `LedgerService.statement`. */
export type StatementEntry = Omit<LedgerPosting, 'accountId' | 'compensatesId'>;

export interface StatementPosting {
  readonly accountId: string;
  readonly tenantId: string;
  readonly currency: string;
  /** In the order they happened; `balance_after` runs down the list. May be empty. */
  readonly entries: readonly StatementEntry[];
  /**
   * Post only if the account is still at this version. Nothing is written
   * otherwise, by this or by anything in the statement that reads from `moved`.
   */
  readonly expectedVersion?: number;
  /** A CTE with an `account_id`, whose row means the reason for this posting holds. */
  readonly after?: Prisma.Sql;
}

/**
 * The only writer of account balances.
 *
 * Nothing else in the platform may update `accounts.balance`. Every change is an
 * append-only ledger entry, and the account row is a cache of the latest
 * `balanceAfter` maintained inside the same transaction.
 *
 * Every method requires a caller-supplied transaction client. A balance change
 * is never the only thing happening — it accompanies an order, an execution, a
 * position close — and all of it commits together or none of it does.
 */
@Injectable()
export class LedgerService {
  /**
   * Append one entry.
   *
   * The account row is locked `FOR UPDATE` before the balance is read. Without
   * the lock, two concurrent postings would both read the same starting balance
   * and the second would overwrite the first — the classic lost update, and in
   * this table it means money that silently never existed.
   */
  /**
   * Take the account's write lock before anything else in a transaction.
   *
   * This is a lock-ordering fix, and it exists because of a real deadlock.
   *
   * Inserting an order or a position takes a `FOR KEY SHARE` lock on the parent
   * account row — PostgreSQL does that automatically for a foreign key. `post`
   * then wants `FOR UPDATE` on the same row. Two concurrent orders on one
   * account therefore each hold a share lock and each wait for the other's
   * exclusive lock: a cycle, which PostgreSQL breaks by killing one of them with
   * `40P01 deadlock detected`.
   *
   * A load test found it — eight of ten simultaneous orders on one account
   * failed, and the trader was told "an unexpected error occurred". Two quick
   * clicks could have done the same.
   *
   * The cure is to acquire the strongest lock first, before any insert that
   * references the account. A second transaction then blocks here, at the top,
   * holding nothing — so there is no cycle to detect. Call this as the first
   * statement of any transaction that will end up posting to the ledger.
   */
  async lockAccount(tx: Prisma.TransactionClient, accountId: string): Promise<void> {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new DomainError(TradingErrorCode.RESOURCE_NOT_FOUND, 'Account not found', {
        accountId,
      });
    }
  }

  async post(tx: Prisma.TransactionClient, posting: LedgerPosting): Promise<LedgerResult> {
    if (posting.idempotencyKey !== undefined) {
      /**
       * The tenant is named, because the key is only unique within one.
       *
       * It used to be a bare `findUnique({ idempotencyKey })` against a global
       * unique index. The read was narrowed by the tenancy extension and so was
       * safe, but the *constraint* was not — a unique index is enforced across
       * rows that row-level security hides — so a firm whose caller happened to
       * choose a key another firm had used was refused the posting with a raw
       * constraint violation, for a row it could not see and could not explain.
       */
      const existing = await tx.balanceLedger.findUnique({
        where: {
          tenantId_idempotencyKey: {
            tenantId: requireTenantId(),
            idempotencyKey: posting.idempotencyKey,
          },
        },
      });
      if (existing !== null) {
        // Already posted. Return the original result rather than double-crediting.
        return {
          entryId: existing.id,
          balanceAfter: Money.of(existing.balanceAfter.toString(), existing.currency),
        };
      }
    }

    const locked = await tx.$queryRaw<Array<{ id: string; balance: string; currency: string }>>`
      SELECT id, balance::text AS balance, currency
      FROM accounts
      WHERE id = ${posting.accountId}::uuid
      FOR UPDATE
    `;
    const account = locked[0];
    if (account === undefined) {
      throw new DomainError(TradingErrorCode.RESOURCE_NOT_FOUND, 'Account not found', {
        accountId: posting.accountId,
      });
    }

    if (posting.amount.currency !== account.currency) {
      throw new DomainError(
        TradingErrorCode.VALIDATION_FAILED,
        `Cannot post a ${posting.amount.currency} entry to a ${account.currency} account`,
        { entryCurrency: posting.amount.currency, accountCurrency: account.currency },
      );
    }

    /**
     * Round once, then apply what was rounded.
     *
     * The obvious spelling — store `amount.round()` and separately compute
     * `(before + amount).round()` — rounds twice, independently, and the two
     * results disagree whenever the posting does not land on a cent. A
     * commission of 0.175 was written to the row as 0.18 while the balance
     * moved by 0.17, and every account that had ever paid a fractional
     * commission drifted a cent per trade. Nothing would have caught it except
     * the reconciliation job, reporting drift with no cause to point at.
     *
     * The ledger is the source of truth, so the ledger's number is the one
     * that gets applied. `before` is itself a previously-stored balance and is
     * therefore already at ledger precision, so the sum needs no second
     * rounding — and must not get one, or this reintroduces the same gap.
     */
    const amount = posting.amount.round();
    const before = Money.of(account.balance, account.currency);
    const after = before.plus(amount);

    const entry = await tx.balanceLedger.create({
      data: {
        tenantId: requireTenantId(),
        accountId: posting.accountId,
        type: posting.type,
        amount: amount.toString(),
        balanceAfter: after.toString(),
        currency: account.currency,
        referenceType: posting.referenceType ?? null,
        referenceId: posting.referenceId ?? null,
        compensatesId: posting.compensatesId ?? null,
        idempotencyKey: posting.idempotencyKey ?? null,
        description: posting.description ?? null,
      },
    });

    await tx.account.update({
      where: { id: posting.accountId },
      data: { balance: after.toString(), version: { increment: 1 } },
    });

    return { entryId: entry.id, balanceAfter: after };
  }

  /**
   * The same posting, as two CTEs of a statement that does more than post.
   *
   * `moved` changes the balance and yields one row — or none, when the guard
   * does not hold — and everything else in the statement selects from it, so
   * the fill, its events and its ledger lines exist exactly when the money
   * moved. `posted` writes the entries.
   *
   * What `post` does in four round trips, with the same rules:
   *
   *  - **Round once, then apply what was rounded.** The amounts are rounded
   *    here; the database adds those, exactly, in `numeric`.
   *  - **`balance_after` is the running balance.** The statement knows the
   *    final one, so each line is that less what the lines after it still do.
   *  - **The currency must match**, or nothing is written at all.
   *
   * There is no idempotency read. An entry's key is unique within the firm
   * at the database, so posting one twice undoes the whole statement — the
   * fill with it — rather than returning the first entry; the callers build
   * their keys from ids they have just minted.
   *
   * `moved.at` is the moment the row was this statement's to change, which is
   * after any wait for it. `now()` is the moment the statement *began*: of two
   * that met at one account, the one that waited would be dated before the one
   * it waited for, and the account's history would list a running balance that
   * jumps back and forth.
   *
   * The version always moves, even for an empty posting: it is what the next
   * order's optimistic check reads, and "a position was opened" changes what
   * the account may do next whether or not it cost anything.
   */
  statement(posting: StatementPosting): { moved: Prisma.Sql; posted: Prisma.Sql | null } {
    const { accountId, tenantId, currency, entries, expectedVersion, after } = posting;
    const amounts = entries.map((entry) => {
      if (entry.amount.currency !== currency) {
        throw new DomainError(
          TradingErrorCode.VALIDATION_FAILED,
          `Cannot post a ${entry.amount.currency} entry to a ${currency} account`,
          { entryCurrency: entry.amount.currency, accountCurrency: currency },
        );
      }
      return entry.amount.round();
    });
    const net = Money.sum(amounts, currency);

    const moved = Prisma.sql`
      moved AS (
        UPDATE accounts a
           SET balance = a.balance + ${net.toString()}::numeric,
               version = a.version + 1,
               updated_at = now()
          ${after === undefined ? Prisma.empty : Prisma.sql`FROM ${after} reason`}
         WHERE a.id = ${accountId}::uuid
           AND a.tenant_id = ${tenantId}::uuid
           AND a.currency = ${currency}
           ${after === undefined ? Prisma.empty : Prisma.sql`AND a.id = reason.account_id`}
           ${expectedVersion === undefined ? Prisma.empty : Prisma.sql`AND a.version = ${expectedVersion}`}
        RETURNING a.id, a.balance, a.currency, clock_timestamp() AS at
      )`;
    if (entries.length === 0) return { moved, posted: null };

    let stillToCome = net;
    const lines = entries.map((entry, nth) => {
      stillToCome = stillToCome.minus(amounts[nth]!);
      return Prisma.sql`(
        ${randomUUID()}::uuid, ${entry.type}::"LedgerEntryType", ${amounts[nth]!.toString()}::numeric,
        ${stillToCome.toString()}::numeric, ${entry.referenceType ?? null}::text,
        ${entry.referenceId ?? null}::uuid, ${entry.idempotencyKey ?? null}::text,
        ${entry.description ?? null}::text, ${nth}::int)`;
    });
    const posted = Prisma.sql`
      posted AS (
        INSERT INTO balance_ledger (
          id, tenant_id, account_id, type, amount, balance_after, currency, reference_type,
          reference_id, idempotency_key, description, created_at
        )
        SELECT line.id, ${tenantId}::uuid, moved.id, line.type, line.amount,
               moved.balance - line.still_to_come, moved.currency, line.reference_type,
               line.reference_id, line.idempotency_key, line.description,
               -- A microsecond apart, so a statement lists them in the order they happened.
               moved.at + line.nth * interval '1 microsecond'
          FROM moved
         CROSS JOIN (VALUES ${Prisma.join(lines)})
           AS line (id, type, amount, still_to_come, reference_type, reference_id,
                    idempotency_key, description, nth)
      )`;
    return { moved, posted };
  }

  /**
   * Reverse an earlier entry with a compensating one.
   *
   * The original row is never touched. "Correcting" history in a financial
   * ledger destroys the very record an auditor needs.
   */
  async compensate(
    tx: Prisma.TransactionClient,
    entryId: string,
    reason: string,
  ): Promise<LedgerResult> {
    const original = await tx.balanceLedger.findUnique({ where: { id: entryId } });
    if (original === null) {
      throw new DomainError(TradingErrorCode.RESOURCE_NOT_FOUND, 'Ledger entry not found', {
        entryId,
      });
    }
    const reversal = Money.of(original.amount.toString(), original.currency).negated();
    return this.post(tx, {
      accountId: original.accountId,
      type: 'ADJUSTMENT',
      amount: reversal,
      referenceType: original.referenceType ?? undefined,
      referenceId: original.referenceId ?? undefined,
      compensatesId: original.id,
      description: reason,
    });
  }

  /**
   * Recompute a balance by replaying every entry.
   *
   * The reconciliation check: if this disagrees with `accounts.balance`, the
   * ledger is right and the cache is wrong. Used by the scheduled job and
   * available to support when a balance is disputed.
   */
  async replayBalance(
    tx: Prisma.TransactionClient,
    accountId: string,
  ): Promise<{ replayed: Money; stored: Money; matches: boolean }> {
    const account = await tx.account.findUnique({ where: { id: accountId } });
    if (account === null) {
      throw new DomainError(TradingErrorCode.RESOURCE_NOT_FOUND, 'Account not found', {
        accountId,
      });
    }
    const entries = await tx.balanceLedger.findMany({
      where: { accountId },
      orderBy: { createdAt: 'asc' },
      select: { amount: true },
    });
    let total = toDecimal(0);
    for (const entry of entries) total = total.plus(toDecimal(entry.amount.toString()));

    const replayed = Money.of(total, account.currency).round();
    const stored = Money.of(account.balance.toString(), account.currency).round();
    return { replayed, stored, matches: replayed.equals(stored) };
  }
}
