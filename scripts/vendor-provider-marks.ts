/**
 * The marks on the sign-in buttons, copied out of an icon library.
 *
 *   npm install --prefix /tmp/icons react-icons@5.7.0 react@19
 *   npx tsx scripts/vendor-provider-marks.ts /tmp/icons
 *
 * Google, Apple and Facebook each say what their mark on a sign-in button must
 * look like, so these are not drawn here and are not to be edited: they are the
 * library's, taken by this script and written to both clients as data. The
 * library itself is 88 MB for three small pictures, and the phone's bundler
 * would take a whole set to get at one of them, which is why it is not simply a
 * dependency.
 *
 * To take a newer version, install it as above and run this again.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

interface IconElement {
  readonly type: unknown;
  readonly props: Readonly<Record<string, unknown>> & { readonly children?: unknown };
}

const from = process.argv[2];
if (from === undefined) throw new Error('usage: vendor-provider-marks.ts <where it is installed>');
const load = createRequire(resolve(from, 'package.json'));
const { version } = JSON.parse(
  readFileSync(resolve(from, 'node_modules/react-icons/package.json'), 'utf8'),
) as { version: string };

const MARKS = {
  google: { set: 'fc', name: 'FcGoogle' },
  apple: { set: 'si', name: 'SiApple' },
  facebook: { set: 'si', name: 'SiFacebook' },
} as const;

const childrenOf = (element: IconElement): IconElement[] =>
  [element.props.children].flat(Infinity).filter((one): one is IconElement => one != null);

const marks = Object.entries(MARKS).map(([provider, { set, name }]) => {
  const icons = load(`react-icons/${set}`) as Record<string, (props: object) => IconElement>;
  const icon = icons[name]!({});
  const { viewBox } = icon.props['attr'] as { viewBox: string };
  const paths = childrenOf(icon).map((child) => {
    if (child.type !== 'path') throw new Error(`${name}: a ${String(child.type)}, not a path`);
    // Some are wrapped over several lines, which means nothing in a path.
    const d = String(child.props['d']).replace(/\s+/g, ' ').trim();
    return { d, fill: (child.props['fill'] as string) ?? null };
  });
  if (paths.length === 0) throw new Error(`${name}: nothing in it`);
  return { provider, viewBox, paths };
});

const lines = marks.map(
  ({ provider, viewBox, paths }) =>
    `  ${provider}: {\n    viewBox: '${viewBox}',\n    paths: [\n${paths
      .map(({ d, fill }) => `      { fill: ${fill === null ? 'null' : `'${fill}'`}, d: '${d}' },`)
      .join('\n')}\n    ],\n  },`,
);
const file = `// Written by scripts/vendor-provider-marks.ts from react-icons ${version}. Not to be edited.
//
// google — Flat Color Icons by Icons8 (MIT). apple, facebook — Simple Icons (CC0 1.0).
// The marks belong to Google, Apple and Meta, and are shown only on the buttons
// that sign somebody in with an account there.
import type { ExternalProvider } from '@tp/shared-types';

export interface ProviderMark {
  readonly viewBox: string;
  /** \`fill\` is \`null\` for a mark of one colour, which the button gives it. */
  readonly paths: ReadonlyArray<{ readonly d: string; readonly fill: string | null }>;
}

export const PROVIDER_MARKS: Readonly<Record<ExternalProvider, ProviderMark>> = {
${lines.join('\n')}
};
`;
for (const app of ['web', 'mobile']) {
  writeFileSync(resolve(import.meta.dirname, `../apps/${app}/src/lib/provider-marks.ts`), file);
}
console.log(
  marks.map(({ provider, viewBox, paths }) => `${provider}: ${viewBox}, ${paths.length} path(s)`),
);
