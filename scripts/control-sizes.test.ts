import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Every control in the web app takes its size from one list of three.
 *
 * Counted on 22 December, before this file: about a hundred combinations of
 * height, padding, corner and type across the app's buttons, fields and
 * selects — 22, 24, 26, 28, 30, 32, 34, 36 and 40 pixels, with a field and the
 * button beside it rarely the same. `.tp-ctl-sm`, `-md` and `-lg`
 * (`globals.css`, docs/uiux.md §4i) are the sizes. A `<button>`, `<input>`,
 * `<select>` or `<textarea>` that gives itself a height, a vertical padding or
 * a corner instead fails here.
 *
 * What is not a control of that kind, and so is not measured:
 *  - a pill (`rounded-full`): a tag that can be pressed, sized as a tag;
 *  - a row that can be pressed (`w-full` and `text-start`): a menu item, a
 *    list line, sized by what it holds;
 *  - a tile of two lines (`flex-col`): the Buy and Sell buttons, a tab with
 *    its icon above it;
 *  - a checkbox, a switch or a slider: `globals.css` gives those one look;
 *  - the few in `BESPOKE`, each with its reason.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'apps/web/src');

/** A file, a piece of the class list that identifies the control, and why. */
const BESPOKE: ReadonlyArray<{ file: string; has: string; why: string }> = [
  {
    file: 'components/auth-card.tsx',
    has: 'pt-5',
    why: 'the sign-in field carries its own label inside, above what is typed',
  },
  {
    file: 'components/phone-terminal.tsx',
    has: 'min-h-11',
    why: 'the thumb-sized Sell and Buy: a word over a price',
  },
  {
    file: 'components/watchlist.tsx',
    has: 'focus-visible:bg-terminal-long/20',
    why: 'a bid or an ask in its cell, pressable without looking like a button',
  },
];

const CONTROLS = new Set(['button', 'input', 'select', 'textarea', 'Button']);
const SELF_SIZED =
  /(?:^|\s)(?:h-\d[\d.]*|min-h-\d[\d.]*|py-[\d.]+|rounded(?:-(?:sm|md|lg|xl|2xl))?)(?=\s|$)/;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(dir, entry.name))
      : /\.tsx$/.test(entry.name) && !entry.name.includes('.test.')
        ? [join(dir, entry.name)]
        : [],
  );
}

export function selfSized(source: string, name = 'x.tsx'): { line: number; classes: string }[] {
  const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: { line: number; classes: string }[] = [];
  const words = (node: ts.Node): string => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) return `${node.text} `;
    if (ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return `${node.text} `;
    let text = '';
    node.forEachChild((child) => {
      text += words(child);
    });
    return text;
  };
  const visit = (node: ts.Node): void => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      CONTROLS.has(node.tagName.getText())
    ) {
      if (/type="(?:checkbox|radio|range|file)"/.test(node.getText())) return;
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute) || attribute.name.getText() !== 'className') continue;
        const classes = words(attribute).replace(/\s+/g, ' ').trim();
        const exempt =
          /\btp-ctl-(?:sm|md|lg)\b/.test(classes) ||
          /\brounded-full\b/.test(classes) ||
          /\bflex-col\b/.test(classes) ||
          (/\bw-full\b/.test(classes) && /\btext-start\b/.test(classes));
        if (!exempt && SELF_SIZED.test(classes)) {
          found.push({
            line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1,
            classes,
          });
        }
      }
    }
    node.forEachChild(visit);
  };
  visit(tree);
  return found;
}

describe('control sizes', () => {
  it('finds a control that sizes itself, and only that', () => {
    expect(selfSized('<button className="rounded px-2 py-1 text-xs">x</button>')).toHaveLength(1);
    expect(selfSized("<input className={cn(a, on ? 'h-8' : 'w-4')} />")).toHaveLength(1);
    expect(selfSized('<button className="tp-ctl-sm w-8">x</button>')).toEqual([]);
    expect(selfSized('<button className="w-full px-3 py-2 text-start">x</button>')).toEqual([]);
    expect(selfSized('<div className="rounded py-1" />')).toEqual([]);
  });

  it('has none in the web app outside the list above', () => {
    const offenders = files(SRC).flatMap((file) => {
      const name = relative(SRC, file);
      return selfSized(readFileSync(file, 'utf8'), name)
        .filter(
          ({ classes }) => !BESPOKE.some((one) => one.file === name && classes.includes(one.has)),
        )
        .map(({ line, classes }) => `${name}:${line} — ${classes.slice(0, 160)}`);
    });
    expect(offenders).toEqual([]);
  });

  it('keeps the list honest: every entry still names a control', () => {
    for (const { file, has, why } of BESPOKE) {
      const all = selfSized(readFileSync(join(SRC, file), 'utf8'), file);
      expect(
        all.some((one) => one.classes.includes(has)),
        `${file}: ${has} (${why})`,
      ).toBe(true);
    }
  });
});

/**
 * The phone's half: heights and corners come from `theme.control` and
 * `theme.radius` (`apps/mobile/src/lib/theme.ts`). A corner of 4 or less is a
 * dot, a bar or an edge, not a box, and is left alone.
 */
describe('control sizes on the phone', () => {
  const MOBILE = join(ROOT, 'apps/mobile/src');
  /** Pictures rather than controls: a card to share, a drawing of a phone, the mark's own light. */
  const PICTURES = new Set(['components/share-card.tsx', 'components/tour.tsx', 'app/login.tsx']);
  const OWN = /\b(?:borderRadius: (?:[5-9]|\d{2,})|minHeight: \d{2,})\b/;
  /** A field that carries its label inside, a price button of two lines, a table's heading, a dot. */
  const ALLOWED = [
    'minHeight: 58',
    'minHeight: 60',
    'minHeight: 34',
    'borderRadius: 9',
    'borderRadius: 20',
  ];

  it('come from the theme', () => {
    const offenders = files(MOBILE).flatMap((file) => {
      const name = relative(MOBILE, file);
      if (PICTURES.has(name)) return [];
      return readFileSync(file, 'utf8')
        .split('\n')
        .map((line, index) => ({ line: line.trim(), at: `${name}:${index + 1}` }))
        .filter(({ line }) => OWN.test(line) && !ALLOWED.some((one) => line.includes(one)))
        .map(({ line, at }) => `${at} — ${line}`);
    });
    expect(offenders).toEqual([]);
  });
});
