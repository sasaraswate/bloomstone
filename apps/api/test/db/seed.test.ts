import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { seed } from '../../src/db/seed.js';
import { dbConfigured, ownerUrl } from './env.js';

describe.skipIf(!dbConfigured)('demo seed', () => {
  const slug = `demo-${randomUUID().slice(0, 8)}`;
  const pool = dbConfigured ? new pg.Pool({ connectionString: ownerUrl }) : undefined;
  afterAll(async () => pool?.end());

  const opts = {
    tenantName: 'Seed Test (Demo)',
    tenantSlug: slug,
    ownerEmail: `${slug}@example.test`,
    ownerName: 'Owner',
  };

  it('creates the Bloomstone pilot inventory as editable demo data, idempotently', async () => {
    const first = await seed(ownerUrl!, opts);
    const second = await seed(ownerUrl!, opts);
    expect(first.tenant.id).toBe(second.tenant.id);
    expect([first.propertyCount, first.unitCount]).toEqual([2, 11]);
    expect([second.propertyCount, second.unitCount]).toEqual([2, 11]);
    expect(first.tenant.isDemo).toBe(true);

    const { rows } = await pool!.query(
      `select p.code, u.unit_type, count(*)::int as n, bool_and(u.is_demo and p.is_demo) as demo
         from units u join properties p on p.id = u.property_id
        where u.tenant_id = $1 group by 1, 2 order by 1, 2`,
      [first.tenant.id],
    );
    expect(rows).toEqual([
      { code: 'DEMO-DAPOLI', unit_type: '1bhk', n: 8, demo: true },
      { code: 'DEMO-GOA', unit_type: '1bhk', n: 2, demo: true },
      { code: 'DEMO-GOA', unit_type: '2bhk', n: 1, demo: true },
    ]);

    const extras = await pool!.query(
      `select (select count(*)::int from rate_plans where tenant_id = $1 and is_default) as rate_plans,
              (select count(*)::int from pricing_profiles where tenant_id = $1 and mode = 'assisted' and use_competitor_rates) as profiles,
              (select count(*)::int from pricing_rules where tenant_id = $1) as rules,
              (select count(*)::int from subscriptions where tenant_id = $1 and status = 'trialing') as subs,
              (select count(*)::int from tenant_memberships where tenant_id = $1 and role = 'owner') as owners,
              (select count(*)::int from audit_logs where tenant_id = $1 and action = 'tenant.seeded') as audits`,
      [first.tenant.id],
    );
    expect(extras.rows[0]).toEqual({
      rate_plans: 11,
      profiles: 11,
      rules: 11,
      subs: 1,
      owners: 1,
      audits: 1,
    });
  });

  it('does not overwrite data a user has edited', async () => {
    const { tenant } = await seed(ownerUrl!, opts);
    await pool!.query(
      `update units set name = 'Renamed by user' where tenant_id = $1 and code = 'D-101'`,
      [tenant.id],
    );
    await seed(ownerUrl!, opts);
    const { rows } = await pool!.query(
      `select name from units where tenant_id = $1 and code = 'D-101'`,
      [tenant.id],
    );
    expect(rows[0].name).toBe('Renamed by user');
  });
});
