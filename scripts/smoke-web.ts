/**
 * The first time any of these screens is opened.
 *
 * Every other check in this repository proves something about the server or
 * about a pure function. The web application had been typechecked, linted and
 * unit-tested and **never rendered** — which caught nothing, because a component
 * that throws on mount typechecks perfectly. This boots the built API and the
 * built web application, signs in through the real login form, and visits every
 * route the phase-3 restructure created.
 *
 * What it asserts is deliberately shallow: that each page renders, that it does
 * not throw, that the console is clean, and that the URL a person would be sent
 * lands on the thing it names. Deeper assertions belong in tests that do not
 * need two servers and a browser.
 *
 *   pnpm smoke:web
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import { Feature } from '@tp/shared-types';
import { chromium, type Browser, type ConsoleMessage, type Page } from 'playwright';
import { OFFERED_PROVIDERS, plantTicket } from './provider-ticket';

/**
 * The ports the *build* expects, not ports of this script's choosing.
 *
 * `NEXT_PUBLIC_API_URL` is inlined by Next at build time, so the compiled
 * bundle already contains an address and setting the variable at run time does
 * nothing at all — the page loads, the form submits, and every request goes to
 * whatever was baked in. That failure looks exactly like a broken login.
 *
 * So this runs on the addresses the build was made with. Point the build
 * elsewhere and point these at the same place.
 */
const API_PORT = process.env['SMOKE_API_PORT'] ?? '4000';
const WEB_PORT = process.env['SMOKE_WEB_PORT'] ?? '3000';
const API = `http://localhost:${API_PORT}`;
const WEB = `http://localhost:${WEB_PORT}`;
const PASSWORD = 'smoke-web-password-1';
const BOOT_TIMEOUT_MS = 90_000;
/**
 * axe-core's browser bundle, injected into the page rather than bundled into
 * the application — the audit is a property of this check, not something the
 * product should ship to a trader.
 *
 * Resolved from this file's own location rather than by module resolution:
 * `tsx` runs these scripts as CommonJS, where `import.meta.resolve` does not
 * exist, and the failure mode is a stack trace before the browser even starts.
 */
const AXE_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'node_modules/axe-core/axe.min.js',
);

let failures = 0;
const problems: string[] = [];

/**
 * Where to keep a full-page screenshot of every screen the walk visits, when
 * asked (`SMOKE_WEB_SCREENSHOTS=<dir>`). Off by default: the walk is a check,
 * not a gallery. On, it is how a person who cannot open the app — a reviewer
 * in a shell, a session without a browser — sees what the trader sees, on the
 * real build with real data.
 */
const SCREENSHOTS = process.env['SMOKE_WEB_SCREENSHOTS'];
let shot = 0;
async function screenshot(page: Page, label: string): Promise<void> {
  if (SCREENSHOTS === undefined) return;
  mkdirSync(SCREENSHOTS, { recursive: true });
  shot += 1;
  const name = `${String(shot).padStart(2, '0')}-${label
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()}.png`;
  await page.screenshot({ path: resolve(SCREENSHOTS, name), fullPage: true });
}

/**
 * The sections a trader's header must link, read from the list the app renders
 * them from rather than typed here twice. What is checked is that the header
 * on a given screen shows *every* one of them: a section reachable from the
 * account page but not from the terminal — where a trader spends the session —
 * was, in effect, hidden, and that was the bug this check was written after.
 */
const TRADER_SECTIONS = [
  ...readFileSync('apps/web/src/components/shell/sections.ts', 'utf8').matchAll(
    /\{\s*href: '([^']+)'[^}]*\}/g,
  ),
].map(([entry, href]) => ({ href: href as string, asked: /\bfeature:/.test(entry) }));

/** `verifying` is whether the firm has switched on what it is asked for before being shown. */
async function checkSectionLinks(page: Page, screen: string, verifying = false): Promise<void> {
  const links = await page.getByRole('navigation', { name: 'Sections' }).getByRole('link').all();
  const hrefs = (await Promise.all(links.map((link) => link.getAttribute('href')))).map(
    (href) => new URL(href ?? '', WEB).pathname,
  );
  const wrong = TRADER_SECTIONS.filter(
    ({ href, asked }) => hrefs.includes(href) !== (!asked || verifying),
  );
  ok(
    TRADER_SECTIONS.length >= 8 &&
      TRADER_SECTIONS.some((section) => section.asked) &&
      wrong.length === 0,
    `${screen} links every section this firm has, and none it does not`,
    wrong.length > 0
      ? wrong.map(({ href }) => `${hrefs.includes(href) ? 'shows' : 'missing'} ${href}`).join(', ')
      : `${hrefs.length} links`,
  );
}

function ok(condition: boolean, label: string, detail = ''): void {
  if (condition) {
    console.log(`  ok  ${label}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL ${label}${detail === '' ? '' : ` — ${detail}`}`);
}

/**
 * Refuses to run against something that was already listening.
 *
 * Every confusing failure in this script's first hour was this: a server left
 * running by an earlier attempt held the port, the one this script spawned died
 * with EADDRINUSE, and the browser talked to the *old* build with the old rate
 * limits. It presented as a broken login, then as a chunk that would not load,
 * then as a 429 — never as "something else is on port 3000".
 *
 * Both spellings of the host, deliberately. The servers bind IPv4; Node's
 * `fetch` resolves `localhost` to `::1` first and gets a refusal while Chromium
 * resolves it to `127.0.0.1` and connects, so a guard that asked only about
 * `localhost` declared the port free and the browser then found the leftover.
 */
async function requireFreePort(url: string, name: string): Promise<void> {
  const answered = await Promise.all(
    [url, url.replace('//localhost:', '//127.0.0.1:')].map((candidate) =>
      fetch(candidate)
        .then(() => true)
        .catch(() => false),
    ),
  ).then((results) => results.some(Boolean));
  if (answered) {
    throw new Error(
      `Something is already answering at ${url}. This script starts its own ${name} and would ` +
        'otherwise test whatever is already there. Stop it first.',
    );
  }
}

/**
 * Kills the whole process group, not the child.
 *
 * Next's standalone entry point re-execs itself, so `child.kill()` returns
 * happily and leaves a `next-server` holding the port for the next run to trip
 * over. `detached: true` puts the child in its own group so the negative pid
 * reaches everything it started.
 */
function stop(child: ChildProcess | undefined): void {
  if (child?.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

async function waitFor(url: string, name: string): Promise<void> {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok || response.status === 404) return;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  throw new Error(`${name} did not come up at ${url} within ${BOOT_TIMEOUT_MS}ms`);
}

/**
 * A trader and an administrator, both real.
 *
 * The administrator is promoted in the database because no endpoint mints the
 * first one — which is the right answer, and the reason this is here rather
 * than in a fixture. On a host that act is `scripts/first-administrator.sh`;
 * here the smoke test already holds the database.
 */
async function seedPeople(prisma: PrismaClient): Promise<{
  trader: { email: string };
  admin: { email: string };
  support: { email: string };
  userId: string;
  accountId: string | null;
}> {
  const stamp = Date.now();
  const trader = `smoke-web-${stamp}@test.local`;
  const admin = `smoke-web-admin-${stamp}@test.local`;
  const support = `smoke-web-support-${stamp}@test.local`;

  for (const email of [trader, admin, support]) {
    const response = await fetch(`${API}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ email, password: PASSWORD, displayName: 'Smoke' }),
    });
    if (response.status !== 202 && response.status !== 201) {
      throw new Error(`registering ${email} answered ${response.status}`);
    }
  }

  await prisma.user.updateMany({
    where: { email: { in: [trader, admin, support] } },
    data: { emailVerified: true },
  });
  await prisma.user.updateMany({ where: { email: admin }, data: { role: 'ADMIN' } });
  await prisma.user.updateMany({ where: { email: support }, data: { role: 'SUPPORT' } });
  const traderRow = await prisma.user.findFirstOrThrow({ where: { email: trader } });

  // As every firm starts, whatever a run before this one left behind.
  await prisma.tenantFeature.deleteMany({
    where: { tenantId: traderRow.tenantId, key: Feature.IDENTITY_VERIFICATION },
  });

  const account = await prisma.account.findFirst({ where: { userId: traderRow.id } });

  /**
   * A wallet, so the wallet page shows its whole self — the deposit form is
   * there without one, the withdraw form is not, and the walk asserts on
   * both. Created the way the platform creates one: an empty row, no money.
   */
  /**
   * The trader's own tenant, not `findFirstOrThrow()`.
   *
   * That is what this was, and it was wrong the moment the deployment held
   * more than one tenant — which it does as soon as a broker has been created,
   * as this very walk does. An unordered "first" tenant filed the wallet under
   * a firm the trader does not belong to, so the wallet page found none and
   * the withdrawal assertions described an empty screen.
   */
  await prisma.wallet.upsert({
    where: { userId_currency: { userId: traderRow.id, currency: 'USD' } },
    create: { tenantId: traderRow.tenantId, userId: traderRow.id, currency: 'USD' },
    update: {},
  });

  return {
    trader: { email: trader },
    admin: { email: admin },
    support: { email: support },
    userId: traderRow.id,
    accountId: account?.id ?? null,
  };
}

async function signIn(page: Page, email: string): Promise<void> {
  const loginResponses: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/auth/login')) {
      loginResponses.push(`${String(response.status())} ${response.url()}`);
    }
  });
  await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
  /**
   * Wait for the session restore to finish before touching the form.
   *
   * The login page mounts, asks `/auth/refresh` whether there is a cookie, and
   * re-renders when the answer comes back. Filling a field during that render
   * detaches the element mid-keystroke — Playwright says "element was detached
   * from the DOM, retrying" and then gives up, which reads like a broken form.
   */
  const emailField = page.locator('input[type="email"]');
  await emailField.waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);

  await emailField.fill(email);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  try {
    /**
     * `waitUntil: 'commit'` rather than the default `load`.
     *
     * The landing page is the terminal, which opens a socket and keeps fetching
     * candles, so "load" is a moment it reaches late and sometimes not at all
     * within the timeout — and the failure reads as a broken login rather than a
     * busy page. What is being waited for here is that the navigation happened.
     */
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), {
      timeout: 30_000,
      waitUntil: 'commit',
    });
  } catch (error) {
    // What the screen actually said beats "timed out waiting for navigation".
    const shown = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300);
    throw new Error(
      `signing in as ${email} did not leave /login. The page says: ${shown}. Login responses: ${loginResponses.join(' | ')}`,
      { cause: error },
    );
  }
}

/** Visits a path and reports what the page turned out to be. */
async function visit(
  page: Page,
  path: string,
  expect: { url?: string; text?: RegExp },
): Promise<void> {
  const errors: string[] = [];
  const onConsole = (message: ConsoleMessage) => {
    if (message.type() === 'error') errors.push(message.text());
  };
  const onPageError = (error: Error) => errors.push(error.message);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);

  try {
    await page.goto(`${WEB}${path}`, { waitUntil: 'domcontentloaded' });
    // Next streams; give the client component a moment to mount and fetch.
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);

    const landed = new URL(page.url()).pathname;
    if (expect.url !== undefined) {
      ok(landed === expect.url, `${path} lands on ${expect.url}`, `landed on ${landed}`);
    }
    if (expect.text !== undefined) {
      const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
      ok(expect.text.test(body), `${path} shows ${String(expect.text)}`, body.slice(0, 160));
    }
    /**
     * A screen that renders and throws is not a screen that works. React logs a
     * caught render error to the console and shows the fallback, which looks
     * fine in a screenshot and is not.
     */
    const real = errors.filter((message) => !isExpectedNoise(message));
    ok(real.length === 0, `${path} renders without console errors`, real.slice(0, 2).join(' | '));
    if (real.length > 0) problems.push(`${path}: ${real[0] ?? ''}`);
    await screenshot(page, path === '/' ? 'root' : path);
  } finally {
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
  }
}

/**
 * An accessibility audit of the screen that is on the page (§57, §61, §83–86).
 *
 * Run with the real renderer against real data, because that is where these
 * faults live: a contrast ratio depends on the colour a number went red in, a
 * label depends on what the API returned, and neither is visible in a unit
 * test. axe-core is the same engine the browser devtools use; it reports only
 * what it can determine mechanically, which is a minority of WCAG and the
 * portion nobody should have to find by hand.
 *
 * What this does **not** claim: that the terminal is accessible. axe finds the
 * machine-checkable subset — roughly a third of the criteria — and says nothing
 * about whether a screen reader's path through the order ticket makes sense.
 * `docs/accessibility.md` says which is which, so a green line here is not read
 * as a conformance claim.
 */
interface UndeterminedContrast {
  /** Elements axe would not judge that this could, and that read fine. */
  readonly checked: number;
  /** Elements axe would not judge that this could, and that do not. */
  readonly failed: readonly {
    target: string;
    fg: string;
    bg: string;
    ratio: string;
    wants: number;
  }[];
  /** Elements neither could judge — a background image, or nothing opaque above. */
  readonly stillUnknown: number;
}

/**
 * The contrast axe declines to compute, computed.
 *
 * axe reports `incomplete` rather than a violation whenever text sits on a
 * background it cannot resolve — most often a semi-transparent one, because
 * the rendered colour depends on everything underneath. On a dark UI built
 * from translucent surfaces that is not an edge case: one screen here had
 * thirteen, and they were being discarded.
 *
 * Resolving them found a real defect on the first run: the watchlist's star
 * buttons rendered at **1.26:1**, an interactive control most people cannot
 * see is there, and the only way to favourite an instrument. Eight of them,
 * on the busiest screen in the product, past every previous audit.
 *
 * The composite is not hard to do, so this does it: walk up from the element
 * accumulating background layers until something opaque, blend them in order,
 * blend the text colour over the result, and compare luminances. Where that
 * succeeds the element is judged like any other and a failure fails the run.
 * Where it cannot — a background image, a canvas, nothing opaque in the
 * ancestry — it stays undetermined and is counted as such, because inventing
 * an answer there would be worse than admitting the gap.
 *
 * The thresholds are WCAG's own: 4.5:1, or 3:1 for text at 24px, or at 18.66px
 * when bold.
 */
async function resolveUndeterminedContrast(page: Page): Promise<UndeterminedContrast> {
  return page.evaluate(() => {
    /**
     * The DOM, structurally.
     *
     * `scripts/tsconfig` has no DOM lib — these run in Node and are shipped
     * into the page as source — so the handful of properties this needs are
     * declared rather than imported. Narrow on purpose: anything wider would
     * be `any` wearing a hat.
     */
    interface Styled {
      readonly color: string;
      readonly backgroundColor: string;
      readonly backgroundImage: string;
      readonly fontSize: string;
      readonly fontWeight: string;
    }
    interface El {
      readonly parentElement: El | null;
    }
    const win = globalThis as unknown as {
      __incompleteTargets?: string[];
      document: { querySelector: (selector: string) => El | null };
      getComputedStyle: (element: El) => Styled;
    };

    const targets = win.__incompleteTargets;
    if (targets === undefined) return { checked: 0, failed: [], stillUnknown: 0 };

    const parse = (value: string): [number, number, number, number] | null => {
      const match = /rgba?\(([^)]+)\)/.exec(value);
      if (match === null) return null;
      const parts = match[1]!.split(/[,\s/]+/).filter((p) => p !== '');
      const [r, g, b] = [Number(parts[0]), Number(parts[1]), Number(parts[2])];
      const a = parts[3] === undefined ? 1 : Number(parts[3]);
      return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) ? null : [r, g, b, a];
    };

    const over = (
      top: [number, number, number, number],
      bottom: [number, number, number, number],
    ): [number, number, number, number] => {
      const a = top[3];
      return [
        top[0] * a + bottom[0] * (1 - a),
        top[1] * a + bottom[1] * (1 - a),
        top[2] * a + bottom[2] * (1 - a),
        1,
      ];
    };

    const luminance = ([r, g, b]: [number, number, number, number]): number => {
      const channel = (c: number): number => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };

    const failed: { target: string; fg: string; bg: string; ratio: string; wants: number }[] = [];
    let checked = 0;
    let stillUnknown = 0;

    for (const target of targets) {
      const element = win.document.querySelector(target);
      if (element === null) continue;
      const style = win.getComputedStyle(element);
      const fg = parse(style.color);
      if (fg === null) {
        stillUnknown += 1;
        continue;
      }

      // Every background layer from the element upwards, until one is opaque.
      const layers: [number, number, number, number][] = [];
      let node: El | null = element;
      let opaque = false;
      while (node !== null) {
        const nodeStyle = win.getComputedStyle(node);
        if (nodeStyle.backgroundImage !== 'none') break; // a picture; not ours to judge
        const background = parse(nodeStyle.backgroundColor);
        if (background !== null && background[3] > 0) {
          layers.push(background);
          if (background[3] === 1) {
            opaque = true;
            break;
          }
        }
        node = node.parentElement;
      }
      if (!opaque) {
        stillUnknown += 1;
        continue;
      }

      // Bottom-most first, then each layer over it, then the text.
      let composited = layers[layers.length - 1]!;
      for (let i = layers.length - 2; i >= 0; i -= 1) composited = over(layers[i]!, composited);
      const text = over(fg, composited);

      const light = Math.max(luminance(text), luminance(composited));
      const dark = Math.min(luminance(text), luminance(composited));
      const ratio = (light + 0.05) / (dark + 0.05);

      const size = Number.parseFloat(style.fontSize);
      const bold = Number(style.fontWeight) >= 700;
      const wants = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;

      checked += 1;
      if (ratio < wants) {
        failed.push({
          target,
          fg: style.color,
          bg: `rgb(${composited.slice(0, 3).map(Math.round).join(', ')})`,
          ratio: ratio.toFixed(2),
          wants,
        });
      }
    }

    return { checked, failed, stillUnknown };
  });
}

async function auditAccessibility(page: Page, label: string): Promise<void> {
  await page.addScriptTag({ path: AXE_PATH });

  /**
   * esbuild's `__name` helper, which this file's own page functions reach for.
   *
   * `tsx` compiles with `keepNames`, so every `const fn = () => {}` becomes
   * `__name(() => {}, "fn")` — including inside a function serialised and sent
   * to the browser, where the helper does not exist. The symptom is a bare
   * `ReferenceError: __name is not defined` from deep inside `page.evaluate`,
   * which says nothing about the cause. Defining it in the page is the whole
   * fix; it only ever returns its argument.
   */
  await page.addScriptTag({
    content: 'globalThis.__name = globalThis.__name || function (fn) { return fn; };',
  });

  /**
   * Transitions off, so the audit measures colours a person actually reads.
   *
   * The terminal colours a price green or red for 300 ms when it ticks, and
   * axe computes contrast on whatever the colour happens to be at that
   * instant. On a live feed that means a *blend* between two settled colours —
   * a state that exists for a fraction of a second and that nobody reads a
   * number in. The result was a contrast violation that appeared and vanished
   * between runs, on an element whose settled colours both pass comfortably.
   *
   * An intermittent gate is worse than no gate: it teaches whoever sees it red
   * to run it again rather than to look. So the audit freezes animation and
   * measures the settled state, which is the one the standard is about.
   *
   * This deliberately does *not* hide a real defect — the settled colour is
   * the real colour. What it gives up is any ability to catch a transition
   * that passes through an unreadable colour, which `accessibility.md` records
   * along with everything else axe cannot see.
   */
  const frozen = await page.addStyleTag({
    content: '*, *::before, *::after { transition: none !important; animation: none !important; }',
  });

  const violations = await page.evaluate(async () => {
    const axe = (globalThis as unknown as { axe: { run: (o: unknown) => Promise<unknown> } }).axe;
    const result = (await axe.run({
      // The published standard this platform is measured against. Best-practice
      // rules are excluded deliberately: they are opinions, and a failing
      // opinion beside a failing standard makes both easy to ignore.
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    })) as {
      incomplete: Array<{ id: string; nodes: Array<{ target: string[] }> }>;
      violations: Array<{
        id: string;
        impact: string | null;
        help: string;
        nodes: Array<{
          target: string[];
          any?: Array<{
            data?: {
              fgColor?: string;
              bgColor?: string;
              contrastRatio?: number;
              expectedContrastRatio?: string;
            };
          }>;
        }>;
      }>;
    };
    (globalThis as unknown as { __incomplete: unknown }).__incomplete = result.incomplete.map(
      (item) => `${item.id}×${item.nodes.length} (${item.nodes[0]?.target.join(' ') ?? ''})`,
    );
    (globalThis as unknown as { __incompleteTargets: unknown }).__incompleteTargets =
      result.incomplete
        .filter((item) => item.id === 'color-contrast')
        .flatMap((item) => item.nodes.map((node) => node.target.join(' ')));
    return result.violations.map((violation) => {
      /**
       * The measurement, not only the selector.
       *
       * A contrast failure reported as a CSS selector alone cannot be acted
       * on: whoever reads it has no way to tell a real defect from an
       * element caught mid-transition, and the tempting response is to
       * assume the latter. axe already knows both colours and the ratio it
       * wanted, so the report carries them.
       */
      const data = violation.nodes[0]?.any?.find(
        (check) => check.data?.contrastRatio !== undefined,
      )?.data;
      return {
        id: violation.id,
        impact: violation.impact ?? 'unknown',
        help: violation.help,
        count: violation.nodes.length,
        first: violation.nodes[0]?.target.join(' ') ?? '',
        measured:
          data === undefined
            ? ''
            : ` — ${data.fgColor ?? '?'} on ${data.bgColor ?? '?'} is ${String(
                data.contrastRatio ?? '?',
              )}:1, wants ${data.expectedContrastRatio ?? '?'}`,
      };
    });
  });

  /**
   * What axe could not decide, said out loud.
   *
   * These were discarded until a mutation exposed what that cost: a price
   * colour was changed to a genuinely unreadable dark grey, the build was
   * rebuilt, and the audit passed. The failure had not been missed — it had
   * been filed under `incomplete`, because the cell sits on a semi-transparent
   * row background and axe will not guess at a composited colour.
   *
   * So a gate reporting nine green screens was also throwing away every case
   * it could not judge, on a dark UI built largely from translucent surfaces.
   * They do not fail the run — most are unresolvable without changing the
   * design to suit the tool — but they are counted and printed, because the
   * number is the honest measure of how much of this screen the audit actually
   * covered. `docs/accessibility.md` says the same in words.
   */
  const incomplete = (await page.evaluate(
    () => (globalThis as unknown as { __incomplete: string[] }).__incomplete,
  )) as string[];

  const undetermined = await resolveUndeterminedContrast(page);
  void incomplete;
  if (undetermined.failed.length > 0) {
    const detail = undetermined.failed
      .map(
        (item) =>
          `${item.target} — ${item.fg} on ${item.bg} is ${item.ratio}:1, wants ${item.wants}`,
      )
      .join('; ');
    ok(false, `${label} has readable text where axe could not judge`, detail);
    problems.push(`${label}: ${detail}`);
  } else if (undetermined.checked > 0) {
    console.log(
      `      (${undetermined.checked} element(s) axe could not judge, resolved here and readable` +
        `${undetermined.stillUnknown > 0 ? `; ${undetermined.stillUnknown} genuinely undeterminable` : ''})`,
    );
  }

  await frozen.evaluate((node) => {
    node.remove();
  });

  /**
   * Serious and critical fail the run; moderate and minor are reported.
   *
   * Not because the rest do not matter, but because a gate that fails on
   * everything at once gets turned off. The line is where axe itself draws it:
   * "serious" means a person using assistive technology cannot complete the
   * task, and that is a defect by any reading.
   */
  const blocking = violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  const detail = blocking
    .map(
      (violation) => `${violation.id}×${violation.count} (${violation.first})${violation.measured}`,
    )
    .join('; ');
  ok(blocking.length === 0, `${label} has no serious accessibility violations`, detail);
  if (blocking.length > 0) problems.push(`${label}: ${detail}`);

  const advisory = violations.filter((violation) => !blocking.includes(violation));
  if (advisory.length > 0) {
    console.log(
      `      (advisory: ${advisory.map((violation) => `${violation.id}×${violation.count}`).join(', ')})`,
    );
  }
}

/**
 * Noise that is not this application's fault or is a deliberate refusal.
 *
 * A trader who opens an admin page *should* see 403s in the console: the server
 * refusing is the point, and every panel there asks anyway. Filtering them out
 * is not hiding a failure — the assertion those pages carry is that they render
 * the refusal rather than a blank screen.
 */
function isExpectedNoise(message: string): boolean {
  return (
    message.includes('Failed to load resource') ||
    message.includes('403') ||
    message.includes('status of 401') ||
    message.includes('Download the React DevTools')
  );
}

/**
 * Next's standalone output deliberately omits `.next/static` and `public`.
 *
 * They are meant to be served by a CDN, so the build leaves them out and the
 * deployment copies them in. Doing it here rather than by hand is not tidiness:
 * copying them *into* an existing directory merges old files with new, and the
 * page then asks for a chunk hash that no longer exists and dies with
 * `ChunkLoadError` — which presents as "Application error: a client-side
 * exception has occurred" and looks nothing like a stale copy. That cost half an
 * hour once. The directories are removed first for the same reason.
 */
function prepareStandalone(): void {
  const root = 'apps/web/.next/standalone/apps/web';
  if (!existsSync(`${root}/server.js`)) {
    throw new Error('apps/web is not built. Run `pnpm --filter @tp/web build` first.');
  }
  rmSync(`${root}/.next/static`, { recursive: true, force: true });
  cpSync('apps/web/.next/static', `${root}/.next/static`, { recursive: true });
  if (existsSync('apps/web/public')) {
    rmSync(`${root}/public`, { recursive: true, force: true });
    cpSync('apps/web/public', `${root}/public`, { recursive: true });
  }
}

/**
 * Signs in over HTTP and places one market order.
 *
 * Through the API rather than by inserting a row, because a row inserted by a
 * script is not an order — it has no events, no fill, and nothing for the
 * order-history screen to show. The point of the check that follows is that
 * the console can explain a real order.
 */
async function placeOneOrder(email: string): Promise<void> {
  const signedIn = await fetch(`${API}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!signedIn.ok) throw new Error(`signing ${email} in answered ${signedIn.status}`);
  const body = (await signedIn.json()) as { data?: { accessToken?: string } };
  const token = body.data?.accessToken;
  if (token === undefined) throw new Error('no access token to place an order with');

  const accounts = await fetch(`${API}/api/v1/accounts`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const list = (await accounts.json()) as { data?: { id: string }[] };
  const accountId = list.data?.[0]?.id;
  if (accountId === undefined) throw new Error('the trader has no account to trade');

  /**
   * The feed only ticks while the session is open, so a market that was shut a
   * moment ago has no price yet. Waiting for one is the honest thing: the
   * order must be placed against a real quote, not a made-up one.
   */
  let last = '';
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const placed = await fetch(`${API}/api/v1/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ accountId, symbol: 'XAUUSD', side: 'BUY', volume: '0.01' }),
    });
    if (placed.status === 201 || placed.status === 200) return;
    last = `${placed.status}: ${await placed.text()}`;
    if (!last.includes('NO_QUOTE_AVAILABLE')) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`placing the order answered ${last}`);
}

/**
 * Make sure the instrument is open right now, through the console's own route.
 *
 * XAUUSD keeps real hours, so on a Saturday this walk could not place an order
 * at all — and a check that skips itself at weekends is a check that is not
 * run when somebody most needs it. Using the sessions endpoint rather than
 * writing the row means the API's cached week is refreshed too, which writing
 * the row directly would not do.
 */
async function openMarketToday(adminEmail: string): Promise<void> {
  const token = await tokenFor(adminEmail);
  const current = await fetch(`${API}/api/v1/admin/instruments/XAUUSD/sessions`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const week = (await current.json()) as {
    data?: {
      timezone: string;
      windows: { dayOfWeek: number; openMinute: number; closeMinute: number }[];
    };
  };
  const today = new Date().getUTCDay();
  const windows = week.data?.windows ?? [];
  /**
   * A window *covering right now*, not merely a window today.
   *
   * Gold trades on a Sunday — from 22:00 UTC. A check for "is there any window
   * today" was satisfied by that one at half past four in the afternoon and
   * returned early, and the order that followed was refused MARKET_CLOSED with
   * nothing in the output to say why. "There is a session today" and "the
   * market is open" are different questions and only one of them is the one
   * this script is asking.
   */
  const nowMinute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
  const open = windows.some(
    (window) =>
      window.dayOfWeek === today &&
      window.openMinute <= nowMinute &&
      nowMinute < window.closeMinute,
  );
  if (open) return;

  const response = await fetch(`${API}/api/v1/admin/instruments/XAUUSD/sessions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'Idempotency-Key': crypto.randomUUID(),
    },
    body: JSON.stringify({
      timezone: week.data?.timezone ?? 'UTC',
      /**
       * Today is replaced rather than added to. Appending a second window for a
       * day that already has a narrow one is how the same instrument ends up
       * with two overlapping sessions, and the next reader has to work out
       * which of them the platform believes.
       */
      windows: [
        ...windows.filter((window) => window.dayOfWeek !== today),
        { dayOfWeek: today, openMinute: 0, closeMinute: 1440 },
      ],
      reason: 'web smoke needs a market that is open to place a real order',
    }),
  });
  if (!response.ok) {
    throw new Error(`opening the market answered ${response.status}: ${await response.text()}`);
  }
}

/** An access token for an email, over HTTP, the way anything else signs in. */
async function tokenFor(email: string): Promise<string> {
  const signedIn = await fetch(`${API}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!signedIn.ok) throw new Error(`signing ${email} in answered ${signedIn.status}`);
  const body = (await signedIn.json()) as { data?: { accessToken?: string } };
  const token = body.data?.accessToken;
  if (token === undefined) throw new Error(`no access token for ${email}`);
  return token;
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  let api: ChildProcess | undefined;
  let web: ChildProcess | undefined;
  let browser: Browser | undefined;

  try {
    await requireFreePort(`${API}/health`, 'API');
    await requireFreePort(`${WEB}/login`, 'web application');

    api = spawn('node', ['apps/api/dist/main.js'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      env: {
        ...process.env,
        API_PORT,
        CORS_ORIGINS: `${WEB},http://127.0.0.1:${WEB_PORT}`,
        RATE_LIMIT_LOGIN_PER_MINUTE: '100',
        ...OFFERED_PROVIDERS,
      },
    });
    api.stdout?.on('data', () => undefined);
    api.stderr?.on('data', () => undefined);
    await waitFor(`${API}/health`, 'the API');

    prepareStandalone();
    web = spawn('node', ['apps/web/.next/standalone/apps/web/server.js'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      env: {
        ...process.env,
        PORT: WEB_PORT,
        HOSTNAME: '0.0.0.0',
        NEXT_PUBLIC_API_URL: `${API}/api/v1`,
        NEXT_PUBLIC_WS_URL: API,
      },
    });
    web.stdout?.on('data', () => undefined);
    web.stderr?.on('data', () => undefined);
    await waitFor(`${WEB}/login`, 'the web application');

    /**
     * The built web names its build on every response — the header
     * `verify:production` reads to tell whether the web container was
     * deployed. Checked on the real standalone server this script just
     * started, against the BUILD_SHA it was *built* with: the value is folded
     * into the routes manifest at `next build`, so the environment this
     * process was started with is not what decides it.
     */
    const loginResponse = await fetch(`${WEB}/login`, { redirect: 'manual' });
    const served = loginResponse.headers.get('x-tp-build');
    ok(
      served !== null && /^([0-9a-f]{12}|unknown)$/.test(served),
      'every page names the build that served it',
      `x-tp-build: ${String(served)}`,
    );

    const people = await seedPeople(prisma);

    /**
     * `PLAYWRIGHT_CHROMIUM_PATH` names a browser that is already on the machine.
     *
     * Playwright pins a build number and refuses anything else, which is right
     * for a test suite that must be reproducible and wrong for an environment
     * where Chromium is provisioned separately. Without it this script would
     * demand a download on a box that already has a perfectly good browser.
     */
    const executablePath = process.env['PLAYWRIGHT_CHROMIUM_PATH'];
    browser = await chromium.launch({
      args: ['--no-sandbox'],
      ...(executablePath === undefined ? {} : { executablePath }),
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    /**
     * The terminal's sockets, passed straight through to the server — held so
     * the phone check below can drop them, as a lost network would, and
     * watch the terminal say so and reconnect. Chromium's offline mode does
     * not close an open WebSocket, so it cannot stand in for this.
     */
    const terminalSockets: Array<{ close: () => Promise<void> }> = [];
    await page.routeWebSocket(/\/ws\//, (ws) => {
      ws.connectToServer();
      terminalSockets.push({
        close: () => ws.close({ code: 4000, reason: 'smoke: network lost' }),
      });
    });

    console.log('\n  Registering\n');
    {
      /**
       * A visitor opens an account through the form, as one would. Every other
       * check signs in people the script seeded through the API, so nothing
       * pressed the form's own Register button — and registration reached
       * production broken without a check noticing.
       */
      const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const visitor = await fresh.newPage();
      await visitor.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
      await visitor.locator('input[type="email"]').waitFor({ state: 'visible', timeout: 20_000 });
      await visitor.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
      await visitor.getByRole('tab', { name: /create account/i }).click();
      const invite = await visitor.getByLabel(/invitation code/i).count();
      ok(invite === 1, 'the register form offers an invitation code field', `${invite} found`);
      await visitor.getByLabel(/display name/i).fill('Smoke Registrant');
      const address = `smoke-register-${Date.now()}@test.local`;
      await visitor.locator('input[type="email"]').fill(address);
      await visitor.locator('input[type="password"]').fill('short');
      await visitor.getByRole('button', { name: /^create account$/i }).click();
      const refused = await visitor
        .getByText(/at least 12 characters/i)
        .first()
        .isVisible();
      const stayed = new URL(visitor.url()).pathname.startsWith('/login');
      ok(
        refused && stayed,
        'a short password is refused with the rule, before the server',
        visitor.url(),
      );
      await visitor.locator('input[type="password"]').fill(PASSWORD);
      await visitor.getByRole('button', { name: /^create account$/i }).click();
      try {
        await visitor.waitForURL((url) => !url.pathname.startsWith('/login'), {
          timeout: 30_000,
          waitUntil: 'commit',
        });
        ok(true, 'registering through the form signs the new trader in');
      } catch {
        const shown = (await visitor.locator('body').innerText())
          .replace(/\s+/g, ' ')
          .slice(0, 300);
        ok(false, 'registering through the form signs the new trader in', shown);
      }
      const created = await prisma.user.count({ where: { email: address } });
      ok(created === 1, 'the registration is a user in the database', `${created} rows`);

      /**
       * The emailed links. The server mails `/verify-email?token=…` and
       * `/reset-password?token=…`, and for months no page answered either —
       * every confirmation link was a 404. The script cannot read the mail, so
       * it gives the new user a token it knows (stored as the server stores
       * one: its SHA-256) and follows the link as the email would.
       */
      await visitor.goto(`${WEB}/settings`, { waitUntil: 'domcontentloaded' });
      const pending = await visitor
        .getByTestId('email-pending')
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(pending, 'settings says the address is not confirmed and offers a new link');
      await visitor.getByTestId('email-resend').click();
      const resent = await visitor
        .getByText(/only the newest link works/i)
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(resent, 'asking for a new confirmation link is answered');

      const known = `smoke-verify-${Date.now()}`;
      await prisma.user.updateMany({
        where: { email: address },
        data: {
          emailVerificationTokenHash: createHash('sha256').update(known).digest('hex'),
          emailVerificationExpiresAt: new Date(Date.now() + 3_600_000),
        },
      });
      await visitor.goto(`${WEB}/verify-email?token=${known}`, { waitUntil: 'domcontentloaded' });
      const confirmed = await visitor
        .getByTestId('verify-done')
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      const row = await prisma.user.findFirst({
        where: { email: address },
        select: { emailVerified: true },
      });
      ok(
        confirmed && row?.emailVerified === true,
        "the email's confirmation link confirms the address",
        `page ${String(confirmed)}, database ${String(row?.emailVerified)}`,
      );
      await visitor.goto(`${WEB}/verify-email?token=${known}`, { waitUntil: 'domcontentloaded' });
      const spent = await visitor
        .getByTestId('verify-failed')
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(spent, 'a confirmation link works once');
      await fresh.close();

      // Forgot password, signed out, and the reset link's page.
      const lost = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const stranger = await lost.newPage();
      await stranger.goto(`${WEB}/login?mode=forgot`, { waitUntil: 'domcontentloaded' });
      await stranger.locator('input[type="email"]').waitFor({ state: 'visible', timeout: 20_000 });
      await stranger.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
      const passwordFields = await stranger.locator('input[type="password"]').count();
      await stranger.locator('input[type="email"]').fill(address);
      await stranger.getByRole('button', { name: /^send reset link$/i }).click();
      const told = await stranger
        .getByText(/a link to choose a new password is on its way/i)
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(
        passwordFields === 0 && told,
        'forgot password asks only for the address and says a link is on its way',
        `${passwordFields} password field(s), told ${String(told)}`,
      );
      await stranger.goto(`${WEB}/reset-password?token=not-a-real-token`, {
        waitUntil: 'domcontentloaded',
      });
      await stranger.locator('input[type="password"]').first().waitFor({ timeout: 15_000 });
      await stranger.locator('input[type="password"]').nth(0).fill(PASSWORD);
      await stranger.locator('input[type="password"]').nth(1).fill(PASSWORD);
      await stranger.getByRole('button', { name: /^change password$/i }).click();
      // The page's own alert, not Next's empty route announcer beside it.
      const refusedReset = await stranger
        .getByRole('alert')
        .filter({ hasText: /invalid|expired/i })
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(
        refusedReset,
        'the reset page shows the server refusing a bad link',
        refusedReset
          ? undefined
          : (await stranger.getByRole('alert').allInnerTexts()).join(' | ') || 'no alert',
      );
      await lost.close();
    }

    /**
     * Coming back from Google, Apple or Facebook, in a real browser: somebody
     * new, whose provider gave no address, ends on their dashboard; and a
     * finished sign-in somebody else began opens nothing.
     */
    {
      console.log('\n  Through a provider\n');
      const back = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const arriving = await back.newPage();
      await arriving.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
      const offered = await arriving
        .getByRole('button', { name: /^continue with (google|facebook)$/i })
        .first()
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(offered, 'the sign-in page offers the providers that have keys');
      ok(
        (await arriving.getByRole('button', { name: /continue with apple/i }).count()) === 0,
        'and not the one that has none',
      );

      const { tenantId } = await prisma.user.findFirstOrThrow({
        where: { email: people.trader.email },
      });
      const trip = await plantTicket(tenantId, {
        provider: 'facebook',
        subject: `smoke-${Date.now()}`,
        email: null,
        name: 'Smoke Person',
      });
      // As the page leaves it before going to the provider. A string, because the
      // browser's own names are not this script's.
      const held = (verifier: string) =>
        JSON.stringify(JSON.stringify({ verifier, provider: 'facebook', purpose: 'sign-in' }));
      const comeBack = (verifier: string) =>
        arriving.evaluate(`sessionStorage.setItem('tp.external', ${held(verifier)})`);

      // Without the secret this tab began it with, a ticket is a dead link.
      await arriving.goto(`${WEB}/login/external#ticket=${trip.ticket}`);
      const refused = await arriving
        .getByText(/finishes a sign-in begun in the same browser tab/i)
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(refused, 'a ticket this browser did not ask for signs nobody in');
      ok(new URL(arriving.url()).hash === '', 'and it is gone from the address bar');

      await comeBack(trip.verifier);
      await arriving.goto(`${WEB}/verify-email`, { waitUntil: 'domcontentloaded' });
      await arriving.goto(`${WEB}/login/external#ticket=${trip.ticket}`);
      const address = `smoke-provider-${Date.now()}@test.local`;
      await arriving.locator('input[type="email"]').fill(address, { timeout: 15_000 });
      await arriving.getByRole('button', { name: /^finish$/i }).click();
      const entered = await arriving
        .waitForURL((url) => !url.pathname.startsWith('/login'), {
          timeout: 30_000,
          waitUntil: 'commit',
        })
        .then(() => true)
        .catch(() => false);
      ok(entered, 'somebody new is asked for an address and is then signed in');

      await arriving.goto(`${WEB}/security`, { waitUntil: 'domcontentloaded' });
      const methods = arriving.getByTestId('sign-in-methods');
      const listed = await methods
        .getByText(/^connected$/i)
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(listed, 'the security page lists the provider that opens the account');
      await methods.getByRole('button', { name: /^disconnect$/i }).click();
      await methods
        .getByRole('button', { name: /^disconnect$/i })
        .last()
        .click();
      const kept = await methods
        .getByText(/is the only way into your account/i)
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(kept, 'and will not remove the only way in');
      await back.close();
    }
    await visit(page, '/login/external', {
      text: /finishes a sign-in begun in the same browser tab/i,
    });

    // The emailed links' pages, opened bare: each says what is missing.
    await visit(page, '/verify-email', { text: /no confirmation code/i });
    await visit(page, '/reset-password', { text: /no reset code/i });

    console.log('\n  As a trader\n');
    await signIn(page, people.trader.email);
    await visit(page, '/', { url: '/dashboard' });
    await visit(page, '/dashboard', { url: '/dashboard' });
    {
      /**
       * The dashboard is the trader's home. Its balance card is the server's
       * figure for the account the database holds, and each section is
       * present — empty sections say they are empty, they do not vanish.
       */
      const account = await prisma.account.findFirst({
        where: { user: { email: people.trader.email } },
        orderBy: { createdAt: 'asc' },
        select: { balance: true },
      });
      await page.getByTestId('dashboard').waitFor({ timeout: 15_000 });
      const sections = await Promise.all(
        [
          'dashboard-equity',
          'dashboard-checklist',
          'dashboard-positions',
          'dashboard-performance',
          'dashboard-trades',
          'dashboard-notices',
        ].map((id) => page.getByTestId(id).count()),
      );
      ok(
        sections.every((n) => n === 1),
        'the dashboard shows every section',
        sections.join(','),
      );
      const figures = (await page.getByTestId('dashboard').innerText()).replace(/[\s,]/g, '');
      const whole = account === null ? '' : account.balance.toFixed(2);
      ok(
        account !== null && figures.includes(whole),
        "the dashboard's balance is the database's",
        `${whole} not in the figures`,
      );
      await checkSectionLinks(page, 'the dashboard header');
      await auditAccessibility(page, 'the dashboard');
      await page.getByTestId('dashboard-open-terminal').click();
      await page.waitForURL(/\/terminal$/, { timeout: 15_000 });
      ok(true, 'the dashboard opens the terminal');
    }
    await visit(page, '/terminal', { url: '/terminal' });
    await checkSectionLinks(page, 'the terminal header');

    /**
     * The watchlist's ask stages a buy in the ticket and asks — it never sends.
     * Pressed, read and cancelled, so nothing reaches the book: the walk's
     * later checks rely on the one order they place.
     */
    const askButton = page.getByRole('button', { name: /^Buy [A-Z]+ at / }).first();
    let staged = '';
    if ((await askButton.count()) > 0) {
      const label = (await askButton.getAttribute('aria-label')) ?? '';
      const code = /^Buy ([A-Z]+) at /.exec(label)?.[1] ?? '';
      await askButton.click();
      staged = await page.getByTestId('ticket-confirm').innerText();
      await page
        .getByRole('button', { name: /^Cancel$/ })
        .first()
        .click();
      const ordersAfter = await prisma.order.count({
        where: { account: { user: { email: people.trader.email } } },
      });
      ok(
        staged.includes(`BUY`) &&
          staged.includes(code) &&
          /at market/.test(staged) &&
          ordersAfter === 0,
        'a watchlist ask stages a market buy in the ticket and sends nothing until confirmed',
        `${staged.replace(/\s+/g, ' ')} · orders after cancel: ${ordersAfter}`,
      );
    } else {
      ok(false, 'the watchlist offers a price to trade at', 'no Buy … at … button on any row');
    }

    /**
     * A category chip narrows the list to exactly the instruments the
     * database files under it — compared with the database, not with a count
     * the page itself rendered, so a chip that filtered on the wrong field
     * would show here.
     */
    {
      const enabled = await prisma.symbol.findMany({
        where: { enabled: true },
        select: { code: true, category: true },
      });
      const categories = [...new Set(enabled.map((row) => row.category))];
      const group = page.getByRole('group', { name: 'Instrument category' });
      const listedCodes = async () => {
        const stars = await page.getByRole('button', { name: /^(Un)?[Ss]tar [A-Z0-9._-]+$/ }).all();
        const labels = await Promise.all(stars.map((star) => star.getAttribute('aria-label')));
        return labels.map((label) => (label ?? '').replace(/^(Un)?[Ss]tar /, '')).sort();
      };
      if (categories.length < 2) {
        ok(
          (await group.count()) === 0,
          'the watchlist offers no category filter when there is only one category',
        );
      } else {
        const chosen = categories[categories.length - 1]!;
        await group.getByRole('button', { name: chosen, exact: true }).click();
        const shown = await listedCodes();
        const expected = enabled
          .filter((row) => row.category === chosen)
          .map((row) => row.code)
          .sort();
        await group.getByRole('button', { name: 'All', exact: true }).click();
        const all = await listedCodes();
        ok(
          JSON.stringify(shown) === JSON.stringify(expected) && all.length === enabled.length,
          `a watchlist category shows exactly that category (${chosen}), and All shows everything`,
          `shown ${shown.join(',')} · expected ${expected.join(',')} · all ${all.length}/${enabled.length}`,
        );
      }

      const moversButton = page.getByRole('button', { name: 'Movers', exact: true });
      await moversButton.click();
      const ranked = await listedCodes();
      const pressed = await moversButton.getAttribute('aria-pressed');
      await moversButton.click();
      ok(
        pressed === 'true' && ranked.length <= 10,
        'Top movers ranks at most ten instruments and can be switched off',
        `pressed ${pressed} · ${ranked.length} ranked`,
      );
    }
    /**
     * A row's own ticket stages the volume it shows, for its instrument, and
     * sends nothing until the main ticket is answered. Left open afterwards,
     * so the column-fit checks and the terminal's accessibility audit below
     * both run over a row with its ticket showing.
     */
    let rowTicketCode = '';
    {
      const label =
        (await page
          .getByRole('button', { name: /^Buy [A-Z]+ at / })
          .first()
          .getAttribute('aria-label')) ?? '';
      rowTicketCode = /^Buy ([A-Z]+) at /.exec(label)?.[1] ?? '';
      if (rowTicketCode === '') {
        ok(false, 'a watchlist row opens a ticket of its own', 'no open market to try it on');
      } else {
        await page.getByRole('button', { name: `Open the ${rowTicketCode} row ticket` }).click();
        const field = page.getByLabel(`${rowTicketCode} volume in lots`);
        const opened = await field.inputValue();
        await page.getByRole('button', { name: `Increase the ${rowTicketCode} volume` }).click();
        const chosen = await field.inputValue();
        await page
          .getByRole('button', {
            name: new RegExp(`^Buy .*${chosen.replace('.', '\\.')} lots of ${rowTicketCode}`),
          })
          .click();
        const question = await page.getByTestId('ticket-confirm').innerText();
        await page
          .getByRole('button', { name: /^Cancel$/ })
          .first()
          .click();
        const ordersAfter = await prisma.order.count({
          where: { account: { user: { email: people.trader.email } } },
        });
        ok(
          chosen !== opened &&
            question.includes(`BUY ${chosen} ${rowTicketCode}`) &&
            /at market/.test(question) &&
            ordersAfter === 0,
          'a watchlist row ticket stages the volume it shows, and sends nothing until confirmed',
          `opened on ${opened}, chose ${chosen} · ${question.replace(/\s+/g, ' ')} · orders after cancel: ${ordersAfter}`,
        );
      }
    }

    // The smoke run is priced by the simulator, and the chart says so.
    {
      const labelled = await page
        .getByTestId('chart-simulated')
        .first()
        .waitFor({ timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      ok(
        labelled,
        'a chart of simulated prices is labelled as simulated',
        `label shown ${labelled}`,
      );
    }

    /**
     * Every watchlist column fits its panel, at each width the terminal lays
     * out three columns. The change column is last and was the one cut off —
     * the number "Movers" ranks by, behind a horizontal scroll nobody finds.
     */
    for (const width of [1100, 1440, 1680]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      const panel = await page.getByTestId('watchlist-rows').boundingBox();
      const table = await page.getByTestId('watchlist-rows').getByRole('table').boundingBox();
      ok(
        panel !== null && table !== null && table.width <= panel.width + 1,
        `the watchlist's columns fit its panel at ${width}px`,
        `table ${table?.width ?? '?'}px in a ${panel?.width ?? '?'}px panel; columns ${(
          await Promise.all(
            (await page.getByTestId('watchlist-rows').getByRole('columnheader').all()).map(
              async (th) => Math.round((await th.boundingBox())?.width ?? 0),
            ),
          )
        ).join('/')}`,
      );
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await auditAccessibility(page, 'the terminal');
    if (rowTicketCode !== '') {
      await page.getByRole('button', { name: `Close the ${rowTicketCode} row ticket` }).click();
    }
    /**
     * Price alerts, set through the browser and read back from the database.
     *
     * Checked end to end rather than "the tab renders": a panel that posts to
     * the wrong path, or posts a number where the API wants a string, looks
     * exactly the same on screen as one that works. The assertion is that a row
     * exists afterwards carrying the level the trader typed, unrounded.
     *
     * The level is far above any price on purpose. The first version used a
     * level near the market and the alert fired between being set and being
     * read — which was the engine working, and made the check depend on which
     * instrument happened to be selected.
     */
    await page.getByRole('tab', { name: /^Alerts$/ }).click();
    const alertLevel = '99999999.5';
    await page.getByLabel('Level', { exact: true }).fill(alertLevel);
    await page.getByRole('button', { name: /Set alert/i }).click();

    let alertRow: { price: unknown; symbol: string; status: string } | null = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      alertRow = await prisma.priceAlert.findFirst({
        where: { user: { email: people.trader.email } },
        select: { price: true, symbol: true, status: true },
      });
      if (alertRow !== null) break;
      await page.waitForTimeout(500);
    }
    ok(
      alertRow !== null && String(alertRow.price) === alertLevel && alertRow.status === 'ACTIVE',
      'an alert set in the browser reaches the database with the level as typed',
      alertRow === null
        ? 'no alert row'
        : `${alertRow.symbol} @ ${String(alertRow.price)} (${alertRow.status})`,
    );

    /**
     * And the trader can see their own alert on the screen that set it. The
     * list refetches after the mutation; give it a moment rather than reading
     * the instant before it arrives.
     */
    let alertsPanel = '';
    for (let attempt = 0; attempt < 20; attempt += 1) {
      alertsPanel = await page.getByTestId('alerts-panel').innerText();
      if (alertsPanel.includes('99,999,999.5') || alertsPanel.includes(alertLevel)) break;
      await page.waitForTimeout(500);
    }
    ok(
      alertsPanel.includes('99,999,999.5') || alertsPanel.includes(alertLevel),
      'the alert the trader set is listed back to them',
      alertsPanel.replace(/\s+/g, ' ').slice(0, 200),
    );
    await screenshot(page, 'terminal alerts tab');
    await auditAccessibility(page, 'the alerts tab');

    /**
     * The Finance tab is the account's ledger, compared with the database —
     * the newest entry's balance is the balance the database holds for the
     * account, and the rows shown are the ledger rows, not a count the page
     * computed. Then audited, like every tab.
     */
    {
      await page.getByRole('tab', { name: /^Finance$/ }).click();
      const history = page.getByTestId('balance-history');
      await history.waitFor({ timeout: 10_000 }).catch(() => undefined);
      const account = await prisma.account.findFirst({
        where: { user: { email: people.trader.email } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, balance: true },
      });
      const entries =
        account === null
          ? []
          : await prisma.balanceLedger.findMany({
              where: { accountId: account.id },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 50,
              select: { balanceAfter: true },
            });
      const shownRows =
        (await history.count()) === 0 ? 0 : await history.locator('tbody tr').count();
      const topBalance =
        shownRows === 0
          ? null
          : await history.locator('tbody tr').first().locator('td').last().getAttribute('title');
      const same = (a: string | null | undefined, b: string | null | undefined) =>
        a != null && b != null && new Prisma.Decimal(a).equals(new Prisma.Decimal(b));
      ok(
        account !== null &&
          entries.length > 0 &&
          shownRows === entries.length &&
          same(topBalance, entries[0]?.balanceAfter.toString()) &&
          same(topBalance, account.balance.toString()),
        "the Finance tab lists the account's ledger, and its newest balance is the account's",
        `${shownRows} shown / ${entries.length} in the ledger · top ${topBalance ?? '—'} · account ${account?.balance.toString() ?? '—'}`,
      );
      await auditAccessibility(page, 'the Finance tab');
    }

    await visit(page, '/account', { url: '/account', text: /Account/i });
    await checkSectionLinks(page, 'the account page header');
    await auditAccessibility(page, 'the account screen');
    /**
     * The contract specifications: a row for every enabled instrument, each
     * one's hours opening on request, audited like every screen.
     */
    await visit(page, '/instruments', { url: '/instruments', text: /Instruments/i });
    {
      const table = page.getByTestId('contract-table');
      await table.waitFor({ timeout: 10_000 }).catch(() => undefined);
      const enabled = await prisma.symbol.count({ where: { enabled: true } });
      const shown = (await table.count()) === 0 ? 0 : await table.locator('tbody > tr').count();
      const hoursButton = page.getByRole('button', { name: /^Hours for / }).first();
      let hours = '';
      if ((await hoursButton.count()) > 0) {
        await hoursButton.click();
        const line = page.getByText(/Trading hours \(/).first();
        await line.waitFor({ timeout: 10_000 }).catch(() => undefined);
        hours = (await line.count()) === 0 ? '' : ((await line.locator('..').innerText()) ?? '');
      }
      ok(
        shown === enabled && /Trading hours \(/.test(hours),
        'the instruments page lists every enabled instrument and opens its trading hours',
        `${shown} rows / ${enabled} enabled · ${hours.replace(/\s+/g, ' ').slice(0, 120)}`,
      );
      await auditAccessibility(page, 'the instruments screen');
    }
    await visit(page, '/wallet', { url: '/wallet', text: /Wallet/i });
    await auditAccessibility(page, 'the wallet screen');
    /**
     * The deposit form must offer what the *server* has, not a list written in
     * the client. A build that shipped card logos against a deployment with only
     * a bank transfer would render fine and fail on submit.
     */
    /**
     * Waited for, not read once.
     *
     * The visit above waits for the word "Wallet", which is in the navigation
     * and therefore present immediately — so a single read can happen before
     * the wallet's own queries have resolved, and the assertions below then
     * describe an empty page. Earlier runs passed on timing rather than on
     * the page being right, which is the least useful kind of green.
     */
    let walletBody = '';
    for (let attempt = 0; attempt < 40; attempt++) {
      walletBody = await page.locator('body').innerText();
      if (/leaves your wallet balance the moment you ask/i.test(walletBody)) break;
      await page.waitForTimeout(500);
    }
    ok(
      /Add money/i.test(walletBody) && /Bank transfer/i.test(walletBody),
      'the wallet page offers the deposit method this deployment actually has',
      walletBody.slice(0, 300),
    );
    /**
     * The withdraw form must say the one thing that surprises people — that
     * the balance goes down on asking — and ask for nothing this firm does not.
     */
    ok(
      /leaves your wallet balance the moment you ask/i.test(walletBody) &&
        !/identity has to be verified/i.test(walletBody),
      'the wallet page states the hold, and no identity gate where the firm has none',
      walletBody.slice(0, 400),
    );
    // Nothing links here while the firm verifies nobody; an old link says so.
    await visit(page, '/verification', {
      url: '/verification',
      text: /not asked for identity documents/i,
    });
    await visit(page, '/history', { url: '/history', text: /Trades/i });
    await auditAccessibility(page, 'the history screen');

    /**
     * The developer reference is fetched, not typed: the route list comes from
     * the OpenAPI document the server built at boot. So the check is that a
     * route which certainly exists is listed, and that the page shows the
     * signature header the worker actually sends.
     */
    await visit(page, '/developer', { url: '/developer', text: /Conventions/i });
    let reference = '';
    for (let attempt = 0; attempt < 20; attempt += 1) {
      reference = await page.getByTestId('developer-reference').innerText();
      if (/\/auth\/sessions/.test(reference) && /x-signature/i.test(reference)) break;
      await page.waitForTimeout(500);
    }
    ok(
      /\/auth\/sessions/.test(reference) && /x-signature/i.test(reference),
      'the developer reference lists real routes and the real signature header',
      reference.replace(/\s+/g, ' ').slice(0, 200),
    );
    await auditAccessibility(page, 'the developer screen');

    await visit(page, '/security', { url: '/security', text: /Two-factor/i });
    await auditAccessibility(page, 'the security screen');
    /**
     * Where the account has been signed in from: this very session, at least.
     */
    let addresses = '';
    for (let attempt = 0; attempt < 20; attempt += 1) {
      addresses = await page.getByTestId('addresses').innerText();
      if (/sign-in/i.test(addresses)) break;
      await page.waitForTimeout(500);
    }
    ok(
      /you, now/i.test(addresses),
      'the security page shows where the account has signed in from, and marks this session’s address',
      addresses.replace(/\s+/g, ' ').slice(0, 200),
    );
    /**
     * A key, minted through the page. The secret appears once, in a box the
     * page marks, and nothing else on the page carries it afterwards — which
     * is the one property of this feature worth driving a browser to prove.
     */
    const securityBody = await page.locator('body').innerText();
    ok(
      /API keys/i.test(securityBody) && /Create key/i.test(securityBody),
      'the security page offers API keys beside sessions',
      securityBody.slice(0, 300),
    );
    await page.getByPlaceholder(/What will use it/i).fill('smoke bot');
    await page
      .locator('label', { hasText: /^positions\.read$/ })
      .locator('input[type="checkbox"]')
      .check();
    await page.locator('input[autocomplete="current-password"]').fill(PASSWORD);
    await page.getByRole('button', { name: /Create key/i }).click();
    const secretBox = page.getByTestId('api-key-secret');
    const minted = await secretBox.waitFor({ timeout: 10_000 }).then(
      () => true,
      () => false,
    );
    ok(minted, 'a key can be minted from the security page');
    const secret = minted ? (await secretBox.locator('pre').innerText()).trim() : '';
    ok(
      /^tpk_[A-Za-z0-9]{12}_[A-Za-z0-9_-]{43}$/.test(secret),
      'the minted key has its shape',
      secret.slice(0, 20),
    );
    await page.getByRole('button', { name: /I have saved it/i }).click();
    const afterwards = await page.locator('body').innerText();
    ok(
      secret !== '' && !afterwards.includes(secret) && afterwards.includes(secret.slice(0, 16)),
      'once dismissed, the page shows the fingerprint and never the secret again',
      afterwards.slice(0, 200),
    );
    /**
     * The security feed is the same page, on real rows: the sign-in that
     * opened this browser session and the key minted a moment ago must both
     * be there, in the person's words rather than as enum codes.
     */
    await page.reload({ waitUntil: 'domcontentloaded' });
    const feed = page.getByTestId('security-events');
    const feedShown = await feed
      .getByText(/API key created/i)
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    const feedBody = feedShown ? await feed.innerText() : '';
    ok(
      feedShown && /Signed in/i.test(feedBody),
      'the security page lists the sign-in and the minted key in its feed',
      feedBody.replace(/\s+/g, ' ').slice(0, 200),
    );
    await visit(page, '/settings', { url: '/settings', text: /One-click/i });
    await auditAccessibility(page, 'the settings screen');

    /**
     * The dark theme, chosen the way a trader chooses it and then audited
     * like the light one, which is the default (18 December: the day desk of
     * TradingView, TradeLocker and Bitget). Contrast is the thing a second
     * palette breaks, and axe measures contrast; a theme only looked at in
     * screenshots is a theme whose muted text was never measured. The choice
     * is per browser, so it is put back afterwards for the rest of the walk.
     */
    {
      await page.getByRole('radio', { name: 'Dark' }).click();
      const applied = await page.locator('html').getAttribute('data-theme');
      // A reload proves the boot script, not only the click handler, sets it.
      await page.reload();
      const afterReload = await page.locator('html').getAttribute('data-theme');
      const background = await page.evaluate<string>(
        'getComputedStyle(document.body).backgroundColor',
      );
      ok(
        applied === 'dark' && afterReload === 'dark' && background === 'rgb(12, 14, 21)',
        'the dark theme is chosen in settings, survives a reload, and repaints the page',
        `${applied} → ${afterReload}, body ${background}`,
      );
      await auditAccessibility(page, 'the settings screen, dark');
      await visit(page, '/terminal', { url: '/terminal' });
      await screenshot(page, 'terminal-dark');
      await auditAccessibility(page, 'the terminal, dark');
      await visit(page, '/settings', { url: '/settings', text: /One-click/i });
      await page.getByRole('radio', { name: 'Light' }).click();
      await page
        .waitForFunction("document.documentElement.dataset.theme === 'light'", undefined, {
          timeout: 5_000,
        })
        .catch(() => undefined);
      const back = await page.evaluate<string>('getComputedStyle(document.body).backgroundColor');
      ok(
        back === 'rgb(238, 241, 246)',
        'the light theme, the default, comes back when chosen again',
        `body ${back}`,
      );
    }

    /**
     * English only, by the owner's decision (19 November): the Persian
     * dictionary stays in the code, unoffered, and no screen offers a choice.
     */
    {
      const offered = await page.getByRole('radio', { name: 'فارسی' }).count();
      const lang = await page.locator('html').getAttribute('lang');
      ok(
        offered === 0 && lang === 'en',
        'the interface is English and offers no other language',
        `${offered} switch(es), lang ${lang}`,
      );
    }

    console.log('\n  As an administrator\n');
    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminContext.newPage();
    await signIn(adminPage, people.admin.email);
    /**
     * The build status page, which every trader reaches from the terminal's
     * header. It said "up · undefineds" in production — the liveness probe was
     * read without unwrapping its envelope — beside a hand-typed phase list
     * from a retired plan. Now it states builds, so the check is that it
     * states them: a number of seconds, a twelve-character build on each half.
     */
    await visit(adminPage, '/status', { url: '/status', text: /Build status/ });
    const status = await adminPage.getByTestId('build-status').innerText();
    ok(
      /up \d+s · build [0-9a-f]{12}|up \d+s · build unknown/.test(status) &&
        !/undefined/.test(status),
      'the build status page says how long the API has been up and which build it is',
      status.replace(/\s+/g, ' ').slice(0, 200),
    );

    await visit(adminPage, '/admin', { url: '/admin/overview' });
    await auditAccessibility(adminPage, 'the admin overview');

    /**
     * The kill switch, both ways, in a browser.
     *
     * The overview read `trading.halted`, which the API has never sent: it said
     * "Open" while trading was halted, and its one button said "Halt new risk"
     * in both states — so on a halted platform it halted again, and nobody
     * could resume from the console. Halted here, and resumed, by the buttons
     * an operator would press; the state line has to follow each press.
     */
    const tradingState = adminPage.locator('section', { hasText: /^Trading/ }).first();
    const press = async (label: RegExp, reason: string) => {
      await adminPage.getByRole('button', { name: label }).click();
      await adminPage.getByRole('textbox').first().fill(reason);
      await adminPage.getByRole('button', { name: /^Confirm$/ }).click();
    };
    await press(/Halt new risk/, 'smoke: proving the switch');
    const haltedShown = await tradingState
      .getByText(/^Halted$/)
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    const resumeOffered = await adminPage
      .getByRole('button', { name: /Resume trading/ })
      .isVisible();
    ok(
      haltedShown && resumeOffered,
      'halting from the overview shows "Halted" and offers to resume',
      (await tradingState.innerText()).replace(/\s+/g, ' ').slice(0, 160),
    );
    if (resumeOffered) await press(/Resume trading/, 'smoke: the switch works both ways');
    const openShown = await tradingState
      .getByText(/^Open$/)
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    ok(
      openShown,
      'resuming from the overview shows "Open" again',
      (await tradingState.innerText()).replace(/\s+/g, ' ').slice(0, 160),
    );

    /**
     * An action a role does not hold is offered disabled, and says why.
     *
     * Support reads people and may not change them. Before every admin
     * mutation carried its route's capability, the people screen offered
     * support Suspend and Sign out, and the first they heard of the rule was a
     * 403. Now each such control is disabled and names `users.manage`.
     */
    {
      const supportContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const supportPage = await supportContext.newPage();
      await signIn(supportPage, people.support.email);
      await visit(supportPage, '/admin/people', { url: '/admin/people' });
      const refused = supportPage.locator('button[data-requires="users.manage"]');
      const shown = await refused
        .first()
        .waitFor({ timeout: 10_000 })
        .then(
          () => true,
          () => false,
        );
      const count = await refused.count();
      let disabled = true;
      for (let index = 0; index < count; index += 1) {
        if (!(await refused.nth(index).isDisabled())) disabled = false;
      }
      ok(
        shown && count > 0 && disabled,
        'support sees the people screen with every change it may not make disabled, naming users.manage',
        `${count} refused control(s)`,
      );
      await supportContext.close();
    }

    await visit(adminPage, '/admin/people', { url: '/admin/people' });
    await auditAccessibility(adminPage, 'the admin people screen');
    await visit(adminPage, `/admin/people/${people.userId}`, {
      url: `/admin/people/${people.userId}`,
      text: new RegExp(people.trader.email.replace(/[.@+]/g, '.')),
    });
    await visit(adminPage, '/admin/accounts', { url: '/admin/accounts' });
    await auditAccessibility(adminPage, 'the accounts screen');
    if (people.accountId !== null) {
      await visit(adminPage, `/admin/accounts/${people.accountId}`, {
        url: `/admin/accounts/${people.accountId}`,
        text: new RegExp(people.trader.email.replace(/[.@+]/g, '.')),
      });
    }
    await visit(adminPage, '/admin/instruments', { url: '/admin/instruments' });
    await auditAccessibility(adminPage, 'the instruments screen');
    // Adding an instrument from the screen: created suspended, in the database.
    let addedInstrument: string | null = null;
    {
      // Six characters, like every instrument the watchlist is sized for.
      const code = `S${Date.now().toString(36).slice(-5).toUpperCase()}`;
      await adminPage.getByTestId('add-instrument-open').click();
      const form = adminPage.getByTestId('add-instrument');
      await form.getByRole('button', { name: 'Crypto (like BTCUSD)' }).click();
      await form.getByTestId('add-instrument-code').fill(code);
      await form.getByTestId('add-instrument-description').fill('Smoke coin vs US Dollar');
      await form
        .getByTestId('add-instrument-reason')
        .fill('smoke: adding an instrument from the screen');
      await form.getByTestId('add-instrument-save').click();
      const said = await form
        .getByRole('status')
        .innerText({ timeout: 10_000 })
        .catch(() => '');
      const stored = await prisma.symbol.findUnique({ where: { code } });
      ok(
        said.includes(code) && stored !== null && !stored.enabled,
        'an administrator adds an instrument from the screen, and it is stored suspended',
        `${said} · stored ${stored === null ? 'no' : `enabled=${stored.enabled}`}`,
      );
      await auditAccessibility(adminPage, 'adding an instrument');
      addedInstrument = code;
    }
    // Market data: every instrument, with where its price comes from. With no
    // live source configured in the smoke run, each says "simulator".
    await visit(adminPage, '/admin/market-data', { url: '/admin/market-data' });
    {
      const symbolsHeld = await prisma.symbol.count();
      const rows = adminPage.getByTestId('market-data-row');
      await rows.first().waitFor({ timeout: 10_000 });
      const shown = await rows.count();
      const simulated = await adminPage
        .getByTestId('market-data-row')
        .filter({ hasText: /simulator|none/ })
        .count();
      ok(
        shown === symbolsHeld && simulated === shown,
        'the market data screen lists every instrument and names its price source',
        `${shown} rows · ${symbolsHeld} instruments · ${simulated} priced by the simulator`,
      );
    }
    await auditAccessibility(adminPage, 'the market data screen');
    // Removed again, once the market data screen has shown it: it would
    // otherwise sit in every later run's watchlist.
    if (addedInstrument !== null) await removeInstrument(prisma, addedInstrument);
    await visit(adminPage, '/admin/risk', { url: '/admin/risk' });
    await auditAccessibility(adminPage, 'the risk console');
    await visit(adminPage, '/admin/reconciliation', { url: '/admin/reconciliation' });
    await auditAccessibility(adminPage, 'the reconciliation screen');
    /**
     * The venue tab renders and says the honest thing when there is nothing.
     *
     * Checked for its *wording* rather than merely that it loads: an empty list
     * here means the last run found nothing, which is not the same as anybody
     * having looked recently — and a screen that implies otherwise is the whole
     * failure this feature exists to avoid.
     */
    await adminPage.getByRole('tab', { name: /Against the venue/i }).click();
    let venueBody = '';
    for (let attempt = 0; attempt < 30; attempt++) {
      venueBody = await adminPage.locator('body').innerText();
      if (/disagreement|Runs tab/i.test(venueBody)) break;
      await adminPage.waitForTimeout(500);
    }
    ok(
      /Runs tab says when that was\s+last checked/i.test(venueBody.replace(/\s+/g, ' ')) ||
        /disagreement\(s\)/i.test(venueBody),
      'the venue tab distinguishes "nothing disagrees" from "nobody has looked"',
      venueBody.replace(/\s+/g, ' ').slice(0, 220),
    );
    await auditAccessibility(adminPage, 'the venue-disagreement tab');
    await visit(adminPage, '/admin/payments', {
      url: '/admin/payments',
      text: /Awaiting confirmation/i,
    });
    await auditAccessibility(adminPage, 'the payments screen');
    // Nothing in the menu leads here while the firm verifies nobody; an old link says so.
    await visit(adminPage, '/admin/kyc', {
      url: '/admin/kyc',
      text: /switched off for this firm/i,
    });
    ok(
      (await adminPage.locator('a[href="/admin/kyc"]').count()) === 0,
      'the admin menu has no verification section while the firm verifies nobody',
    );
    await visit(adminPage, '/admin/withdrawals', {
      url: '/admin/withdrawals',
      text: /In flight/i,
    });
    await auditAccessibility(adminPage, 'the withdrawals queue');
    /**
     * The firm's book. What is checked is not that a table renders but that it
     * shows *another* account's order — the whole point of the screen is that
     * it is not account-scoped, and a blotter that quietly showed only the
     * reader's own orders would look identical.
     */
    /**
     * One real order, placed by the trader over the real path, so the book has
     * something in it that is not the reader's own.
     */
    await openMarketToday(people.admin.email);
    await placeOneOrder(people.trader.email);

    /**
     * An order's trail, opened from the trader's Orders tab once the trader
     * has an order (the one just placed): the first step is the order being
     * placed, and the steps shown are the database's events for that order.
     * Audited open.
     */
    {
      await visit(page, '/history', { url: '/history', text: /Trades/i });
      await page.getByRole('tab', { name: /^Orders$/ }).click();
      const toggle = page.getByRole('button', { name: /^Show the trail of the / }).first();
      await toggle.waitFor({ timeout: 10_000 }).catch(() => undefined);
      if ((await toggle.count()) === 0) {
        ok(
          false,
          "an order's trail opens from the Orders tab",
          `no order to open · ${page.url()} · ${(await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300)}`,
        );
      } else {
        await toggle.click();
        const trail = page.getByTestId('order-trail');
        await trail.waitFor({ timeout: 10_000 }).catch(() => undefined);
        const steps = (await trail.count()) === 0 ? [] : await trail.locator('li').allInnerTexts();
        const newest = await prisma.order.findFirst({
          where: { account: { user: { email: people.trader.email } } },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        });
        const recorded =
          newest === null ? -1 : await prisma.orderEvent.count({ where: { orderId: newest.id } });
        ok(
          steps.length > 0 && steps.length === recorded && /Placed/.test(steps[0] ?? ''),
          "an order's trail opens from the Orders tab, step for step with the database",
          `${steps.length} shown / ${recorded} recorded · ${(steps[0] ?? '').replace(/\s+/g, ' ')}`,
        );
        await auditAccessibility(page, 'an open order trail');
      }

      /**
       * The history's headline is a sum of the rows under it. Held to the
       * database's own sum, because a total nobody checks is decoration.
       */
      await page.getByRole('tab', { name: /^Trades$/ }).click();
      const traded = await prisma.trade.aggregate({
        where: { account: { user: { email: people.trader.email } } },
        _sum: { netPnl: true },
        _count: true,
      });
      const headline = page.getByTestId('history-summary');
      if (traded._count > 0) await headline.waitFor({ timeout: 10_000 }).catch(() => undefined);
      const said = (await headline.count()) === 0 ? '' : await headline.innerText();
      const net = Number(traded._sum.netPnl ?? 0).toFixed(2);
      ok(
        traded._count === 0
          ? said === ''
          : said.replace(/[$,+]/g, '').includes(net) && said.includes(`${traded._count} trade`),
        "the history's headline is the sum of the account's closed trades",
        `${traded._count} trades, net ${net} · "${said.replace(/\s+/g, ' ').slice(0, 80)}"`,
      );
    }

    /**
     * The Logs tab is the account's order events, compared with the database:
     * as many lines as the first page of stored events, and the top line is
     * the newest event's order. Read once the trader has an order (the one
     * placed above) — on the terminal, the only screen with the tab.
     */
    {
      await visit(page, '/terminal', { url: '/terminal' });
      await page.getByRole('tab', { name: /^Logs$/ }).click();
      const log = page.getByTestId('order-log');
      await log.waitFor({ timeout: 10_000 }).catch(() => undefined);
      const account = await prisma.account.findFirst({
        where: { user: { email: people.trader.email } },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      const events =
        account === null
          ? []
          : await prisma.orderEvent.findMany({
              where: { order: { accountId: account.id } },
              orderBy: [{ createdAt: 'desc' }, { seq: 'desc' }, { id: 'desc' }],
              take: 50,
              select: { order: { select: { symbol: { select: { code: true } } } } },
            });
      const shown = (await log.count()) === 0 ? 0 : await log.locator('tbody tr').count();
      const top = shown === 0 ? '' : ((await log.locator('tbody tr').first().textContent()) ?? '');
      ok(
        events.length > 0 && shown === events.length && top.includes(events[0]!.order.symbol.code),
        "the Logs tab lists the account's order events, newest first",
        `${shown} shown / ${events.length} stored · top "${top.slice(0, 80)}"`,
      );
      await auditAccessibility(page, 'the Logs tab');
    }

    /**
     * Analytics: the trader's closed trades in the last three months, as the
     * server counts them, against the database's count — and audited.
     */
    {
      await visit(page, '/analytics', { url: '/analytics', text: /Analytics/i });
      const view = page.getByTestId('performance');
      await view.waitFor({ timeout: 10_000 }).catch(() => undefined);
      await page
        .getByText(/No trades closed in this period|Net result/)
        .first()
        .waitFor({ timeout: 10_000 })
        .catch(() => undefined);
      const account = await prisma.account.findFirst({
        where: { user: { email: people.trader.email } },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      const since = new Date();
      since.setUTCMonth(since.getUTCMonth() - 3);
      const closed =
        account === null
          ? -1
          : await prisma.trade.count({
              where: { accountId: account.id, exitTime: { gte: since } },
            });
      const text = (await view.count()) === 0 ? '' : await view.innerText();
      const shownTrades = /TRADES\s+(\d+)/i.exec(text)?.[1];
      ok(
        closed === 0
          ? /No trades closed in this period/.test(text)
          : shownTrades === String(closed),
        "the Analytics page counts the account's closed trades as the database does",
        `${closed} closed · shown ${shownTrades ?? (text.replace(/\s+/g, ' ').slice(0, 80) || '—')}`,
      );
      await auditAccessibility(page, 'the analytics screen');
    }

    await visit(adminPage, '/admin/book', { url: '/admin/book' });
    await auditAccessibility(adminPage, 'the firm book');
    const book = adminPage.getByTestId('book-panel');
    await book.waitFor({ timeout: 10_000 });
    let bookBody = '';
    for (let attempt = 0; attempt < 30; attempt++) {
      bookBody = await book.innerText();
      if (bookBody.includes(people.trader.email)) break;
      await adminPage.waitForTimeout(500);
    }
    ok(
      bookBody.includes(people.trader.email) && /XAUUSD/.test(bookBody),
      "the firm's book shows another account's orders, with whose account they are",
      bookBody.replace(/\s+/g, ' ').slice(0, 200),
    );

    await book
      .getByRole('button', { name: /^History$/ })
      .first()
      .click();
    const history = adminPage.getByTestId('order-history');
    await history.waitFor({ timeout: 10_000 });
    let historyBody = '';
    for (let attempt = 0; attempt < 30; attempt++) {
      historyBody = await history.innerText();
      if (/CREATED/.test(historyBody)) break;
      await adminPage.waitForTimeout(500);
    }
    ok(
      /CREATED/.test(historyBody),
      'one order\u2019s own events answer what happened to it',
      historyBody.replace(/\s+/g, ' ').slice(0, 160),
    );

    /**
     * The position that order opened, managed from the terminal in the
     * trader's own unit. "$5 of risk" is typed; what must reach the database
     * is the *price* that resolves to — 0.01 lots of a 100-ounce contract is
     * one dollar of result per dollar of price, so the stop sits exactly $5
     * below the entry. Checked against the row rather than the screen: a
     * screen that printed the right price and sent the digits typed would set
     * a stop of 5 on gold, and only the database would know.
     */
    await visit(page, '/terminal', { url: '/terminal' });
    await page
      .getByRole('button', { name: /^Manage$/ })
      .first()
      .click();
    // Scoped to the editor: the ticket beside it has a "Stop loss" of its own.
    const editor = page.getByTestId('position-editor');
    await editor.getByLabel('Stop loss unit').selectOption('money');
    await editor.getByLabel('Stop loss', { exact: true }).fill('5');
    const stopReadout = await editor.getByTestId('stop-loss-readout').innerText();
    await screenshot(page, 'terminal position editor');
    await editor.getByRole('button', { name: /Apply levels/ }).click();
    let managed: { entryPrice: unknown; stopLoss: unknown } | null = null;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      managed = await prisma.position.findFirst({
        where: { account: { user: { email: people.trader.email } }, status: 'OPEN' },
        select: { entryPrice: true, stopLoss: true },
      });
      if (managed?.stopLoss != null) break;
      await page.waitForTimeout(500);
    }
    const expectedStop =
      managed === null ? null : (Number(String(managed.entryPrice)) - 5).toFixed(2);
    const storedStop =
      managed?.stopLoss == null ? null : Number(String(managed.stopLoss)).toFixed(2);
    ok(
      expectedStop !== null && storedStop === expectedStop && stopReadout.includes('-$5.00'),
      'a stop entered as money reaches the database as the price it resolves to',
      `entry ${String(managed?.entryPrice)} → stop ${String(managed?.stopLoss)} (readout: ${stopReadout.replace(/\s+/g, ' ').slice(0, 120)})`,
    );
    await auditAccessibility(page, 'the position editor');

    /**
     * The chart's own trading surface. The stop just set is drawn with a tag
     * naming it and what it would lose; and the quick-trade box over the
     * chart, unarmed, hands a press to the ticket to confirm — armed (after
     * its own question), one double click is exactly one order.
     */
    {
      // The position is in gold; its levels are drawn on gold's chart.
      // On the code itself: the row selects, its prices stage orders.
      await page
        .getByTestId('watchlist-rows')
        .locator('tr', { hasText: 'XAUUSD' })
        .first()
        .getByText('XAUUSD', { exact: true })
        .click();
      const stopTag = page.locator('[data-testid="level-tag"][data-kind="STOP_LOSS"]').first();
      const tagged = await stopTag
        .waitFor({ timeout: 10_000 })
        .then(() => true)
        .catch(() => false);
      const tagText = tagged ? (await stopTag.innerText()).replace(/\s+/g, ' ') : '';
      ok(
        tagged && /SL /.test(tagText) && /-\$/.test(tagText),
        'a position’s stop is tagged on the chart with its level and what it would lose',
        tagText,
      );

      const box = page.getByTestId('quick-trade-box');
      const shown = await box
        .waitFor({ timeout: 10_000 })
        .then(() => true)
        .catch(() => false);
      const ordersBefore = await prisma.order.count({
        where: { account: { user: { email: people.trader.email } } },
      });
      let staged = false;
      let armedOne = false;
      let detail = `box shown ${shown}`;
      if (shown) {
        await box.getByTestId('quick-trade-sell').click();
        staged = await page
          .getByTestId('ticket-confirm')
          .waitFor({ timeout: 5_000 })
          .then(() => true)
          .catch(() => false);
        const stagedCount = await prisma.order.count({
          where: { account: { user: { email: people.trader.email } } },
        });
        staged = staged && stagedCount === ordersBefore;
        await page
          .getByRole('button', { name: /^Cancel$/ })
          .first()
          .click();

        await box.getByTestId('quick-trade-arm').click();
        await box.getByTestId('quick-trade-arm-yes').click();
        // A stop and a target in points from the fill, sent with the order.
        // The levels fold away until asked for; open them first.
        if (!(await box.getByTestId('quick-trade-sl').isVisible())) {
          await box.getByTestId('quick-trade-levels').click();
        }
        await box.getByTestId('quick-trade-sl').fill('500');
        await box.getByTestId('quick-trade-tp').fill('1000');
        await screenshot(page, 'terminal quick trade armed');
        await box.getByTestId('quick-trade-buy').dblclick();
        let after = ordersBefore;
        for (let attempt = 0; attempt < 20 && after === ordersBefore; attempt += 1) {
          await page.waitForTimeout(500);
          after = await prisma.order.count({
            where: { account: { user: { email: people.trader.email } } },
          });
        }
        await page.waitForTimeout(1_000);
        after = await prisma.order.count({
          where: { account: { user: { email: people.trader.email } } },
        });
        armedOne = after === ordersBefore + 1;
        await page.waitForTimeout(1_500);
        // Two trades on one chart now: each numbered, each line its own.
        const numbered = await page
          .getByTestId('position-chip')
          .allInnerTexts()
          .then((texts) => texts.filter((text) => /#\d /.test(text)).length);
        ok(
          numbered >= 2,
          'several trades on one chart are numbered, each chip on its own line',
          `${numbered} numbered chip(s)`,
        );
        await screenshot(page, 'terminal two positions on one chart');
        const sent = await prisma.position.findFirst({
          where: { account: { user: { email: people.trader.email } }, status: 'OPEN' },
          orderBy: { openedAt: 'desc' },
          select: { entryPrice: true, stopLoss: true, takeProfit: true },
        });
        const entry = Number(String(sent?.entryPrice));
        // Both levels come from the price at the press, so their gap is exact
        // (15.00 = 1500 points) even if the fill moved a tick from it.
        const sl = Number(String(sent?.stopLoss));
        const tp = Number(String(sent?.takeProfit));
        const levelsOk =
          sent?.stopLoss != null &&
          sent.takeProfit != null &&
          sl < entry &&
          entry < tp &&
          Math.abs(tp - sl - 15) < 0.001;
        ok(
          levelsOk,
          'the quick-trade box sends its stop and target, 500 and 1000 points from the fill',
          `entry ${String(sent?.entryPrice)} · SL ${String(sent?.stopLoss)} · TP ${String(sent?.takeProfit)}`,
        );
        await box.getByTestId('quick-trade-sl').fill('');
        await box.getByTestId('quick-trade-tp').fill('');
        detail = `unarmed press staged ${staged} · armed double click: orders ${ordersBefore} → ${after}`;
        // Disarm, so the rest of the walk sees the terminal as it was.
        await box.getByTestId('quick-trade-arm').click();
      }
      ok(
        shown && staged && armedOne,
        'the chart’s quick-trade box stages a press for confirmation, and armed sends exactly one order',
        detail,
      );
    }

    /**
     * The terminal on a phone: one screen at a time behind a tab bar, the
     * two prices and a lot size under the chart, the positions as cards.
     * What is checked is what a phone gets wrong: a page wider than the
     * screen, a buy button that sends without asking, and a card list that
     * disagrees with the book.
     */
    {
      /**
       * The stop-and-target box at a desktop width: it opens beside the chip
       * that was clicked — inside the chart, its right edge at the chip's —
       * and Escape puts it away without sending anything.
       */
      const deskChip = page.getByTestId('position-chip').first();
      if ((await deskChip.count()) > 0) {
        await deskChip.getByTestId('position-chip-toggle').click();
        const box = page.getByTestId('sltp-editor');
        await box.waitFor({ timeout: 5_000 });
        await page.waitForTimeout(300);
        await screenshot(page, 'terminal-sltp-editor-desk');
        const chipBox = await deskChip.boundingBox();
        const editorBox = await box.boundingBox();
        const chartBox = await page.getByTestId('position-chips').boundingBox();
        const beside =
          chipBox !== null &&
          editorBox !== null &&
          chartBox !== null &&
          Math.abs(chipBox.x + chipBox.width - (editorBox.x + editorBox.width)) < 2 &&
          editorBox.y >= chartBox.y - 1 &&
          editorBox.y + editorBox.height <= chartBox.y + chartBox.height + 1 &&
          editorBox.width <= 260;
        await box.getByTestId('sltp-sl').focus();
        await page.keyboard.press('Escape');
        const dismissed = await box
          .waitFor({ state: 'detached', timeout: 3_000 })
          .then(() => true)
          .catch(() => false);
        ok(
          beside && dismissed,
          'the stop-and-target box opens beside its chip, inside the chart, and Escape closes it',
          `chip ${JSON.stringify(chipBox)} box ${JSON.stringify(editorBox)} dismissed ${String(dismissed)}`,
        );
      }

      await page.setViewportSize({ width: 390, height: 844 });
      const phone = page.getByTestId('phone');
      const shown = await phone
        .waitFor({ timeout: 10_000 })
        .then(() => true)
        .catch(() => false);
      const quick = await page
        .getByTestId('quick-trade')
        .isVisible()
        .catch(() => false);
      const overflow = await page.evaluate<number>(
        '(() => document.documentElement.scrollWidth - window.innerWidth)()',
      );
      ok(
        shown && quick && overflow <= 0,
        'on a phone the terminal is one screen behind a tab bar, with the quick ticket under the chart, and nothing wider than the screen',
        `phone layout ${shown} · quick ticket ${quick} · ${overflow}px wider than the screen`,
      );
      await screenshot(page, 'terminal phone chart');
      await auditAccessibility(page, 'the terminal on a phone');

      // Choosing an instrument from the header's list.
      await phone.getByRole('button', { name: /, change instrument$/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Select instrument' });
      await sheet.getByRole('textbox').fill('XAU');
      await sheet
        .getByRole('button', { name: /XAUUSD/ })
        .first()
        .click();
      const picked = await phone
        .getByRole('button', { name: 'XAUUSD, change instrument' })
        .waitFor({ timeout: 5_000 })
        .then(() => true)
        .catch(() => false);
      ok(
        picked,
        'the phone header changes instrument from its searchable list',
        `XAUUSD picked: ${picked}`,
      );

      // The open gold position, marked on the chart at its entry, with a
      // close button that asks — and Cancel leaves it open.
      const goldOpen = await prisma.position.count({
        where: {
          account: { user: { email: people.trader.email } },
          status: 'OPEN',
          symbol: { code: 'XAUUSD' },
        },
      });
      let chips = -1;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        chips = await page.getByTestId('position-chip').count();
        if (chips === goldOpen) break;
        await page.waitForTimeout(250);
      }
      let asked = false;
      if (chips > 0) {
        await page
          .getByRole('button', { name: /^Close the .* XAUUSD position$/ })
          .first()
          .click();
        asked = await page
          .getByTestId('position-chip')
          .first()
          .getByRole('button', { name: 'Cancel' })
          .isVisible();
        await page
          .getByTestId('position-chip')
          .first()
          .getByRole('button', { name: 'Cancel' })
          .click();
      }
      const stillOpen = await prisma.position.count({
        where: {
          account: { user: { email: people.trader.email } },
          status: 'OPEN',
          symbol: { code: 'XAUUSD' },
        },
      });
      ok(
        chips === goldOpen && (chips === 0 || asked) && stillOpen === goldOpen,
        'each open position is marked on the chart at its entry, and its close button asks first',
        `${chips} chips · ${goldOpen} open gold positions · asked ${asked} · open after Cancel ${stillOpen}`,
      );
      await screenshot(page, 'terminal phone chart position');

      // Tapping a chip opens the position's editor: SL and TP fields, Save
      // and Cancel. Nothing is sent before Save; a refusal keeps the editor
      // open with the server's reason and leaves the row untouched; an
      // accepted save reaches the database and closes the editor.
      if (chips > 0) {
        const chip = page.getByTestId('position-chip').first();
        const positionId = (await chip.getAttribute('data-position-id')) ?? '';
        await chip.getByTestId('position-chip-toggle').click();
        const editor = page.getByTestId('sltp-editor');
        const opened = await editor
          .waitFor({ timeout: 5_000 })
          .then(() => true)
          .catch(() => false);
        await page.waitForTimeout(300);
        await screenshot(page, 'terminal-sltp-editor');
        const row = () => prisma.position.findUniqueOrThrow({ where: { id: positionId } });
        const before = await row();
        const kind = before.stopLoss === null ? 'sl' : before.takeProfit === null ? 'tp' : null;
        const saveDisabled = await editor.getByTestId('sltp-save').isDisabled();
        ok(
          opened && saveDisabled,
          'tapping a position on the chart opens its SL/TP editor, with nothing to save yet',
          `editor ${opened} · Save disabled ${saveDisabled} · free level ${kind ?? 'none'}`,
        );
        await screenshot(page, 'terminal phone sltp editor');

        // An impossible level is caught before sending.
        await editor.getByTestId('sltp-sl').fill('abc');
        const caught =
          (await editor.getByTestId('sltp-save').isDisabled()) &&
          (await editor.getByText('Not a price.').count()) > 0;
        await editor.getByTestId('sltp-sl').fill(before.stopLoss?.toString() ?? '');
        ok(
          caught,
          'a value that is not a price is caught in the editor, and Save stays off',
          `caught ${caught}`,
        );

        if (kind !== null) {
          const field = kind === 'sl' ? 'stopLoss' : 'takeProfit';
          await page.route('**/api/v1/positions/*', async (route) => {
            if (route.request().method() !== 'PATCH') return route.fallback();
            await route.fulfill({
              status: 422,
              contentType: 'application/json',
              body: JSON.stringify({
                ok: false,
                error: { code: 'INVALID_STOP_LOSS', message: 'Smoke: level refused by the server' },
              }),
            });
          });
          await editor.getByTestId(`sltp-add-${kind}`).click();
          const proposed = await editor.getByTestId(`sltp-${kind}`).inputValue();
          await editor.getByTestId('sltp-save').click();
          const refused = await editor
            .getByTestId('sltp-error')
            .innerText({ timeout: 5_000 })
            .catch(() => '');
          const stillOpen = await editor.isVisible();
          const untouched = (await row())[field] === null;
          await page.unroute('**/api/v1/positions/*');
          ok(
            refused.includes('Smoke: level refused by the server') && stillOpen && untouched,
            'a level the server refuses keeps the editor open with the server’s reason, and changes nothing',
            `reason "${refused}" · editor open ${stillOpen} · database unchanged ${untouched}`,
          );

          await editor.getByTestId('sltp-save').click();
          let stored: string | null = null;
          for (let attempt = 0; attempt < 40 && stored === null; attempt += 1) {
            const value = (await row())[field];
            stored = value === null ? null : value.toString();
            if (stored === null) await page.waitForTimeout(150);
          }
          const closed = await editor
            .waitFor({ state: 'detached', timeout: 5_000 })
            .then(() => true)
            .catch(() => false);
          ok(
            stored !== null && Number(stored) === Number(proposed) && closed,
            'Save sends the level, the database holds it, and the editor closes on the answer',
            `proposed ${proposed} · stored ${stored ?? 'nothing'} · editor closed ${closed}`,
          );

          // Opened again, it shows the server's value; Cancel sends nothing.
          await chip.getByTestId('position-chip-toggle').click();
          const shown = await editor.getByTestId(`sltp-${kind}`).inputValue();
          await editor.getByTestId('sltp-cancel').click();
          ok(
            Number(shown) === Number(stored),
            'reopened, the editor shows the level the server holds',
            `shown ${shown} · stored ${stored}`,
          );
        }
        await screenshot(page, 'terminal phone chart position saved');
      }

      // Sell stages; the Trade screen asks before anything is sent.
      const ordersBefore = await prisma.order.count({
        where: { account: { user: { email: people.trader.email } } },
      });
      await page.getByTestId('quick-trade').getByRole('button', { name: /SELL/ }).click();
      const question = await page
        .getByTestId('ticket-confirm')
        .innerText({ timeout: 10_000 })
        .catch(() => '');
      const ordersAfter = await prisma.order.count({
        where: { account: { user: { email: people.trader.email } } },
      });
      ok(
        /SELL .*XAUUSD/.test(question) &&
          /at market/.test(question) &&
          ordersAfter === ordersBefore,
        "the phone's Sell stages the order on the Trade screen, which asks, and sends nothing",
        `${question.replace(/\s+/g, ' ')} · orders ${ordersBefore} → ${ordersAfter}`,
      );
      await page
        .getByRole('button', { name: /^Cancel$/ })
        .first()
        .click();

      // One-tap, armed by the trader: Buy sends at once, through the same
      // server checks. A double tap is one order, and "opened" is said only
      // from the server's answer.
      await phone.getByRole('button', { name: /^Chart/ }).click();
      const oneTap = page.getByTestId('one-tap');
      if (await oneTap.isVisible().catch(() => false)) {
        await oneTap.check();
        const ordersBeforeTap = await prisma.order.count({
          where: { account: { user: { email: people.trader.email } } },
        });
        await page.getByTestId('quick-trade').getByRole('button', { name: /BUY/ }).dblclick();
        const told = await page
          .getByText(/^Opened BUY /)
          .first()
          .waitFor({ timeout: 10_000 })
          .then(() => true)
          .catch(() => false);
        await page.waitForTimeout(1_000);
        const ordersAfterTap = await prisma.order.count({
          where: { account: { user: { email: people.trader.email } } },
        });
        await screenshot(page, 'terminal phone one tap');
        // A routine toast fades by itself after ten seconds.
        await page.waitForTimeout(10_800);
        const faded = (await page.getByText(/^Opened BUY /).count()) === 0;
        ok(
          faded,
          'a routine trade notice fades by itself after ten seconds',
          `still on screen: ${!faded}`,
        );
        await oneTap.uncheck();
        ok(
          told && ordersAfterTap === ordersBeforeTap + 1,
          'armed one-tap: a double tap on Buy is exactly one order, announced from the server’s answer',
          `orders ${ordersBeforeTap} → ${ordersAfterTap} · announced ${told}`,
        );

        // Close half of that position from its chip: one partial close,
        // exactly half, on the lot grid — and a double tap is still one.
        const opened = await prisma.position.findFirst({
          where: {
            account: { user: { email: people.trader.email } },
            status: 'OPEN',
            symbol: { code: 'XAUUSD' },
          },
          orderBy: { openedAt: 'desc' },
        });
        const halfChip = page.locator(`[data-position-id="${opened?.id ?? 'none'}"]`);
        await halfChip.getByTestId('position-chip-toggle').click();
        const half = page.getByTestId('sltp-editor').getByTestId('position-chip-half');
        const offered = await half
          .waitFor({ timeout: 5_000 })
          .then(() => true)
          .catch(() => false);
        const volumeBefore = opened?.volume.toString() ?? '0';
        let asked = '';
        let after = volumeBefore;
        if (offered && opened !== null) {
          asked = ((await half.innerText()).match(/[\d.]+/) ?? [''])[0];
          await half.dblclick();
          for (let attempt = 0; attempt < 40 && after === volumeBefore; attempt += 1) {
            await page.waitForTimeout(150);
            after = (
              await prisma.position.findUniqueOrThrow({ where: { id: opened.id } })
            ).volume.toString();
          }
          await page.waitForTimeout(1_000);
          after = (
            await prisma.position.findUniqueOrThrow({ where: { id: opened.id } })
          ).volume.toString();
        }
        await screenshot(page, 'terminal phone close half');
        ok(
          offered && asked !== '' && Number(volumeBefore) - Number(after) === Number(asked),
          'closing half from the chart closes exactly half, once — a double tap is one close',
          `offered ${offered} · ${volumeBefore} → ${after}, asked ${asked}`,
        );
      } else {
        ok(
          true,
          'one-tap is not offered where the firm has switched quick trading off',
          'switch absent',
        );
      }

      // The positions, as cards: as many as the book holds open.
      await phone.getByRole('button', { name: /^Positions/ }).click();
      await page.getByTestId('phone-positions').waitFor({ timeout: 10_000 });
      const open = await prisma.position.count({
        where: { account: { user: { email: people.trader.email } }, status: 'OPEN' },
      });
      let cards = -1;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        cards = await page.getByTestId('position-card').count();
        if (cards === open) break;
        await page.waitForTimeout(250);
      }
      if (cards > 0) {
        await page.getByTestId('position-card').first().getByRole('button').first().click();
      }
      const actions =
        cards === 0 ||
        (await page
          .getByRole('button', { name: 'Break even' })
          .first()
          .isVisible()
          .catch(() => false));
      ok(
        cards === open && actions,
        "the phone's positions are cards, one per open position in the database, each with its actions",
        `${cards} cards · ${open} open in the database · break-even offered ${actions}`,
      );
      await screenshot(page, 'terminal phone positions');
      await auditAccessibility(page, 'the positions on a phone');

      // Account and settings: who, which accounts (from the database), the
      // selected account's figures, and the sound switch — which is the
      // server's setting, so it lands in the database.
      await phone.getByRole('button', { name: /^Account/ }).click();
      const more = page.getByTestId('phone-account');
      await more.waitFor({ timeout: 10_000 });
      const trader = await prisma.user.findFirstOrThrow({ where: { email: people.trader.email } });
      const accountsHeld = await prisma.account.count({ where: { userId: trader.id } });
      let rows = -1;
      for (let attempt = 0; attempt < 20 && rows !== accountsHeld; attempt += 1) {
        rows = await more.getByTestId('phone-account-row').count();
        if (rows !== accountsHeld) await page.waitForTimeout(250);
      }
      await more
        .getByTestId('phone-profile')
        .getByText(people.trader.email)
        .waitFor({ timeout: 10_000 })
        .catch(() => undefined);
      const named = await more.getByTestId('phone-profile').innerText();
      const soundSwitch = more.getByTestId('sound-enabled');
      await soundSwitch.waitFor({ timeout: 10_000 });
      await page.waitForFunction(
        '(() => { const box = document.querySelector(\'[data-testid="sound-enabled"]\'); return box !== null && !box.closest("fieldset").disabled; })()',
        undefined,
        { timeout: 10_000 },
      );
      const soundBefore = await soundSwitch.isChecked();
      await soundSwitch.click();
      let stored: boolean | null = null;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const row = await prisma.notificationSetting.findFirst({ where: { userId: trader.id } });
        stored = row?.soundEnabled ?? null;
        if (stored === !soundBefore) break;
        await page.waitForTimeout(150);
      }
      await screenshot(page, 'terminal phone account');
      await auditAccessibility(page, 'account and settings on a phone');
      ok(
        rows === accountsHeld && named.includes(people.trader.email) && stored === !soundBefore,
        "the phone's account screen lists the trader's accounts and saves the sound switch to the server",
        `${rows} rows · ${accountsHeld} accounts · email shown ${named.includes(people.trader.email)} · sound ${soundBefore} → ${String(stored)}`,
      );

      // The profile: a number the server refuses is shown with its reason
      // and not stored; a good one, typed with spaces, is stored in E.164.
      await more.getByTestId('phone-profile').click();
      const phoneField = more.getByTestId('profile-phone');
      await phoneField.waitFor({ timeout: 10_000 });
      await phoneField.fill('0912 123 4567');
      await more.getByTestId('profile-save').click();
      const refusedPhone = await more
        .getByRole('alert')
        .first()
        .innerText({ timeout: 5_000 })
        .catch(() => '');
      const notStored =
        (await prisma.user.findUniqueOrThrow({ where: { id: trader.id } })).phone === null ||
        (await prisma.user.findUniqueOrThrow({ where: { id: trader.id } })).phone !== '09121234567';
      await phoneField.fill('+98 912 123 4567');
      await more.getByTestId('profile-save').click();
      let phoneStored: string | null = null;
      for (let attempt = 0; attempt < 40 && phoneStored !== '+989121234567'; attempt += 1) {
        phoneStored = (await prisma.user.findUniqueOrThrow({ where: { id: trader.id } })).phone;
        if (phoneStored !== '+989121234567') await page.waitForTimeout(150);
      }
      ok(
        refusedPhone.includes('international') && notStored && phoneStored === '+989121234567',
        'the profile refuses a number not in international form, and stores a good one as E.164',
        `refusal "${refusedPhone}" · stored ${phoneStored ?? 'nothing'}`,
      );

      // The connection: lost, then back — said on screen both times.
      for (const socket of terminalSockets.splice(0)) await socket.close();
      const lostShown = await page
        .getByText('Connection lost — reconnecting…')
        .waitFor({ timeout: 30_000 })
        .then(() => true)
        .catch(() => false);
      const backShown = await page
        .getByText('Connection restored')
        .waitFor({ timeout: 30_000 })
        .then(() => true)
        .catch(() => false);
      await screenshot(page, 'terminal phone reconnected');
      ok(
        lostShown && backShown,
        'losing the connection is said on screen, and so is getting it back',
        `lost shown ${lostShown} · restored shown ${backShown}`,
      );

      // The smallest phone still in use (320 × 568): nothing wider than the
      // screen on the chart or the account screen, and Buy and Sell visible.
      await page.setViewportSize({ width: 320, height: 568 });
      const widest: string[] = [];
      for (const tab of ['Chart', 'Account'] as const) {
        await phone.getByRole('button', { name: new RegExp(`^${tab}`) }).click();
        await page.waitForTimeout(400);
        const over = await page.evaluate<number>(
          '(() => document.documentElement.scrollWidth - window.innerWidth)()',
        );
        widest.push(`${tab} ${over}px`);
      }
      await phone.getByRole('button', { name: /^Chart/ }).click();
      // Chart opened again: the positions are marked on it again.
      const chipsAgain = await page
        .getByTestId('position-chip')
        .first()
        .waitFor({ timeout: 5_000 })
        .then(() => true)
        .catch(() => false);
      const buyVisible = await page
        .getByTestId('quick-trade')
        .getByRole('button', { name: /BUY/ })
        .isVisible()
        .catch(() => false);
      await screenshot(page, 'terminal phone 320');
      ok(
        widest.every((entry) => entry.endsWith(' 0px') || entry.includes(' -')) &&
          buyVisible &&
          chipsAgain,
        'on a 320-pixel phone nothing is wider than the screen, Buy is on it, and the positions are marked on a chart opened again',
        `${widest.join(' · ')} · Buy visible ${buyVisible} · chips ${chipsAgain}`,
      );

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByTestId('phone').waitFor({ state: 'detached', timeout: 10_000 });
    }

    /**
     * And closed from the same screen as a selection: the row ticked, "Close
     * (1)", the question answered. One command naming the position, and the
     * row in the database says CLOSED with a close reason of MANUAL — the
     * same fact the firm's book read earlier, from the other end.
     */
    await page
      .getByRole('checkbox', { name: /^Select .* XAUUSD$/ })
      .first()
      .check();
    await page.getByRole('button', { name: /^Close \(1\)$/ }).click();
    await page.getByRole('button', { name: /^Close$/ }).click();
    let closedRow: { status: string; closeReason: string | null } | null = null;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      closedRow = await prisma.position.findFirst({
        where: { account: { user: { email: people.trader.email } } },
        orderBy: { openedAt: 'desc' },
        select: { status: true, closeReason: true },
      });
      if (closedRow?.status === 'CLOSED') break;
      await page.waitForTimeout(500);
    }
    ok(
      closedRow?.status === 'CLOSED' && closedRow.closeReason === 'MANUAL',
      'a position ticked and closed as a selection is closed in the database',
      `${closedRow?.status ?? 'no row'} / ${closedRow?.closeReason ?? '—'}`,
    );

    /**
     * The trading week: the model has existed since the beginning and nothing
     * could edit it. Saved whole, and the reason is mandatory.
     */
    await visit(adminPage, '/admin/instruments', { url: '/admin/instruments' });
    await adminPage
      .getByRole('button', { name: /^Edit$/ })
      .first()
      .click();
    const week = adminPage.getByTestId('session-editor');
    await week.waitFor({ timeout: 10_000 });
    await week.getByLabel('Friday closes').fill('21:00');
    await week
      .getByPlaceholder('the venue moved its Friday close')
      .fill('the venue moved its Friday close');
    await week.getByRole('button', { name: /Save the week/i }).click();

    let sessions: { dayOfWeek: number; closeMinute: number }[] = [];
    for (let attempt = 0; attempt < 30; attempt++) {
      sessions = await prisma.marketSession.findMany({ where: { dayOfWeek: 5 } });
      if (sessions[0]?.closeMinute === 1260) break;
      await adminPage.waitForTimeout(500);
    }
    ok(
      sessions[0]?.closeMinute === 1260,
      'an instrument\u2019s trading week can be changed from the console, and it lands',
      String(sessions[0]?.closeMinute),
    );

    await visit(adminPage, '/admin/audit', { url: '/admin/audit' });

    await auditAccessibility(adminPage, 'the audit screen');

    /**
     * Desks: create one, delegate an account to it as a named preset, and
     * check the screen shows what was actually stored.
     *
     * The grant is the sharp edge of this whole feature — one person given
     * power over someone else's money — so what is checked is not that the
     * form submits but that the delegation that came back confers what the
     * preset says it confers, and that the desk book then reports the account.
     */
    await visit(adminPage, '/admin/desks', { url: '/admin/desks' });
    const traderRow = await prisma.user.findFirstOrThrow({
      where: { email: people.trader.email },
    });
    await auditAccessibility(adminPage, 'the desks screen');
    const traderAccount = await prisma.account.findFirstOrThrow({
      where: { userId: traderRow.id },
    });
    const operatorRow = await prisma.user.findFirstOrThrow({
      where: { email: people.admin.email },
    });

    // This run's desk, by name: `.last()` found whichever desk was already listed.
    const deskName = `Smoke desk ${Date.now()}`;
    await adminPage.getByPlaceholder('London desk').fill(deskName);
    await adminPage.getByPlaceholder('user id').fill(operatorRow.id);
    await adminPage.getByRole('button', { name: /Create desk/i }).click();
    const deskRow = adminPage.locator('tr', { hasText: deskName });
    const opened = await deskRow
      .getByRole('button', { name: /^Open$/ })
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    ok(opened, 'a desk can be created from the console');
    await deskRow.getByRole('button', { name: /^Open$/ }).click();

    const detail = adminPage.getByTestId('desk-detail');
    await detail.waitFor({ timeout: 10_000 });
    await detail.getByPlaceholder('account id').fill(traderAccount.id);
    await detail.locator('select').selectOption('MASTER_TRADER');
    await detail.getByRole('button', { name: /^Grant$/ }).click();

    let deskBody = '';
    for (let attempt = 0; attempt < 30; attempt++) {
      deskBody = await detail.innerText();
      if (deskBody.includes(traderAccount.number)) break;
      await adminPage.waitForTimeout(500);
    }
    ok(
      deskBody.includes(traderAccount.number) && /Trader/.test(deskBody),
      'an account is delegated to a desk as a named preset, and the desk shows it',
      deskBody.replace(/\s+/g, ' ').slice(0, 200),
    );

    const link = await prisma.masterAccountLink.findFirstOrThrow({
      where: { accountId: traderAccount.id },
    });
    ok(
      link.grantedAsRole === 'MASTER_TRADER' &&
        link.capabilities.includes('orders.create') &&
        // A trader trades; a trader does not manage the account it trades.
        !link.capabilities.includes('accounts.manage'),
      'the preset was expanded and stored, so what is enforced is a list and not a name',
      link.capabilities.join(','),
    );

    /**
     * And the ceiling: a layer may tighten what is above it and never loosen
     * it, which is the one rule the hierarchy exists to keep.
     */
    await visit(adminPage, '/admin/risk', { url: '/admin/risk' });
    // The tabs render as role="tab", not role="button".
    await adminPage.getByRole('tab', { name: /^Ceilings$/ }).click();
    const ceilings = adminPage.getByTestId('risk-ceilings');
    await ceilings.waitFor({ timeout: 10_000 });
    await ceilings.getByPlaceholder('unset').first().fill('2.5');
    await ceilings.getByRole('button', { name: /Set ceiling/i }).click();
    let ceilingBody = '';
    for (let attempt = 0; attempt < 30; attempt++) {
      ceilingBody = await ceilings.innerText();
      if (/BROKER/.test(ceilingBody)) break;
      await adminPage.waitForTimeout(500);
    }
    ok(
      /BROKER/.test(ceilingBody) && /2\.5/.test(ceilingBody),
      'a firm ceiling can be set from the risk console and is shown back',
      ceilingBody.replace(/\s+/g, ' ').slice(0, 200),
    );
    await auditAccessibility(adminPage, 'the risk ceilings tab');
    await visit(adminPage, '/admin/roles', { url: '/admin/roles', text: /Administrator/i });

    /**
     * The one check that is about behaviour rather than rendering: the roles
     * screen is the admin surface for grants, so it must actually show them.
     */
    const rolesBody = await adminPage.locator('body').innerText();
    ok(
      rolesBody.includes('orders.cancel') &&
        !/\borders\.create\b/.test(rolesBody.split('ADMIN')[1] ?? ''),
      'the roles screen shows real grants',
      rolesBody.slice(0, 200),
    );

    await visit(adminPage, '/admin/credentials', {
      url: '/admin/credentials',
      text: new RegExp(people.trader.email.replace(/[.@+]/g, '.')),
    });
    await auditAccessibility(adminPage, 'the credentials screen');
    await auditAccessibility(adminPage, 'the roles screen');
    await adminPage.getByRole('tab', { name: /Service tokens/i }).click();
    const tokensBody = await adminPage.locator('body').innerText();
    ok(
      /New service token/i.test(tokensBody) && /accounts\.read_any/.test(tokensBody),
      'the credentials screen offers service tokens with reads across the tenant',
      tokensBody.slice(0, 200),
    );
    await auditAccessibility(adminPage, 'the service tokens tab');

    /**
     * Connections: the screen exists, the mock connector is offered, and the
     * credential form asks for the fields that connector declared. What it
     * must never do is show a value back, so the form is filled, saved, and
     * the page checked for the secret afterwards.
     */
    await visit(adminPage, '/admin/connections', {
      url: '/admin/connections',
      text: /Mock venue|No venue is connected/i,
    });
    await auditAccessibility(adminPage, 'the connections screen');
    /**
     * A fresh name each run. The suite does not empty the database, and a
     * fixed name meant the second run found the connection already made, with
     * credentials already on it — so the flow below silently exercised a
     * different screen than the one it claims to.
     */
    const venueName = `Smoke venue ${Date.now()}`;
    await adminPage.getByPlaceholder('Primary liquidity').fill(venueName);
    await adminPage.getByRole('button', { name: /Create connection/i }).click();
    /**
     * Every button is found inside this run's own row.
     *
     * This used to take the last "Set credentials" and the last "Test" on the
     * page, which is this run's row only while it is the one row without
     * credentials. A connection left without them by anything else — another
     * script, an operator — answered the wait at once, received this run's
     * credentials, and left the new row's Test button disabled for thirty
     * seconds of retries.
     */
    const venueRow = adminPage.locator('tr', { hasText: venueName });
    await venueRow.getByRole('button', { name: /Set credentials/i }).waitFor({ timeout: 10_000 });
    await venueRow.getByRole('button', { name: /Set credentials/i }).click();
    const credentialForm = adminPage.getByTestId('broker-credential-form');
    await credentialForm.waitFor({ timeout: 10_000 });
    const venueSecret = `web-smoke-secret-${Date.now()}`;
    await credentialForm.locator('input[type="text"]').first().fill('1001');
    await credentialForm.locator('input[type="password"]').first().fill(venueSecret);
    await credentialForm.locator('input[type="text"]').nth(1).fill('Mock-Live');
    await credentialForm.getByRole('button', { name: /Save credentials/i }).click();
    await venueRow.getByRole('button', { name: /Rotate/i }).waitFor({ timeout: 10_000 });
    await venueRow.getByRole('button', { name: /^Test$/ }).click();
    const connected = await adminPage
      .getByText(/Connected/i)
      .first()
      .waitFor({ timeout: 15_000 })
      .then(
        () => true,
        () => false,
      );
    const connectionsBody = await adminPage.getByTestId('connections-panel').innerText();
    ok(
      connected && connectionsBody.includes(venueName) && !connectionsBody.includes(venueSecret),
      'a venue connects from the console and the screen never shows the credential back',
      connectionsBody.replace(/\s+/g, ' ').slice(0, 220),
    );

    /**
     * Instruments: the mapping a person writes by hand, end to end.
     *
     * The point of clicking it rather than posting to the route is that this
     * is the screen where a firm decides which contract at a venue its orders
     * reach. If the catalogue does not arrive, or the mapping does not come
     * back with the venue's own lot terms on it, the screen is lying about
     * something that decides where money goes.
     */
    await venueRow.getByRole('button', { name: /^Instruments$/ }).click();
    const mappings = adminPage.getByTestId('broker-mappings');
    await mappings.waitFor({ timeout: 10_000 });
    // `<option>` elements are never "visible" to Playwright, so the catalogue
    // is read from the select's contents rather than waited on as an element.
    let options: string[] = [];
    for (let attempt = 0; attempt < 30 && !options.some((o) => o.includes('XAUUSD.m')); attempt++) {
      options = await mappings.locator('select option').allTextContents();
      if (options.some((o) => o.includes('XAUUSD.m'))) break;
      await adminPage.waitForTimeout(500);
    }
    ok(
      options.some((option) => option.includes('XAUUSD.m')),
      "the venue's own instrument catalogue is read live into the mapping screen",
      options.join(' | ').slice(0, 160),
    );
    await mappings.getByPlaceholder('XAUUSD').fill('XAUUSD');
    await mappings.locator('select').selectOption('XAUUSD.m');
    await mappings.getByRole('button', { name: /Map instrument/i }).click();
    const mapped = await mappings
      .getByText('XAUUSD.m')
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    const mappingsBody = await mappings.innerText();
    ok(
      mapped && /contract 100/.test(mappingsBody) && /step 0.01/.test(mappingsBody),
      "an instrument maps to the venue's name for it, carrying the venue's own terms",
      mappingsBody.replace(/\s+/g, ' ').slice(0, 200),
    );

    await venueRow.getByRole('button', { name: /^Inbox$/ }).click();
    const inbox = adminPage.getByTestId('broker-inbox');
    await inbox.waitFor({ timeout: 10_000 });
    let inboxBody = '';
    for (let attempt = 0; attempt < 30; attempt++) {
      inboxBody = await inbox.innerText();
      if (!/Loading…/.test(inboxBody)) break;
      await adminPage.waitForTimeout(500);
    }
    ok(
      /sent nothing yet|ORDER_|POSITION_/.test(inboxBody),
      'the inbox screen reports what the venue has sent, and says so plainly when it is nothing',
      inboxBody.replace(/\s+/g, ' ').slice(0, 160),
    );

    await visit(adminPage, '/admin/connections', {
      url: '/admin/connections',
      text: /Waiting on a venue/i,
    });
    const waiting = await adminPage.getByTestId('unconfirmed-orders-panel').innerText();
    ok(
      /Nothing is waiting on a venue/i.test(waiting),
      'the venue-recovery console is on the connections page and reports an empty queue',
      waiting.replace(/\s+/g, ' ').slice(0, 160),
    );

    /**
     * The push delivery view. Nothing has been pushed in this world — no
     * worker runs here — so the screen must say so with figures rather than
     * with a permission refusal or a spinner: the route, the capability the
     * admin role carries, and the summary query are what this proves.
     */
    await visit(adminPage, '/admin/notifications', {
      url: '/admin/notifications',
      // The label is set in small capitals by CSS, and `innerText` reports it
      // as the browser shows it.
      text: /Attempted, last day/i,
    });
    await auditAccessibility(adminPage, 'the push deliveries screen');
    const deliveries = await adminPage.getByTestId('push-deliveries').innerText();
    /**
     * Which answer is right depends on the database, so it is read first.
     * These three screens were checked only for their empty state, which held
     * while nothing else wrote to the tenant; `pnpm smoke:contracts` runs a
     * worker and registers things, and a check that fails because the world
     * has data in it is testing the world, not the screen. Empty says so;
     * not empty shows what is there.
     */
    const adminTenant = (
      await prisma.user.findFirstOrThrow({ where: { email: people.admin.email } })
    ).tenantId;
    const pushedLastDay = await prisma.pushDelivery.count({
      where: { tenantId: adminTenant, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
    });
    /**
     * Two different questions, kept apart. The summary counts the last day;
     * the list shows every delivery there is. Reading "none in the last day"
     * as "the list is empty" held until the database was a week old, and then
     * the check failed on a screen that was right.
     */
    const pushedEver = await prisma.pushDelivery.count({ where: { tenantId: adminTenant } });
    const attempted = /Attempted, last day\s*(\d+)/i.exec(deliveries.replace(/\n/g, ' '));
    ok(
      attempted !== null &&
        (pushedLastDay === 0 ? attempted[1] === '0' : Number(attempted[1]) > 0) &&
        (pushedEver === 0) === /Nothing recorded/.test(deliveries),
      pushedEver === 0
        ? 'the push delivery screen answers with figures — none yet — rather than a refusal'
        : 'the push delivery screen answers with the deliveries the worker recorded',
      `${deliveries.replace(/\s+/g, ' ').slice(0, 160)} · db: ${pushedLastDay} last day, ${pushedEver} ever`,
    );

    await visit(adminPage, '/admin/security', { url: '/admin/security', text: /SIGN_IN/ });

    await auditAccessibility(adminPage, 'the security feed');
    const securityFeed = await adminPage.getByTestId('security-feed').innerText();
    ok(
      new RegExp(people.trader.email.replace(/[.@+]/g, '.')).test(securityFeed) &&
        /API_KEY_MINTED/.test(securityFeed),
      "the firm's security feed shows the trader's sign-in and minted key",
      securityFeed.replace(/\s+/g, ' ').slice(0, 200),
    );

    /**
     * The IP rules tab says plainly whether rules would be enforced, and the
     * webhooks page opens with nothing registered. Neither is a control; both
     * are screens that must not reassure anybody about something that is off.
     */
    await adminPage.getByRole('tab', { name: /Where we can be reached from/i }).click();
    let ipRules = '';
    for (let attempt = 0; attempt < 20; attempt += 1) {
      ipRules = await adminPage.getByTestId('ip-rules').innerText();
      if (/You are calling from/i.test(ipRules)) break;
      await adminPage.waitForTimeout(500);
    }
    ok(
      /You are calling from/i.test(ipRules),
      'the IP rules screen leads with the address the caller is coming from',
      ipRules.replace(/\s+/g, ' ').slice(0, 160),
    );
    await auditAccessibility(adminPage, 'the IP rules tab');

    await visit(adminPage, '/admin/features', { url: '/admin/features', text: /Trailing stops/i });

    await auditAccessibility(adminPage, 'the features screen');
    const featuresText = await adminPage.getByTestId('features').innerText();
    ok(
      /set by the platform/i.test(featuresText) && /by the server/i.test(featuresText),
      'the features page says who sets each flag and how it is enforced',
      featuresText.replace(/\s+/g, ' ').slice(0, 160),
    );

    /**
     * Reports: the screen an operator comes back to.
     *
     * Checked for the empty state rather than by producing one, because
     * producing one needs a worker and this suite does not run the worker.
     * `reports.test.ts` covers the file; what is verified here is that the page
     * loads, offers the kinds the API actually defines, and says plainly that
     * nothing is there yet — the failure this catches is a screen that renders
     * an empty table and leaves somebody wondering whether it worked.
     */
    await visit(adminPage, '/admin/reports', {
      url: '/admin/reports',
      text: /Ask for a report/i,
    });
    const reportsText = await adminPage.innerText('body');
    ok(
      /Closed trades/i.test(reportsText) &&
        /Balance ledger/i.test(reportsText) &&
        /Audit trail/i.test(reportsText) &&
        /\bOrders\b/.test(reportsText) &&
        /\bPositions\b/.test(reportsText),
      'the reports page offers all five kinds the API defines',
      reportsText.replace(/\s+/g, ' ').slice(0, 200),
    );
    const reportCount = await prisma.report.count({ where: { tenantId: adminTenant } });
    ok(
      reportCount === 0
        ? /No reports yet/i.test(reportsText)
        : !/No reports yet/i.test(reportsText),
      reportCount === 0
        ? 'an empty reports list says so, rather than showing an empty table'
        : 'the reports list shows the reports that exist, and does not call itself empty',
      reportsText.replace(/\s+/g, ' ').slice(0, 160),
    );
    await auditAccessibility(adminPage, 'the reports screen');

    await visit(adminPage, '/admin/webhooks', {
      url: '/admin/webhooks',
      text: /Register endpoint/i,
    });
    await auditAccessibility(adminPage, 'the webhooks screen');
    const webhooks = await adminPage.getByTestId('webhooks').innerText();
    const latestEndpoint = await prisma.webhookEndpoint.findFirst({
      where: { tenantId: adminTenant },
      orderBy: { createdAt: 'desc' },
    });
    ok(
      latestEndpoint === null
        ? /No endpoints/i.test(webhooks)
        : webhooks.includes(latestEndpoint.url) && !/No endpoints/i.test(webhooks),
      latestEndpoint === null
        ? 'the webhooks page opens with nothing registered and says so'
        : 'the webhooks page lists the endpoints that are registered',
      webhooks.replace(/\s+/g, ' ').slice(0, 160),
    );

    /**
     * Brokers: the admin here is an ADMIN on the platform tenant, which reads
     * the list (tenants.read is not in ADMIN's set, so the refusal is the
     * honest outcome) — the platform super administrator's screen is proven by
     * promoting and reloading.
     */
    await visit(adminPage, '/admin/brokers', { url: '/admin/brokers' });
    const adminRow = await prisma.user.findFirstOrThrow({ where: { email: people.admin.email } });
    await prisma.user.update({
      where: { id: adminRow.id },
      data: { role: 'PLATFORM_SUPER_ADMIN' },
    });
    /**
     * The API reads a session's role from the database through a cache held
     * for three seconds (`AUTH_USER_TTL_MS` in bearer-auth.guard.ts). A role
     * changed through the admin API clears it at once; this one is written
     * straight to the database, which nothing announces, so the old role is
     * served until the entry expires. On a fast machine the walk reached the
     * brokers page inside that window and was refused as an ADMIN, every time.
     * Waiting the window out is what an out-of-band write costs by design.
     */
    await adminPage.waitForTimeout(3_500);
    await auditAccessibility(adminPage, 'the brokers screen');
    // The role travels in the token: end the session and sign in again.
    await prisma.refreshToken.updateMany({
      where: { userId: adminRow.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await adminContext.clearCookies();
    await signIn(adminPage, people.admin.email);
    await visit(adminPage, '/admin/brokers', { url: '/admin/brokers', text: /New broker/i });
    await adminPage.getByPlaceholder('acme-fx').fill(`smoke-broker-${Date.now()}`);
    await adminPage.getByPlaceholder('Acme FX').fill('Smoke Broker');
    await adminPage.getByRole('button', { name: /Create broker/i }).click();
    const inviteBox = adminPage.getByTestId('broker-owner-invite');
    const brokerMade = await inviteBox.waitFor({ timeout: 10_000 }).then(
      () => true,
      () => false,
    );
    const inviteCode = brokerMade ? (await inviteBox.locator('pre').innerText()).trim() : '';
    ok(
      brokerMade && /^[A-Z2-9]{24}$/.test(inviteCode),
      'a broker can be created from the console and the owner invitation is shown once',
      inviteCode.slice(0, 8),
    );
    await adminPage.getByRole('button', { name: /I have passed it on/i }).click();
    const brokersBody = await adminPage.getByTestId('brokers-panel').innerText();
    ok(
      /Smoke Broker/.test(brokersBody) && !brokersBody.includes(inviteCode),
      'the broker is listed and the invitation code is gone from the page',
      brokersBody.replace(/\s+/g, ' ').slice(0, 200),
    );

    /**
     * Branding, as the owner sets it: a colour too dark to read is refused with
     * its ratio before it can be saved, a readable one is saved, and the name
     * and support address then appear where a signed-out visitor sees them.
     * Put back afterwards, so the rest of the run sees the default look.
     */
    await visit(adminPage, '/admin/branding', { url: '/admin/branding', text: /Accent colour/i });
    await auditAccessibility(adminPage, 'the branding screen');
    await adminPage.getByTestId('branding-accent-dark').fill('#1c5bc8');
    const tooDark = await adminPage.getByText(/Too dark to read on the dark theme/i).isVisible();
    const saveRefused = await adminPage.getByTestId('branding-save').isDisabled();
    ok(
      tooDark && saveRefused,
      'an unreadable accent is refused with its ratio, and cannot be saved',
    );
    await adminPage.getByTestId('branding-accent-dark').fill('#33cc99');
    // And the day desk's, which a visitor sees first: the light theme is the default.
    await adminPage.getByTestId('branding-accent-light').fill('#0f6b55');
    await adminPage.getByTestId('branding-name').fill('Smoke Markets');
    await adminPage.getByTestId('branding-email').fill('help@smoke.example');
    await adminPage.getByTestId('branding-save').click();
    const brandSaved = await adminPage
      .getByText(/Saved\. Every page shows it/i)
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    ok(brandSaved, 'readable branding is saved');
    {
      const outsider = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const visitorPage = await outsider.newPage();
      await visitorPage.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
      const named = await visitorPage
        .getByRole('heading', { name: 'Smoke Markets' })
        .waitFor({ timeout: 15_000 })
        .then(
          () => true,
          () => false,
        );
      const help = await visitorPage
        .getByTestId('support-line')
        .innerText()
        .catch(() => '');
      const accent = await visitorPage.evaluate(
        "getComputedStyle(document.documentElement).getPropertyValue('--color-terminal-accent').trim()",
      );
      // The name reaches the tab once the branding has loaded, after the heading.
      await visitorPage
        .waitForFunction("document.title === 'Smoke Markets'", null, { timeout: 5_000 })
        .catch(() => undefined);
      const title = await visitorPage.title();
      ok(
        named &&
          help.includes('help@smoke.example') &&
          accent === '#0f6b55' &&
          title === 'Smoke Markets',
        'a signed-out visitor sees the firm’s name, colour and support address',
        `name ${String(named)}, help "${help}", accent ${String(accent)}, title "${title}"`,
      );
      await outsider.close();
    }
    {
      // Back to the default look, through the page: the server's cache is
      // dropped by its own write, not by a row changed behind its back.
      for (const id of [
        'branding-accent-dark',
        'branding-accent-light',
        'branding-name',
        'branding-email',
      ]) {
        await adminPage.getByTestId(id).fill('');
      }
      await adminPage.getByTestId('branding-save').click();
      const restored = await adminPage
        .getByText(/Saved\. Every page shows it/i)
        .waitFor({ timeout: 10_000 })
        .then(
          () => true,
          () => false,
        );
      const audited = await prisma.auditLog.count({ where: { action: 'BRANDING_UPDATED' } });
      ok(
        restored && audited >= 2,
        'clearing the branding restores the default, and both changes are audited',
      );
    }

    /**
     * Identity verification, off as every firm starts, switched on by the
     * firm's owner from the screen that offers it: the section arrives for
     * staff and for traders, and the wallet states the gate before anything is
     * typed. Switched off again, it is gone.
     */
    {
      const reviewDesk = adminPage.locator('a[href="/admin/kyc"]').first();
      const throwSwitch = async (label: 'Switch on' | 'Switch off') => {
        await visit(adminPage, '/admin/features', {
          url: '/admin/features',
          text: /Identity verification/i,
        });
        const row = adminPage.getByRole('row', { name: /identity_verification/ });
        await row.getByRole('button', { name: label }).click();
        await row.getByRole('textbox').fill('smoke: a firm that asks for documents');
        await row.getByRole('button', { name: 'Confirm' }).click();
        return reviewDesk
          .waitFor({
            state: label === 'Switch on' ? 'visible' : 'detached',
            timeout: 10_000,
          })
          .then(() => true)
          .catch(() => false);
      };
      ok(
        await throwSwitch('Switch on'),
        'switching identity verification on brings its section into the admin menu',
      );
      await visit(adminPage, '/admin/kyc', { url: '/admin/kyc', text: /Awaiting review/i });
      await auditAccessibility(adminPage, 'the verification queue');

      await visit(page, '/verification', { url: '/verification', text: /Not started/i });
      await checkSectionLinks(page, 'the verification page', true);
      await auditAccessibility(page, 'the verification screen');
      /**
       * The page must say what is still needed, in words, before anything is
       * uploaded. A verification screen that showed only a status would leave a
       * person guessing which of five document kinds to start with.
       */
      const verificationBody = await page.locator('body').innerText();
      ok(
        /Still needed/i.test(verificationBody) && /identity document/i.test(verificationBody),
        'the verification page names what is missing',
        verificationBody.slice(0, 300),
      );
      await visit(page, '/wallet', { url: '/wallet' });
      ok(
        await page
          .getByText(/identity has to be verified/i)
          .first()
          .waitFor({ timeout: 20_000 })
          .then(() => true)
          .catch(() => false),
        'and the wallet states the identity gate before a request is made',
      );
      ok(
        await throwSwitch('Switch off'),
        'and switching it off takes the section out of the menu again',
      );
    }

    /**
     * Fees: a schedule written through the form lands in the list with its
     * rate, and the report reads the ledger. What the engine charges for a
     * schedule is `fees.test.ts`; this is that the screen reaches it.
     */
    await visit(adminPage, '/admin/fees', { url: '/admin/fees', text: /Commission schedules/i });
    await auditAccessibility(adminPage, 'the fees screen');
    await adminPage.getByTestId('fees-new').click();
    await adminPage.getByTestId('fees-name').fill('Smoke VIP');
    await adminPage.getByTestId('fees-add-symbol').selectOption('XAUUSD');
    await adminPage.getByTestId('fees-add').click();
    await adminPage.getByTestId('fees-rate-XAUUSD').fill('1.5');
    await adminPage.getByTestId('fees-save').click();
    const scheduleListed = await adminPage
      .getByRole('cell', { name: 'Smoke VIP' })
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    ok(scheduleListed, 'a commission schedule written in the form is listed');
    await adminPage.getByRole('tab', { name: /Fees charged/i }).click();
    const reportShown = await adminPage
      .getByText(/From the ledger/i)
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    ok(reportShown, 'the fees report opens, and says it reads the ledger');

    /**
     * Alerts: a rule written through the form is listed and waits for its
     * first reading; the worker that reads it is `admin-alerts.test.ts`.
     */
    await visit(adminPage, '/admin/alerts', { url: '/admin/alerts', text: /Rules/i });
    await auditAccessibility(adminPage, 'the alerts screen');
    await adminPage.getByTestId('alerts-new').click();
    await adminPage.getByTestId('alerts-name').fill('Smoke sign-ups');
    await adminPage.getByTestId('alerts-metric').selectOption('REGISTRATIONS_24H');
    await adminPage.getByTestId('alerts-threshold').fill('1000');
    await adminPage.getByTestId('alerts-save').click();
    const ruleListed = await adminPage
      .getByText('Smoke sign-ups')
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    ok(ruleListed, 'an alert rule written in the form is listed');

    console.log('\n  A trader reaching an administrative URL\n');
    await visit(page, '/admin/people', { url: '/admin/people' });
    /**
     * The refusal must arrive, and it must arrive *promptly*.
     *
     * Ten seconds is generous for a message the server sent in one round trip.
     * It was not generous enough when every failed read was retried: the page
     * sat on "Loading…" through a second refusal before saying anything.
     */
    const refused = await page
      .getByText(/does not include|does not carry|not permit/i)
      .first()
      .waitFor({ timeout: 10_000 })
      .then(
        () => true,
        () => false,
      );
    ok(
      refused,
      'a trader on an admin page is refused rather than left loading',
      (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200),
    );
  } finally {
    await browser?.close();
    stop(api);
    stop(web);
    await prisma.$disconnect();
  }

  console.log('');
  if (failures > 0) {
    console.log(`  ${failures} web smoke checks failed.`);
    for (const problem of problems) console.log(`    ${problem}`);
    process.exit(1);
  }
  console.log('  Every web smoke check passed.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exit(1);
});

/** Deletes an instrument a smoke run added, with its contract and week. Nothing else refers to it. */
async function removeInstrument(prisma: PrismaClient, code: string): Promise<void> {
  const symbol = await prisma.symbol.findUnique({ where: { code } });
  if (symbol === null) return;
  await prisma.$transaction([
    prisma.marketSession.deleteMany({ where: { symbolId: symbol.id } }),
    prisma.symbolSpec.deleteMany({ where: { symbolId: symbol.id } }),
    prisma.symbol.delete({ where: { id: symbol.id } }),
  ]);
}
