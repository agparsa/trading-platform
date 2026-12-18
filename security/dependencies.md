# Dependencies: what is pinned, what is accepted, and why

`pnpm audit` runs in CI and fails the build on **high** or worse. This file records every workspace override and any advisory intentionally ignored by the audit gate; `scripts/dependency-audit.test.ts` checks that list against the package configuration.

## Current audit

On 2026-11-02, the locked dependency tree reported 9 advisories: 8 moderate and 1 low, with no high or critical findings. An in-range workspace update, followed by current patched releases of Vitest and `@vitest/coverage-v8`, removed the prior Next.js, Tinypool, shell-quote, undici, multer, and other high or critical findings. The updated `decode-uri-component` override clears its high finding.

The Zod constrained-collection memory exhaustion advisory was reached only through `apps/mobile -> expo -> @expo/cli -> zod`. Expo SDK 57 pins Zod 3.x, while the patched range starts at Zod 4.6.6. A scoped `@expo/cli>zod` override moves only the CLI tool to Zod 4.6.7; Expo CLI `config --type public` succeeds with it. The application dependencies remain on their existing Zod catalog version.

## Overrides

`pnpm.overrides` in `package.json`:

| Package                 | Forced to | Reason                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `multer`                | `^2.3.0`  | `@nestjs/platform-express` pins a vulnerable 2.x release; the patched release stays in the same major and protects the KYC upload path.                                                                                                                                                                                                        |
| `postcss`               | `^8.5.26` | The Next.js tree previously pinned an older release affected by high advisories; the override keeps all workspace copies on the patched 8.x line.                                                                                                                                                                                              |
| `deepmerge-ts`          | `^8.0.0`  | Prisma config pins an older major. The merge handles repository-owned configuration only; the upgrade is explicit and covered by the workspace checks.                                                                                                                                                                                         |
| `decode-uri-component`  | `^0.5.1`  | Expo Router's `query-string` dependency pins 0.2.x, which has a high denial-of-service advisory; 0.5.1 supplies the patched implementation with the same exported decoder API.                                                                                                                                                                 |
| `@expo/cli>zod`         | `^4.6.7`  | Expo SDK 57 pins Zod 3.25.76 in its CLI. Zod 4.6.7 is scoped to the CLI only; `expo config --type public` passes with the override.                                                                                                                                                                                                            |
| `@prisma/config>effect` | `^3.22.1` | Prisma 6.19.3's config loader pins Effect 3.21.0, which has a high ReDoS advisory (GHSA-7589-6fvf-x4pw, in `Schema.TemplateLiteral`) fixed in 3.22.1. The override is scoped to the Prisma config loader and stays on the 3.x line; `prisma generate` and `prisma migrate deploy` pass with it.                                                |
| `cross-spawn`           | `^7.1.0`  | ESLint and Expo's CLI resolve cross-spawn 7.0.6, which has a critical advisory (GHSA-ghv9-86vm-4v8m: command injection on Windows when spawning batch files) fixed in 7.1.0, and two later advisories (GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f) fixed in 7.1.1. The override stays on the 7.x line; lint and the mobile tooling pass with it. |
| `socket.io>engine.io`   | `^6.6.12` | Socket.IO resolves Engine.IO 6.6.11, which has a high advisory (GHSA-v775-f652-7rv6: denial of service via an unhandled upgrade error) fixed in 6.6.12, and a later advisory (GHSA-c8pq-854x-25q2) fixed in 6.6.13. The override is scoped to Socket.IO and stays on the 6.6 line; the WebSocket smoke checks pass with it.                    |
| `ws@>=7.0.0 <7.5.14`    | `^7.5.14` | React Native's dev middleware resolves ws 7.5.13, which has a high advisory (GHSA-37g9-w4hg-h9qr: memory exhaustion through unbounded automatic pong replies) fixed in 7.5.14. The override only lifts copies below the patched release and stays on the 7.x line.                                                                             |
| `ws@>=8.0.0 <8.23.0`    | `^8.23.0` | The Socket.IO client and Expo's CLI resolve ws 8.21.3 and 8.22.1, which have the same advisory (GHSA-37g9-w4hg-h9qr) fixed in 8.23.0. The override only lifts copies below the patched release and stays on the 8.x line.                                                                                                                      |
| `vitest>vite`           | `^7.3.8`  | Vitest resolves Vite 7.3.7, which has a critical advisory (GHSA-p4f5-76q4-ffq7: a network-exposed development server permits remote code execution) fixed in 7.3.8. Vite is only a test-time dependency here; the override lifts the copy Vitest uses and stays on the 7.x line.                                                               |

Overrides affect all packages in the workspace, so each has a recorded reason and is included in the package audit test.

## Remaining advisories

No high or critical advisories remain. The twenty-one moderate and three low findings are below the CI threshold and remain visible in `pnpm audit`; none are silenced with `auditConfig` ignores. Review them during normal dependency updates.
