import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Whatever changes what an account's positions are worth, or how many there
 * are, moves the account's version in the same write.
 *
 * An order is judged on money read a moment before it is written, and written
 * only if `accounts.version` is still the one that was read (`OrdersService`).
 * That is the whole of what stops two orders from spending the same free
 * margin, and it holds only while the version cannot stand still under a
 * change. A new writer that opens, closes or re-sizes a position and forgets
 * the version would not fail any test of its own: it would let an account past
 * its margin, now and then, under load.
 *
 * So the writers are found from the source — every Prisma write and every raw
 * statement that touches `positions` — and each is either one that moves the
 * version, or one that changes nothing an order is judged by.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['apps/api/src', 'apps/worker/src', 'apps/api-ws/src', 'apps/api-ingest/src'];

/** Columns whose change leaves equity, used margin and the position count alone. */
const HARMLESS = new Set([
  'version',
  'updatedat',
  'stoploss',
  'takeprofit',
  'trailingstopdistance',
  'highwaterprice',
  'currentprice',
  'externalpositionid',
]);

/** Who writes a position's money, and the proof that the version goes with it. */
const MOVES: Readonly<Record<string, RegExp>> = {
  'apps/api/src/trading/opening-fill.ts': /\$\{write\.posting\.moved\},\s+pos AS \(\s+INSERT INTO/,
  'apps/api/src/trading/close-fill.ts':
    /RETURNING p\.account_id\s+\),\s+\$\{input\.posting\.moved\},/,
  'apps/worker/src/jobs/swap-accrual.service.ts':
    /account\.update\(\{\s+where: \{ id: accountId \},\s+data: \{ balance: [^,]+, version: \{ increment: 1 \} \},/,
};

const EXEMPT: Readonly<Record<string, string>> = {
  'apps/api/src/trading/external-execution.service.ts':
    'a venue account: its orders are judged and filled by the venue, never compared with this version',
  'apps/api/src/trading/positions.service.ts':
    'CLOSING back to OPEN, both of which count: releasing a close that died changes no figure',
};

const sources = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = resolve(dir, entry.name);
      if (entry.isDirectory()) return sources(path);
      return entry.name.endsWith('.ts') && !entry.name.includes('.test.') ? [path] : [];
    });
  } catch {
    return [];
  }
};

const plain = (name: string): string => name.replaceAll('_', '').replaceAll('"', '').toLowerCase();

/** Every property named inside an object literal, conditional spreads included. */
const keysOf = (node: ts.Node): string[] => {
  const keys: string[] = [];
  const visit = (at: ts.Node): void => {
    if (ts.isObjectLiteralExpression(at)) {
      for (const property of at.properties) {
        if (ts.isSpreadAssignment(property)) visit(property.expression);
        else if (property.name !== undefined) keys.push(plain(property.name.getText()));
      }
      return;
    }
    ts.forEachChild(at, visit);
  };
  visit(node);
  return keys;
};

/** The columns a raw `UPDATE positions … SET …` names, up to its FROM or WHERE. */
const columnsSet = (text: string): string[][] =>
  [
    ...text.matchAll(/UPDATE\s+"?positions"?(?:\s+\w+)?\s+SET\b([\s\S]*?)(?:\bFROM\b|\bWHERE\b)/gi),
  ].map((match) =>
    [...match[1]!.matchAll(/(?:^|,)\s*"?(\w+)"?\s*=/g)].map((column) => plain(column[1]!)),
  );

function writers(): { money: Set<string>; harmless: Set<string> } {
  const money = new Set<string>();
  const harmless = new Set<string>();
  for (const dir of DIRS) {
    for (const file of sources(resolve(ROOT, dir))) {
      const path = relative(ROOT, file);
      const text = readFileSync(file, 'utf8');
      const note = (columns: readonly string[]): void => {
        (columns.every((column) => HARMLESS.has(column)) ? harmless : money).add(path);
      };

      if (/INSERT\s+INTO\s+"?positions"?/i.test(text)) money.add(path);
      if (/DELETE\s+FROM\s+"?positions"?/i.test(text)) money.add(path);
      for (const columns of columnsSet(text)) note(columns);

      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          ts.isPropertyAccessExpression(node.expression.expression) &&
          node.expression.expression.name.text === 'position'
        ) {
          const method = node.expression.name.text;
          if (/^(create|createMany|upsert|delete|deleteMany)$/.test(method)) money.add(path);
          if (method === 'update' || method === 'updateMany') {
            const argument = node.arguments[0];
            const data =
              argument !== undefined && ts.isObjectLiteralExpression(argument)
                ? argument.properties.find(
                    (property): property is ts.PropertyAssignment =>
                      ts.isPropertyAssignment(property) && property.name.getText() === 'data',
                  )
                : undefined;
            // Data that is not written out here cannot be read here: assume the worst.
            if (data === undefined) money.add(path);
            else note(keysOf(data.initializer));
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return { money, harmless };
}

describe('the account’s version', () => {
  const found = writers();

  it('is looked for where positions are written (the probe that never looked cannot fail)', () => {
    expect([...found.money]).toContain('apps/api/src/trading/opening-fill.ts');
    expect([...found.money]).toContain('apps/api/src/trading/close-fill.ts');
    // The trailing ratchet and a change of levels: seen, and seen to be harmless.
    expect([...found.harmless]).toContain('apps/api/src/trading/trigger-engine.service.ts');
    expect([...found.harmless]).toContain('apps/api/src/trading/positions.service.ts');
  });

  it('has no writer of a position’s money that this file does not account for', () => {
    expect([...found.money].sort()).toEqual([...Object.keys(MOVES), ...Object.keys(EXEMPT)].sort());
  });

  it.each(Object.entries(MOVES))('moves with what %s writes', (path, proof) => {
    expect(readFileSync(resolve(ROOT, path), 'utf8')).toMatch(proof);
  });

  it('moves in every posting made as a statement, an empty one too', () => {
    const ledger = readFileSync(resolve(ROOT, 'apps/api/src/accounts/ledger.service.ts'), 'utf8');
    expect(ledger).toMatch(
      /UPDATE accounts a\s+SET balance = a\.balance \+ [^\n]+,\s+version = a\.version \+ 1,/,
    );
    expect(ledger).toMatch(/data: \{ balance: after\.toString\(\), version: \{ increment: 1 \} \}/);
  });
});
