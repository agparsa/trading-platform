import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { OrderStatus, PositionStatus } from '@tp/shared-types';
import {
  allowedOrderTransitions,
  canTransitionOrder,
} from '../packages/trading-core/src/state/order-state-machine';
import {
  allowedPositionTransitions,
  canTransitionPosition,
} from '../packages/trading-core/src/state/position-state-machine';

/**
 * Every order status the code writes is a move the state machine allows, and
 * every such move is in the order's event trail.
 *
 * `docs/order-lifecycle.md` said nothing assigns `order.status` directly and
 * every change goes through `transitionOrder`. Most writes did not: a cancel's
 * and a modify's claims, every move on the venue path, three order creations.
 * All of them happened to be legal moves. None was checked. And the trail the
 * same page calls a complete record had gaps: a modify's PENDING →
 * MODIFY_REQUESTED was written to the order and never to its events, and a
 * resting order refused at its fill showed TRIGGERED → REJECTED without the
 * PENDING → TRIGGERED before it.
 *
 * So the writes are read from the source. For each `order.create / update /
 * updateMany` that sets a status, the prior status is what the write is
 * conditional on (`where.status`) or what it names (`transitionOrder(from,
 * to)`); for each `orderEvent` row, its `fromStatus` and `toStatus`. A value
 * this reader cannot name fails, so a new write cannot pass by computing its
 * status. A status taken from the enclosing function's parameters is followed
 * to each call of that function in the file, and belongs to the caller: a
 * helper that records an event records it for whoever called it.
 *
 * The fills and the closes are not here. Each is one SQL statement
 * (`opening-fill.ts`, `close-fill.ts`) that moves the row and writes its trail
 * together, which this reader cannot see into; the integration tests of those
 * statements read the trail back row by row instead.
 *
 * Positions have the same shape and had the same gap, one worse: their state
 * machine was exported and called by nothing, and allowed an OPEN → CLOSED
 * that nothing took. Both machines are read the same way; each is named below
 * with what the code writes it through.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['apps/api/src', 'apps/worker/src'];
/** No prior status: the row a record is created with. */
const NONE = '∅';

interface Machine {
  readonly name: string;
  /** The Prisma model whose `status` is written, and the model of its trail. */
  readonly model: string;
  readonly eventModel: string;
  /** The enum in `@tp/shared-types` and the transition function callers may name. */
  readonly enumName: string;
  readonly transitionFn: string;
  readonly statuses: ReadonlySet<string>;
  readonly initial: string;
  readonly can: (from: string, to: string) => boolean;
  readonly allowed: (from: string) => readonly string[];
  /** The page whose `| From | To |` table states the machine. */
  readonly doc: string;
}

const MACHINES: readonly Machine[] = [
  {
    name: 'order',
    model: 'order',
    eventModel: 'orderEvent',
    enumName: 'OrderStatus',
    transitionFn: 'transitionOrder',
    statuses: new Set(Object.values(OrderStatus)),
    initial: OrderStatus.NEW,
    can: (from, to) => canTransitionOrder(from as OrderStatus, to as OrderStatus),
    allowed: (from) => allowedOrderTransitions(from as OrderStatus),
    doc: 'docs/order-lifecycle.md',
  },
  {
    name: 'position',
    model: 'position',
    eventModel: 'positionEvent',
    enumName: 'PositionStatus',
    transitionFn: 'transitionPosition',
    statuses: new Set(Object.values(PositionStatus)),
    initial: PositionStatus.OPEN,
    can: (from, to) => canTransitionPosition(from as PositionStatus, to as PositionStatus),
    allowed: (from) => allowedPositionTransitions(from as PositionStatus),
    doc: 'docs/position-engine.md',
  },
];

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith('.ts') && !entry.name.includes('.test.') ? [path] : [];
  });

type Named = ts.MethodDeclaration | ts.FunctionDeclaration;
interface Binding {
  readonly expr: ts.Expression | undefined;
  readonly fn: Named | null;
  readonly env: Env | null;
}
type Env = ReadonlyMap<string, Binding>;

interface Site {
  /** `file:function` the move belongs to. */
  readonly owner: string;
  /** `file:line`. */
  readonly at: string;
}
interface Move extends Site {
  readonly from: string;
  readonly to: string;
}
interface Unread extends Site {
  readonly what: string;
}

interface Found {
  readonly writes: Move[];
  readonly events: Move[];
  /** Rows written together by one `createMany`, in order; a row is every move it can record. */
  readonly batches: Move[][][];
  readonly unread: Unread[];
}

const nameOf = (fn: Named): string | null => fn.name?.getText() ?? null;

const named = (node: ts.Node): Named | null => {
  for (let at: ts.Node | undefined = node.parent; at !== undefined; at = at.parent) {
    if ((ts.isMethodDeclaration(at) || ts.isFunctionDeclaration(at)) && at.name !== undefined) {
      return at;
    }
  }
  return null;
};

const prop = (object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined => {
  for (const p of object.properties) {
    if (ts.isPropertyAssignment(p) && p.name.getText() === name) return p.initializer;
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) return p.name;
  }
  return undefined;
};

export function scan(machine: Machine): Found {
  const { model, eventModel, enumName, transitionFn, statuses: STATUSES } = machine;
  const found: Found = { writes: [], events: [], batches: [], unread: [] };

  for (const dir of DIRS) {
    for (const file of sources(resolve(ROOT, dir))) {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      const path = relative(ROOT, file);
      const line = (node: ts.Node) =>
        `${path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;

      /** Every call in this file, by the name it calls. */
      const calls = new Map<string, ts.CallExpression[]>();
      const collect = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          const callee = node.expression;
          const name = ts.isIdentifier(callee)
            ? callee.text
            : ts.isPropertyAccessExpression(callee) &&
                callee.expression.kind === ts.SyntaxKind.ThisKeyword
              ? callee.name.text
              : null;
          if (name !== null) calls.set(name, [...(calls.get(name) ?? []), node]);
        }
        ts.forEachChild(node, collect);
      };
      collect(source);

      /**
       * The statuses an expression can be, where `env` binds the enclosing
       * function's parameters for one chain of calls into it. `null`: not
       * readable.
       */
      const values = (
        expr: ts.Expression | undefined,
        fn: Named | null,
        env: Env | null,
        depth = 0,
      ): Set<string> | null => {
        if (expr === undefined || depth > 8) return null;
        if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) {
          return values(expr.expression, fn, env, depth);
        }
        if (ts.isStringLiteral(expr)) return STATUSES.has(expr.text) ? new Set([expr.text]) : null;
        if (
          ts.isPropertyAccessExpression(expr) &&
          ts.isIdentifier(expr.expression) &&
          expr.expression.text === enumName
        ) {
          return STATUSES.has(expr.name.text) ? new Set([expr.name.text]) : null;
        }
        if (
          ts.isCallExpression(expr) &&
          ts.isIdentifier(expr.expression) &&
          expr.expression.text === transitionFn
        ) {
          return values(expr.arguments[1], fn, env, depth);
        }
        if (ts.isConditionalExpression(expr)) {
          const a = values(expr.whenTrue, fn, env, depth);
          const b = values(expr.whenFalse, fn, env, depth);
          return a === null || b === null ? null : new Set([...a, ...b]);
        }
        if (ts.isIdentifier(expr) && fn !== null) {
          const bound = env?.get(expr.text);
          if (bound !== undefined) return values(bound.expr, bound.fn, bound.env, depth + 1);
          const parameter = fn.parameters.find((p) => p.name.getText() === expr.text);
          if (parameter !== undefined) return values(parameter.initializer, fn, null, depth + 1);
          let local: ts.Expression | undefined;
          const find = (node: ts.Node): void => {
            if (
              ts.isVariableDeclaration(node) &&
              node.name.getText() === expr.text &&
              node.initializer !== undefined
            ) {
              local = node.initializer;
            }
            ts.forEachChild(node, find);
          };
          if (fn.body !== undefined) find(fn.body);
          return local === undefined ? null : values(local, fn, env, depth + 1);
        }
        return null;
      };

      /** Which of `fn`'s parameters the expressions read. */
      const parametersUsed = (fn: Named, exprs: readonly (ts.Expression | undefined)[]) => {
        const parameters = new Set(fn.parameters.map((p) => p.name.getText()));
        const used = new Set<string>();
        const look = (at: ts.Node): void => {
          if (ts.isIdentifier(at) && parameters.has(at.text)) used.add(at.text);
          ts.forEachChild(at, look);
        };
        for (const expr of exprs) if (expr !== undefined) look(expr);
        return used;
      };

      /**
       * One reading of a move per chain of calls that binds what it depends
       * on, owned by the function at the top of the chain: a status taken from
       * a parameter belongs to whoever passed it.
       */
      const expand = (
        fn: Named | null,
        exprs: readonly (ts.Expression | undefined)[],
        depth = 0,
      ): Array<{ owner: string; env: Env | null }> => {
        const own = [{ owner: `${path}:${fn === null ? '(top)' : nameOf(fn)}`, env: null }];
        if (fn === null || depth > 4) return own;
        const used = parametersUsed(fn, exprs);
        const sites = calls.get(nameOf(fn) ?? '') ?? [];
        if (used.size === 0 || sites.length === 0) return own;
        return sites.flatMap((site) => {
          const caller = named(site);
          const bound = fn.parameters.map((p, i) => site.arguments[i] ?? p.initializer);
          const onward = fn.parameters.flatMap((p, i) =>
            used.has(p.name.getText()) ? [bound[i]] : [],
          );
          return expand(caller, onward, depth + 1).map((outer) => ({
            owner: outer.owner,
            env: new Map(
              fn.parameters.map((p, i) => [
                p.name.getText(),
                { expr: bound[i], fn: caller, env: outer.env },
              ]),
            ) as Env,
          }));
        });
      };
      const readings = (node: ts.Node, exprs: readonly (ts.Expression | undefined)[]) => {
        const fn = named(node);
        return expand(fn, exprs).map((reading) => ({ ...reading, fn }));
      };

      const product = (from: Set<string>, to: Set<string>) =>
        [...from].flatMap((f) => [...to].map((t) => ({ from: f, to: t })));

      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          ts.isPropertyAccessExpression(node.expression.expression)
        ) {
          const method = node.expression.name.text;
          const argument = node.arguments[0];
          const data =
            argument !== undefined && ts.isObjectLiteralExpression(argument)
              ? prop(argument, 'data')
              : undefined;

          if (
            node.expression.expression.name.text === model &&
            ['create', 'update', 'updateMany', 'upsert'].includes(method)
          ) {
            const status =
              data !== undefined && ts.isObjectLiteralExpression(data)
                ? prop(data, 'status')
                : undefined;
            if (status !== undefined) {
              const where = prop(argument as ts.ObjectLiteralExpression, 'where');
              const condition =
                where !== undefined && ts.isObjectLiteralExpression(where)
                  ? prop(where, 'status')
                  : undefined;
              const named =
                ts.isCallExpression(status) &&
                ts.isIdentifier(status.expression) &&
                status.expression.text === transitionFn
                  ? status.arguments[0]
                  : undefined;
              for (const reading of readings(node, [status, condition, named])) {
                const to = values(status, reading.fn, reading.env);
                const from =
                  method === 'create'
                    ? new Set([NONE])
                    : (values(condition, reading.fn, reading.env) ??
                      values(named, reading.fn, reading.env));
                if (to === null || from === null) {
                  found.unread.push({
                    owner: reading.owner,
                    at: line(node),
                    what: `${model}.${method} status=${status.getText(source)} where.status=${condition?.getText(source) ?? '(none)'}`,
                  });
                  continue;
                }
                // A write that says its prior status twice must say one thing.
                const stated = values(named, reading.fn, reading.env);
                if (
                  condition !== undefined &&
                  stated !== null &&
                  [...stated].some((one) => !from.has(one))
                ) {
                  found.unread.push({
                    owner: reading.owner,
                    at: line(node),
                    what: `${model}.${method} is conditional on ${[...from].join('|')} and names ${[...stated].join('|')}`,
                  });
                  continue;
                }
                for (const move of product(from, to)) {
                  found.writes.push({ ...move, owner: reading.owner, at: line(node) });
                }
              }
            }
          }

          if (
            node.expression.expression.name.text === eventModel &&
            (method === 'create' || method === 'createMany')
          ) {
            const rows =
              data === undefined
                ? []
                : ts.isArrayLiteralExpression(data)
                  ? [...data.elements]
                  : [data];
            if (rows.length === 0 || !rows.every(ts.isObjectLiteralExpression)) {
              found.unread.push({
                owner: `${path}`,
                at: line(node),
                what: `${eventModel}.${method} with rows this reader cannot see`,
              });
            } else {
              const exprs = rows.flatMap((row) => [prop(row, 'fromStatus'), prop(row, 'toStatus')]);
              for (const reading of readings(node, exprs)) {
                const batch: Move[][] = [];
                for (const row of rows) {
                  const fromExpr = prop(row, 'fromStatus');
                  const from =
                    fromExpr === undefined
                      ? new Set([NONE])
                      : values(fromExpr, reading.fn, reading.env);
                  const to = values(prop(row, 'toStatus'), reading.fn, reading.env);
                  if (from === null || to === null) {
                    found.unread.push({
                      owner: reading.owner,
                      at: line(row),
                      what: `event ${fromExpr?.getText(source) ?? NONE} → ${prop(row, 'toStatus')?.getText(source) ?? '?'}`,
                    });
                    continue;
                  }
                  const recorded = product(from, to).map((move) => ({
                    ...move,
                    owner: reading.owner,
                    at: line(row),
                  }));
                  found.events.push(...recorded);
                  batch.push(recorded);
                }
                if (rows.length > 1) found.batches.push(batch);
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return found;
}

const show = (move: Move) =>
  `${move.at} (${move.owner.split(':').pop()}) ${move.from} → ${move.to}`;

describe.each(MACHINES)('$name status writes', (machine) => {
  const found = scan(machine);
  const legal = (move: Move) =>
    move.from === NONE ? move.to === machine.initial : machine.can(move.from, move.to);
  /** A row whose statuses are the same records something about the record, not a move. */
  const isMove = (move: Move) => move.from !== move.to;

  it('are found (the probe that cannot fail is the one that never looked)', () => {
    const owners = new Set(found.writes.map((w) => w.owner.split(':').pop()));
    const expected =
      machine.name === 'order'
        ? ['rejectTriggered', 'cancelPending', 'modifyPending', 'expirePending']
        : ['releaseAbandonedClose'];
    for (const owner of expected) expect(owners.has(owner), owner).toBe(true);
    if (machine.name === 'order') {
      // The venue path's statuses come through a parameter and a helper.
      expect(found.writes.some((w) => w.from === 'UNCONFIRMED' && w.to === 'FILLED')).toBe(true);
      expect(found.events.some((e) => e.from === 'ACCEPTED' && e.to === 'UNCONFIRMED')).toBe(true);
    }
  });

  it('name every status they write and the status they write it over', () => {
    expect(found.unread.map((u) => `${u.at} ${u.what}`)).toEqual([]);
  });

  it('are each a move the state machine allows', () => {
    const illegal = found.writes
      .filter((w) => w.from !== NONE)
      .filter((w) => !legal(w))
      .map(show);
    expect(illegal).toEqual([]);
  });

  it('are each recorded in the trail, by the code that makes them', () => {
    const recorded = new Set(found.events.map((e) => `${e.owner} ${e.from}>${e.to}`));
    const missing = found.writes
      .filter((w) => w.from !== NONE)
      .filter((w) => !recorded.has(`${w.owner} ${w.from}>${w.to}`))
      .map(show);
    expect(missing).toEqual([]);
  });

  it(`create a ${machine.name} only with the trail that leads to the status it is created in`, () => {
    const missing = found.writes
      .filter((w) => w.from === NONE)
      .filter((w) => {
        // Created straight into the initial status: one row, no chain needed.
        if (w.to === machine.initial) {
          return !found.events.some(
            (e) => e.owner === w.owner && e.from === NONE && e.to === machine.initial,
          );
        }
        const chain = found.batches.find(
          (batch) =>
            batch[0]?.[0]?.owner === w.owner &&
            batch[0]?.every((move) => move.from === NONE) &&
            batch.at(-1)?.some((move) => move.to === w.to),
        );
        return chain === undefined;
      })
      .map(show);
    expect(missing).toEqual([]);
  });

  it('leave a trail of only moves the state machine allows, from the initial status', () => {
    expect(
      found.events
        .filter(isMove)
        .filter((e) => !legal(e))
        .map(show),
    ).toEqual([]);
  });

  it('write each batch as an unbroken chain', () => {
    // Each row starts where the row before it could have ended.
    const broken = found.batches
      .filter((batch) =>
        batch.some(
          (row, i) =>
            i > 0 && row.some((move) => !batch[i - 1]!.some((prev) => prev.to === move.from)),
        ),
      )
      .map((batch) => batch.flat().map(show).join(' | '));
    expect(broken).toEqual([]);
  });

  it(`are stated in ${machine.doc}: every transition the machine allows, and no other`, () => {
    const doc = readFileSync(resolve(ROOT, machine.doc), 'utf8');
    const start = doc.indexOf('| From');
    expect(start, `${machine.doc} has no "| From | To |" table`).toBeGreaterThan(-1);
    const rows = doc.slice(start, doc.indexOf('\n\n', start)).split('\n').slice(2);
    const documented = rows
      .flatMap((row) => {
        const [from = '', to = ''] = row
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim());
        const source = /`([A-Z_]+)`/.exec(from)?.[1];
        return [...to.matchAll(/`([A-Z_]+)`/g)].map((m) => `${source}>${m[1]}`);
      })
      .sort();
    const inMachine = [...machine.statuses]
      .flatMap((from) => machine.allowed(from).map((to) => `${from}>${to}`))
      .sort();
    expect(documented).toEqual(inMachine);
  });
});

describe('reading a trail', () => {
  /**
   * `seq` alone misorders trails written before it existed (see
   * `orderTrail`). A read of one order's whole trail goes through it.
   */
  const reads = DIRS.flatMap((dir) =>
    sources(resolve(ROOT, dir)).flatMap((file) => {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      const found: Array<{ at: string; wrapped: boolean }> = [];
      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          node.expression.getText(source).endsWith('.orderEvent.findMany')
        ) {
          const where = ts.isObjectLiteralExpression(node.arguments[0] ?? node)
            ? (node.arguments[0] as ts.ObjectLiteralExpression).properties.find(
                (p) => p.name?.getText(source) === 'where',
              )
            : undefined;
          const whole =
            where !== undefined &&
            ts.isPropertyAssignment(where) &&
            ts.isObjectLiteralExpression(where.initializer) &&
            where.initializer.properties.length === 1 &&
            where.initializer.properties[0]!.name?.getText(source) === 'orderId';
          if (whole) {
            let at: ts.Node = node.parent;
            while (ts.isAwaitExpression(at) || ts.isParenthesizedExpression(at)) at = at.parent;
            found.push({
              at: `${relative(ROOT, file)}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`,
              wrapped: ts.isCallExpression(at) && at.expression.getText(source) === 'orderTrail',
            });
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return found;
    }),
  );

  it('finds the readers (the probe that cannot fail is the one that never looked)', () => {
    expect(reads.length).toBeGreaterThanOrEqual(2);
  });

  it('puts every whole trail through orderTrail', () => {
    expect(reads.filter((read) => !read.wrapped).map((read) => read.at)).toEqual([]);
  });
});
