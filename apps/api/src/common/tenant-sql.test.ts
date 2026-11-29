import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { outsideAnyScope, withTenant, withoutTenantScope } from '@tp/tenancy';
import { andTenant } from './tenant-sql';

describe('andTenant', () => {
  const column = Prisma.sql`p.tenant_id`;

  it('names the tenant in scope', async () => {
    const tenant = '11111111-1111-1111-1111-111111111111';
    const sql = await withTenant({ tenantId: tenant } as never, async () => andTenant(column));
    expect(sql.sql).toContain('p.tenant_id = ');
    expect(sql.values).toEqual([tenant]);
  });

  it('adds nothing for declared cross-tenant work', async () => {
    const sql = await withoutTenantScope('test', async () => andTenant(column));
    expect(sql.sql).toBe('');
  });

  it('throws with no scope at all', async () => {
    return expect(outsideAnyScope(() => andTenant(column))).rejects.toThrow(/No tenant in scope/);
  });
});
