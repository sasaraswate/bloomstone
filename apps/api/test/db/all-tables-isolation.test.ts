import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appUrl, dbConfigured, ownerUrl } from './env.js';
import { createWorld, type World } from './fixtures.js';
import { asTenant, sqlState, SQLSTATE } from './pg.js';
import { populateTenant } from './populate.js';

/**
 * Runs the same isolation checks against EVERY table with a tenant_id column, discovered from
 * the live schema. A new tenant table without RLS, or without fixture rows, fails here.
 * Platform-only tables (billing checkouts and payment-provider events, migration 0010) are
 * not reachable by the app role at all; that is checked separately.
 */
const PLATFORM_ONLY = ['billing_checkouts', 'payment_events'];

describe.skipIf(!dbConfigured)('tenant isolation across all tenant-owned tables', async () => {
  let w: World;
  let tables: string[] = [];

  beforeAll(async () => {
    w = await createWorld(appUrl!, ownerUrl!);
    await populateTenant(w.owner.db, w.tenantA.id, w.userA.id, `a-${w.tenantA.id.slice(0, 8)}`);
    await populateTenant(w.owner.db, w.tenantB.id, w.userB.id, `b-${w.tenantB.id.slice(0, 8)}`);
    const { rows } = await w.owner.pool.query<{ table_name: string }>(
      `select c.table_name from information_schema.columns c
         join information_schema.tables t using (table_schema, table_name)
        where c.table_schema = 'public' and c.column_name = 'tenant_id' and t.table_type = 'BASE TABLE'
        order by 1`,
    );
    tables = rows.map((r) => r.table_name).filter((t) => !PLATFORM_ONLY.includes(t));
  });
  afterAll(async () => {
    await w?.app.close();
    await w?.owner.close();
  });

  const count = async (table: string, tenantId: string) =>
    Number(
      (await w.owner.pool.query(`select count(*) from "${table}" where tenant_id = $1`, [tenantId]))
        .rows[0].count,
    );

  it('discovers all 45 tenant-owned tables', () => {
    expect(tables.length).toBe(45);
  });

  it('platform-only tables are not readable or writable by the app role', async () => {
    const { rows } = await w.owner.pool.query<{ t: string; any: boolean; rls: boolean }>(
      `select t, has_table_privilege('bloomstone_app', t, 'SELECT,INSERT,UPDATE,DELETE') as any,
              (select relrowsecurity from pg_class where relname = t) as rls
         from unnest($1::text[]) as t`,
      [PLATFORM_ONLY],
    );
    expect(rows).toEqual(PLATFORM_ONLY.map((t) => ({ t, any: false, rls: true })));
  });

  it('every tenant table has RLS enabled and at least one policy using app_current_tenant_id()', async () => {
    const { rows } = await w.owner.pool.query<{ tablename: string; ok: boolean }>(
      `select t.tablename,
              c.relrowsecurity and exists (
                select 1 from pg_policies p where p.tablename = t.tablename
                  and p.qual like '%app_current_tenant_id()%') as ok
         from pg_tables t join pg_class c on c.relname = t.tablename
        where t.schemaname = 'public' and t.tablename = any($1)`,
      [tables],
    );
    expect(rows.filter((r) => !r.ok).map((r) => r.tablename)).toEqual([]);
    expect(rows.length).toBe(tables.length);
  });

  it('fixtures cover every tenant table for both tenants', async () => {
    const empty: string[] = [];
    for (const t of tables) {
      if ((await count(t, w.tenantA.id)) === 0 || (await count(t, w.tenantB.id)) === 0)
        empty.push(t);
    }
    expect(empty).toEqual([]);
  });

  it('tenant A cannot read any of tenant B’s rows, in any table', async () => {
    const leaks: string[] = [];
    for (const t of tables) {
      const res = await asTenant(
        w.app.pool,
        w.tenantA.id,
        `select count(*) from "${t}" where tenant_id <> $1`,
        [w.tenantA.id],
      );
      if (Number(res.rows[0].count) !== 0) leaks.push(t);
    }
    expect(leaks).toEqual([]);
  });

  it('tenant A can read its own rows (policies are not simply deny-all)', async () => {
    const blind: string[] = [];
    for (const t of tables) {
      const res = await asTenant(w.app.pool, w.tenantA.id, `select count(*) from "${t}"`);
      if (Number(res.rows[0].count) === 0) blind.push(t);
    }
    expect(blind).toEqual([]);
  });

  it('tenant A cannot update or delete any of tenant B’s rows', async () => {
    const before = Object.fromEntries(
      await Promise.all(tables.map(async (t) => [t, await count(t, w.tenantB.id)])),
    );
    const affected: string[] = [];
    for (const t of tables) {
      const upd = await asTenant(
        w.app.pool,
        w.tenantA.id,
        `update "${t}" set tenant_id = tenant_id where tenant_id = $1`,
        [w.tenantB.id],
      );
      const del = await asTenant(
        w.app.pool,
        w.tenantA.id,
        `delete from "${t}" where tenant_id = $1`,
        [w.tenantB.id],
      );
      if (upd.rowCount !== 0 || del.rowCount !== 0) affected.push(t);
    }
    expect(affected).toEqual([]);
    for (const t of tables) expect(await count(t, w.tenantB.id), t).toBe(before[t]);
  });

  it('tenant A cannot move its own rows into tenant B', async () => {
    const moved: string[] = [];
    const wrongError: string[] = [];
    for (const t of tables) {
      const state = await sqlState(
        asTenant(
          w.app.pool,
          w.tenantA.id,
          `update "${t}" set tenant_id = $2 where tenant_id = $1`,
          [w.tenantA.id, w.tenantB.id],
        ),
      );
      // Writable tables must reject with an RLS violation; read-only tables match 0 rows.
      if (state !== null && state !== SQLSTATE.insufficientPrivilege)
        wrongError.push(`${t}:${state}`);
    }
    for (const t of tables) {
      const res = await w.owner.pool.query(`select count(*) from "${t}" where tenant_id = $1`, [
        w.tenantA.id,
      ]);
      if (Number(res.rows[0].count) === 0) moved.push(t);
    }
    expect(wrongError).toEqual([]);
    expect(moved).toEqual([]);
  });
});
