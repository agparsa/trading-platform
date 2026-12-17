import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HEALTH_ROUTES } from './health.controller';

/**
 * The global prefix's exclusion list, checked against the controller rather
 * than against itself.
 *
 * This was a hand-written literal in `main.ts` — `['health', 'health/market',
 * 'ready', 'metrics']` — and it had gone out of date. `health/jobs` was added a
 * week earlier and never excluded, so the probe answered **404** at
 * `/health/jobs`, which is the path `verify:production` polls and the path
 * `runbook.md`, `worker.md`, `backup-restore.md` and `observability.md` all
 * print. It was alive the whole time, at `/api/health/jobs`.
 *
 * Nothing caught it because every part was individually correct: the route
 * existed, the controller was right, the documents agreed with each other, and
 * the one script that would have noticed reported the 404 as "this deployment
 * predates the probe" — a plausible reading that happened to be true of
 * production for another reason entirely.
 */
const CONTROLLER = readFileSync(join(__dirname, 'health.controller.ts'), 'utf8');
const MAIN = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');

/** Every path the controller serves, read from its decorators. */
function declaredRoutes(): string[] {
  return [...CONTROLLER.matchAll(/@Get\(\s*'([^']*)'\s*\)/g)]
    .map((match) => match[1])
    .filter((route): route is string => route !== undefined);
}

describe('health routes and the global prefix', () => {
  it('finds the routes it is meant to be checking', () => {
    // A parse that finds nothing would make every assertion below vacuous.
    expect(declaredRoutes().length).toBeGreaterThanOrEqual(5);
  });

  it('excludes every route the controller declares', () => {
    const missing = declaredRoutes().filter(
      (route) => !(HEALTH_ROUTES as readonly string[]).includes(route),
    );
    expect(
      missing,
      'these probes are served under the API prefix, not at the path everything calls them by',
    ).toEqual([]);
  });

  it('lists no route the controller does not declare', () => {
    const declared = declaredRoutes();
    const stale = HEALTH_ROUTES.filter((route) => !declared.includes(route));
    expect(stale, 'excluded from the prefix and served by nothing').toEqual([]);
  });

  /**
   * The list is only useful if `main.ts` actually uses it. A second literal
   * beside it would reintroduce the whole defect in one line.
   */
  it('is what main.ts excludes, rather than a literal beside it', () => {
    expect(MAIN).toContain('exclude: [...HEALTH_ROUTES');
    expect(MAIN, 'a hand-written probe path in main.ts is how this went wrong').not.toMatch(
      /exclude:\s*\[\s*'health'/,
    );
  });

  /**
   * And the layer this test originally stopped short of.
   *
   * Nest's exclusion list is only half of it: nginx decides what reaches the
   * API at all, and its block read `location ~ ^/(health|ready)$`. The `$`
   * after the group admitted those two exact paths and nothing else, so
   * `/health/market` answered 404 from the internet — from the day it was
   * written — while the container served it perfectly. The deploy is what
   * found it, because the guard checked the application and stopped at its
   * boundary.
   */
  it('is admitted by the nginx location block, for every probe path', () => {
    const conf = readFileSync(
      join(__dirname, '..', '..', '..', '..', 'docker', 'nginx', 'nginx.conf'),
      'utf8',
    );
    const block = /location\s+~\s+\^([^\s]+)\s*\{/g;
    const patterns = [...conf.matchAll(block)]
      .map((match) => match[1])
      .filter((pattern): pattern is string => pattern !== undefined)
      .filter((pattern) => /health|ready/.test(pattern));
    expect(patterns.length, 'no health location block found in nginx.conf').toBeGreaterThan(0);

    const unreachable = HEALTH_ROUTES.filter(
      (route) => !patterns.some((pattern) => new RegExp(`^${pattern}`).test(`/${route}`)),
    );
    expect(
      unreachable,
      'the API serves these and nginx does not pass them, so they 404 from the internet',
    ).toEqual([]);
  });

  /**
   * The documents and the production verifier print these paths. If a route is
   * renamed, they have to move with it.
   */
  it('serves every path the production verifier polls', () => {
    const verifier = readFileSync(
      join(__dirname, '..', '..', '..', '..', 'scripts', 'verify-production.ts'),
      'utf8',
    );
    const polled = [...verifier.matchAll(/get\('\/(health[^']*)'\)/g)]
      .map((match) => match[1])
      .filter((route): route is string => route !== undefined);
    expect(polled.length).toBeGreaterThan(0);
    for (const route of polled) {
      expect(HEALTH_ROUTES as readonly string[], `${route} is polled and not excluded`).toContain(
        route,
      );
    }
  });
});

describe('health answers are never cached', () => {
  /**
   * A CDN in front of the platform keeps any answer that does not forbid it.
   * On 17 Dec 2026 the hostre edge served a stored `/health` with the previous
   * build in it, long after the deploy: liveness read from a cache describes
   * the cache. `/ready` is covered by terminus, which sends `no-cache, no-store`
   * itself; every `health…` route must say `no-store` in its own decorators.
   */
  it('marks every health route no-store', () => {
    const blocks = CONTROLLER.split(/(?=@Version\(VERSION_NEUTRAL\))/);
    const health = blocks.filter((block) => /@Get\(\s*'health[^']*'\s*\)/.test(block));
    expect(health.length).toBeGreaterThanOrEqual(4);
    const uncached = health
      .filter((block) => !/@Header\(\s*'Cache-Control',\s*'no-store'\s*\)/.test(block))
      .map((block) => /@Get\(\s*'([^']*)'/.exec(block)?.[1]);
    expect(uncached).toEqual([]);
  });
});
