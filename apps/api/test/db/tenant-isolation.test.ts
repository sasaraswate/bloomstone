import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../src/db/tenant-context.js';
import { auditLogs, tenantMemberships, tenants, users } from '../../src/db/schema/index.js';
import { appUrl, dbConfigured, ownerUrl } from './env.js';
import { createWorld, expectPgError, RLS_VIOLATION, type World } from './fixtures.js';

describe.skipIf(!dbConfigured)('tenant isolation (PostgreSQL RLS, app role)', () => {
  let w: World;

  beforeAll(async () => {
    w = await createWorld(appUrl!, ownerUrl!);
  });
  afterAll(async () => {
    await w?.app.close();
    await w?.owner.close();
  });

  const inA = <T>(fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(w.app.db, { tenantId: w.tenantA.id }, fn);

  it('app role is not a superuser, cannot bypass RLS and owns no tables', async () => {
    const { rows } = await w.app.pool.query(
      `select r.rolsuper, r.rolbypassrls,
              (select count(*) from pg_tables where schemaname = 'public' and tableowner = current_user)::int as owned
         from pg_roles r where r.rolname = current_user`,
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, owned: 0 });
  });

  it('every public table has row-level security enabled', async () => {
    const { rows } = await w.owner.pool.query(
      `select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
          and c.relname not like '__drizzle%' and not c.relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  it('without a tenant context, no tenant data is visible', async () => {
    expect(await w.app.db.select().from(tenants)).toEqual([]);
    expect(await w.app.db.select().from(tenantMemberships)).toEqual([]);
    expect(await w.app.db.select().from(users)).toEqual([]);
    expect(await w.app.db.select().from(auditLogs)).toEqual([]);
  });

  it('sees only its own tenant row', async () => {
    const rows = await inA((tx) => tx.select().from(tenants));
    expect(rows.map((r) => r.id)).toEqual([w.tenantA.id]);
  });

  it('cannot read another tenant even by explicit id', async () => {
    const rows = await inA((tx) => tx.select().from(tenants).where(eq(tenants.id, w.tenantB.id)));
    expect(rows).toEqual([]);
    const m = await inA((tx) =>
      tx.select().from(tenantMemberships).where(eq(tenantMemberships.id, w.membershipB.id)),
    );
    expect(m).toEqual([]);
  });

  it('sees only memberships of its own tenant', async () => {
    const rows = await inA((tx) => tx.select().from(tenantMemberships));
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.tenantId === w.tenantA.id)).toBe(true);
  });

  it('sees only users who are members of its tenant', async () => {
    const ids = (await inA((tx) => tx.select().from(users))).map((u) => u.id).sort();
    expect(ids).toEqual([w.userA.id, w.userShared.id].sort());
    expect(ids).not.toContain(w.userB.id);
  });

  it('a user in two tenants is visible from both, with the per-tenant role', async () => {
    const roleIn = (tenantId: string) =>
      withTenant(w.app.db, { tenantId }, (tx) =>
        tx
          .select({ role: tenantMemberships.role })
          .from(tenantMemberships)
          .where(eq(tenantMemberships.userId, w.userShared.id)),
      );
    expect(await roleIn(w.tenantA.id)).toEqual([{ role: 'manager' }]);
    expect(await roleIn(w.tenantB.id)).toEqual([{ role: 'read_only' }]);
  });

  it('cannot insert a row into another tenant', async () => {
    await expectPgError(
      inA((tx) =>
        tx
          .insert(tenantMemberships)
          .values({ tenantId: w.tenantB.id, userId: w.userA.id, role: 'operations' }),
      ),
      RLS_VIOLATION,
    );
  });

  it('cannot update or delete another tenant’s rows (0 rows affected, data unchanged)', async () => {
    const updated = await inA((tx) =>
      tx
        .update(tenantMemberships)
        .set({ role: 'read_only' })
        .where(eq(tenantMemberships.id, w.membershipB.id))
        .returning(),
    );
    const deleted = await inA((tx) =>
      tx.delete(tenantMemberships).where(eq(tenantMemberships.id, w.membershipB.id)).returning(),
    );
    const renamed = await inA((tx) =>
      tx.update(tenants).set({ name: 'hijacked' }).where(eq(tenants.id, w.tenantB.id)).returning(),
    );
    expect([updated, deleted, renamed]).toEqual([[], [], []]);

    const [b] = await w.owner.db
      .select()
      .from(tenantMemberships)
      .where(eq(tenantMemberships.id, w.membershipB.id));
    expect(b?.role).toBe('owner');
    const [tb] = await w.owner.db.select().from(tenants).where(eq(tenants.id, w.tenantB.id));
    expect(tb?.name).toBe(w.tenantB.name);
  });

  it('cannot move its own row into another tenant', async () => {
    await expectPgError(
      inA((tx) =>
        tx
          .update(tenantMemberships)
          .set({ tenantId: w.tenantB.id })
          .where(eq(tenantMemberships.id, w.membershipA.id)),
      ),
      RLS_VIOLATION,
    );
  });

  it('can update its own tenant', async () => {
    const [row] = await inA((tx) =>
      tx
        .update(tenants)
        .set({ defaultTimeZone: 'Asia/Kolkata' })
        .where(eq(tenants.id, w.tenantA.id))
        .returning(),
    );
    expect(row?.id).toBe(w.tenantA.id);
  });

  it('cannot create tenants or delete its own tenant (platform-only operations)', async () => {
    await expectPgError(
      inA((tx) => tx.insert(tenants).values({ name: 'Rogue', slug: `rogue-${w.tenantA.id}` })),
      RLS_VIOLATION,
    );
    const deleted = await inA((tx) =>
      tx.delete(tenants).where(eq(tenants.id, w.tenantA.id)).returning(),
    );
    expect(deleted).toEqual([]);
  });

  it('cannot create users (platform-only operation)', async () => {
    await expectPgError(
      inA((tx) =>
        tx.insert(users).values({ email: `x-${w.tenantA.id}@example.test`, displayName: 'X' }),
      ),
      RLS_VIOLATION,
    );
  });

  it('tenant context ends with the transaction and does not leak to the next query', async () => {
    await inA(async (tx) => {
      expect((await tx.select().from(tenants)).length).toBe(1);
    });
    // Pool size is 1, so this reuses the same physical connection.
    const { rows } = await w.app.pool.query(`select current_setting('app.tenant_id', true) as t`);
    expect(rows[0].t === null || rows[0].t === '').toBe(true);
    expect(await w.app.db.select().from(tenants)).toEqual([]);
  });

  it('tenant context is discarded when the transaction rolls back', async () => {
    await expect(
      inA(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await w.app.db.select().from(tenants)).toEqual([]);
  });

  it('an empty tenant setting matches nothing (no accidental NULL match)', async () => {
    const rows = await w.app.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', '', true)`);
      return tx.select().from(tenantMemberships);
    });
    expect(rows).toEqual([]);
  });
});
