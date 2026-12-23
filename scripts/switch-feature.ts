import { setTimeout as sleep } from 'node:timers/promises';
import type { PrismaClient } from '@prisma/client';
import { FEATURE_BY_KEY, type Feature } from '@tp/shared-types';

/** How long an instance believes what it read; see `FeaturesService`. */
const BELIEVED_MS = 5_000;

/**
 * Throws a firm's switch for a smoke run, and gives back the way to put it as
 * it was. Written to the row and not through the admin route, because the runs
 * that need it have no administrator yet. When it returns, every instance has
 * noticed.
 */
export async function switchFeature(
  prisma: PrismaClient,
  tenantId: string,
  key: Feature,
  enabled: boolean,
): Promise<() => Promise<void>> {
  const where = { tenantId_key: { tenantId, key } };
  const before = await prisma.tenantFeature.findUnique({ where });
  const note = 'thrown by a smoke run';
  // Nobody's id: no administrator did this.
  const updatedByUserId = '00000000-0000-4000-8000-000000000000';
  await prisma.tenantFeature.upsert({
    where,
    create: {
      tenantId,
      key,
      enabled,
      authority: FEATURE_BY_KEY[key].authority,
      note,
      updatedByUserId,
    },
    update: { enabled },
  });
  if ((before?.enabled ?? FEATURE_BY_KEY[key].default) !== enabled) await sleep(BELIEVED_MS + 200);
  return async () => {
    if (before === null) await prisma.tenantFeature.delete({ where });
    else await prisma.tenantFeature.update({ where, data: { enabled: before.enabled } });
  };
}
