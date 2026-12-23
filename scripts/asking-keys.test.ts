import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { CLIENT_APPS, ROOT } from './response-contracts';

/**
 * No client makes up the key of a request that trades or moves money.
 *
 * Both ways of making one up were in the apps, and both were wrong. A key made from
 * the time of the press turns pressing again after a lost answer into a second
 * order. A key made from what is asked is answered with the last time it was asked:
 * until 23 December the phone moved a stop to 4500, to 4510 and back to 4500, was
 * told "done", and showed 4500 over a stop that was still at 4510. The key comes
 * from an asking (`Asking` in `@tp/api-client`), or from a command that has one.
 */
const MOVES = /^\/(orders|positions|withdrawals|payments|wallet\/transfer)(\/|$)/;
/** Asks what an order would take, and changes nothing. */
const LOOKS = /^\/orders\/preview$/;

interface Send {
  readonly place: string;
  readonly key: string;
  readonly madeUp: boolean;
}

function sends(): Send[] {
  const found: Send[] = [];
  for (const app of CLIENT_APPS) {
    const files = ts.sys
      .readDirectory(`${ROOT}/${app.sources}`, ['.ts', '.tsx'])
      .filter((path) => !/\.(test|spec)\.tsx?$/.test(path));
    for (const file of files) {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      );
      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          /^(post|patch|delete)$/.test(node.expression.name.text) &&
          node.arguments[0] !== undefined
        ) {
          const path = pathOf(node.arguments[0]);
          if (path !== null && MOVES.test(path) && !LOOKS.test(path)) {
            const key = keyOf(node.arguments.at(-1));
            const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
            found.push({
              place: `${file.slice(ROOT.length + 1)}:${line} ${path}`,
              key: key?.getText(source) ?? '(none)',
              madeUp: key === null || !(ts.isIdentifier(key) || ts.isPropertyAccessExpression(key)),
            });
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return found;
}

function pathOf(node: ts.Expression): string | null {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((span) => `*${span.literal.text}`).join('');
  }
  return null;
}

function keyOf(options: ts.Expression | undefined): ts.Expression | null {
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return null;
  for (const property of options.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === 'idempotencyKey'
    ) {
      return property.initializer;
    }
  }
  return null;
}

describe('the keys trading and money are sent under', () => {
  const all = sends();

  it('finds them in both apps', () => {
    const inApp = (sources: string) => all.filter((send) => send.place.startsWith(sources));
    expect(inApp('apps/web/src').length).toBeGreaterThan(8);
    expect(inApp('apps/mobile/src').length).toBeGreaterThan(8);
  });

  it('come from an asking, never from the clock or the request', () => {
    const madeUp = all.filter((send) => send.madeUp).map((send) => `${send.place}: ${send.key}`);
    expect(madeUp).toEqual([]);
  });
});

/**
 * The words that say for certain that nothing happened.
 *
 * "The position is unchanged" was shown over a close whose answer was lost on the way
 * back, and the position was closed. Only the server can say that, so the words are
 * handed to `outcome` (`outcomeText` on the phone), which gives them to a refusal and
 * says of a lost answer that it may have gone through; or to the wallet's `useAsk`,
 * which does the same; or they stand on the other side of a `lost ?`.
 */
const CERTAIN =
  /'(?:pos\.(?:closeFailed|closeAllFailed|requestFailed)|pend\.(?:cancelFailed|modifyFailed)|positions\.(?:closeFailed|closeAllFailed|levelsFailed)|orders\.(?:changeFailed|cancelFailed)|wallet\.(?!load)\w*Failed|ticket\.placeFailed|chart\.refused|toast\.rejected)'/g;
const ASKED_FIRST = /(?:\b(?:outcome(?:Text)?|useAsk)\([^;]{0,60}|\blost\s*\?[^;]{0,120})$/;

describe('what is said of a request nobody answered', () => {
  it('is never that nothing happened', () => {
    const uses: string[] = [];
    const wrong: string[] = [];
    for (const app of CLIENT_APPS) {
      const files = ts.sys
        .readDirectory(`${ROOT}/${app.sources}`, ['.ts', '.tsx'])
        .filter((path) => !/\.(test|spec)\.tsx?$|\/lib\/messages\.ts$/.test(path))
        // Tells of an order the server itself reported refused.
        .filter((path) => !path.endsWith('/lib/trading-toasts.ts'));
      for (const file of files) {
        const source = readFileSync(file, 'utf8');
        for (const match of source.matchAll(CERTAIN)) {
          const line = source.slice(0, match.index).split('\n').length;
          const place = `${file.slice(ROOT.length + 1)}:${line} ${match[0]}`;
          uses.push(place);
          if (!ASKED_FIRST.test(source.slice(0, match.index))) wrong.push(place);
        }
      }
    }
    expect(uses.length).toBeGreaterThan(20);
    expect(wrong).toEqual([]);
  });
});
