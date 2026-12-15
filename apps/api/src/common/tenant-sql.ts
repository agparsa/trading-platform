import { Prisma } from '@prisma/client';
import { currentScope, isCrossTenant, requireTenantId } from '@tp/tenancy';

/**
 * The tenant condition a raw statement needs, decided the way the
 * tenant-scope extension decides it for a model query: the request's tenant,
 * or nothing for work that has declared itself cross-tenant
 * (`withoutTenantScope`). No scope at all throws, as it does there.
 *
 *   WHERE p.id = ${id}::uuid ${andTenant(Prisma.sql`p.tenant_id`)}
 */
export function andTenant(column: Prisma.Sql): Prisma.Sql {
  if (isCrossTenant(currentScope())) return Prisma.empty;
  return Prisma.sql`AND ${column} = ${requireTenantId()}::uuid`;
}
