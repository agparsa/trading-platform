import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { ExternalProvider } from '@tp/shared-types';

/**
 * A finished sign-in with a provider, for the smoke runs.
 *
 * The provider's own answer is the one thing no script here can produce: it
 * needs an account at Google. What the API makes of it is a ticket, left in
 * Redis for whoever holds the secret it was begun with — so the ticket is put
 * exactly where the callback puts it (`external-flow.store.ts`), and everything
 * from there on is the real thing. The checks on the answer itself are in
 * `adapters.test.ts`.
 */
export interface PlantedClaims {
  readonly provider: ExternalProvider;
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified?: boolean;
  readonly name?: string;
}

/** Keys the API needs to offer a provider. Nothing here is ever sent to one. */
export const OFFERED_PROVIDERS = {
  GOOGLE_CLIENT_ID: 'smoke.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'smoke',
  FACEBOOK_APP_ID: '1',
  FACEBOOK_APP_SECRET: 'smoke',
} as const;

export const digestOf = (value: string): string =>
  createHash('sha256').update(value).digest('base64url');

interface RedisLike {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  quit(): Promise<unknown>;
}

export async function plantTicket(
  tenantId: string,
  claims: PlantedClaims,
  connectUserId: string | null = null,
): Promise<{ ticket: string; verifier: string }> {
  // The API's own client, because the scripts have none of their own.
  const load = createRequire(resolve('apps/api/package.json'));
  const IORedis = (load('ioredis') as { default: new (url: string) => RedisLike }).default;
  const redis = new IORedis(process.env['REDIS_URL'] ?? 'redis://localhost:6379');
  const ticket = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  try {
    await redis.set(
      `auth:external:ticket:${digestOf(ticket)}`,
      JSON.stringify({
        tenantId,
        challenge: digestOf(verifier),
        connectUserId,
        claims: { emailVerified: false, emailAuthoritative: false, name: null, ...claims },
        expiresAt: Date.now() + 120_000,
      }),
      'EX',
      120,
    );
  } finally {
    await redis.quit();
  }
  return { ticket, verifier };
}
