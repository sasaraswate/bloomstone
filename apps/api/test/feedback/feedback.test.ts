import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { platformAdmin } from '../../src/db/platform-admin.js';
import { seedPlatform } from '../../src/db/seed.js';
import { BetaService } from '../../src/platform/beta.service.js';
import { authConfigured, ownerUrl } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';

/**
 * In-app feedback and first-party product analytics (playbook Prompt 16,
 * docs/launch/FEEDBACK.md and docs/launch/ANALYTICS.md).
 */
describe.skipIf(!authConfigured)('feedback and product events', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;

  beforeAll(async () => {
    h = await createHarness();
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Feedback Stays');
  });
  afterAll(async () => h?.close());

  type Ev = { name: string; props: Record<string, unknown> };
  const events = async (): Promise<Ev[]> =>
    (
      await h.owner.db.execute<Ev>(
        sql`select name, props from product_events where tenant_id = ${tenantId} order by occurred_at, name`,
      )
    ).rows;
  /** Events are written just after the response; wait until `n` are there. */
  const eventually = async (check: (e: Ev[]) => boolean) => {
    for (let i = 0; i < 50; i++) {
      const e = await events();
      if (check(e)) return e;
      await new Promise((r) => setTimeout(r, 50));
    }
    return events();
  };

  it('lets any member send feedback, and only owners and admins read it', async () => {
    const ro = await memberWithRole(h, owner, 'read_only');
    ro.tenantHeader = tenantId;
    const sent = await ro.post('/api/v1/feedback', {
      kind: 'problem',
      rating: 2,
      message: 'The calendar is slow on my phone',
      page: '/calendar?unit=abc#today',
    });
    expect(sent.status).toBe(201);
    expect((await ro.get('/api/v1/feedback')).status).toBe(403);

    const list = await owner.get('/api/v1/feedback');
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({
        kind: 'problem',
        rating: 2,
        message: 'The calendar is slow on my phone',
        page: '/calendar', // query string and fragment dropped
        status: 'new',
      }),
    ]);

    expect((await owner.post('/api/v1/feedback', { kind: 'idea', message: '' })).status).toBe(400);
    expect((await owner.post('/api/v1/feedback', { kind: 'rant', message: 'x' })).status).toBe(400);
    expect(
      (await owner.post('/api/v1/feedback', { kind: 'idea', message: 'x', tenantId })).status,
    ).toBe(400); // unknown fields refused

    // Another workspace sees none of it.
    const other = await new Client(h).signUp();
    await other.createWorkspace('Elsewhere');
    expect((await other.get('/api/v1/feedback')).body.items).toEqual([]);
  });

  it('records allow-listed events with no personal data', async () => {
    const prop = await owner.post('/api/v1/properties', {
      code: 'FB',
      name: 'Feedback Villa',
      city: 'Goa',
      units: [
        {
          code: 'FB-1',
          name: 'Unit 1',
          unitType: '1bhk',
          bedrooms: 1,
          bathrooms: 1,
          maxGuests: 2,
          baseRate: '3000',
          minRate: '2000',
          maxRate: '6000',
        },
      ],
    });
    expect(prop.status).toBe(201);
    const unitId = (await owner.get('/api/v1/units')).body.items[0].id;
    const b = await owner.post('/api/v1/bookings', {
      unitId,
      checkIn: '2027-03-01',
      checkOut: '2027-03-03',
      status: 'confirmed',
      channelKey: 'airbnb',
      guest: {
        fullName: 'Secret Guest Name',
        email: 'secret.guest@example.test',
        phone: '+919800000001',
      },
      adults: 2,
    });
    expect(b.status).toBe(201);
    // A preview is not an import.
    await owner.postCsv(
      '/api/v1/bookings/import?dryRun=true',
      'property_code,unit_code,check_in,check_out,guest_name\nFB,FB-1,2027-04-01,2027-04-02,Another Secret\n',
    );
    await owner.get('/api/v1/reports?from=2027-03-01&to=2027-03-31');

    const all = await eventually((e) => e.some((x) => x.name === 'report.viewed'));
    const names = all.map((e) => e.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'workspace.created',
        'workspace.active',
        'property.created',
        'booking.created',
        'feedback.sent',
        'member.invited',
        'report.viewed',
      ]),
    );
    expect(names).not.toContain('bookings.imported');
    expect(names.filter((n) => n === 'workspace.active')).toHaveLength(1); // once a day
    expect(all.find((e) => e.name === 'booking.created')!.props).toEqual({
      channel: 'airbnb',
      status: 'confirmed',
    });
    expect(all.find((e) => e.name === 'property.created')!.props).toEqual({ units: 1 });
    expect(all.find((e) => e.name === 'member.invited')!.props).toEqual({ role: 'read_only' });

    const text = JSON.stringify(all);
    for (const pii of [
      'Secret',
      'secret.guest',
      '9800000001',
      owner.email,
      'Feedback Villa',
      'slow',
    ]) {
      expect(text).not.toContain(pii);
    }
    const cols = await h.owner.db.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns where table_name = 'product_events' order by 1`,
    );
    expect(cols.rows.map((r) => r.column_name)).toEqual([
      'id',
      'name',
      'occurred_at',
      'props',
      'tenant_id',
    ]);
  });

  it('keeps product events append-only', async () => {
    await expect(
      h.owner.db.execute(sql`update product_events set name = 'x.y' where tenant_id = ${tenantId}`),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) } });
  });

  it('records nothing when analytics is switched off', async () => {
    const off = await createHarness({ PRODUCT_ANALYTICS_ENABLED: 'false' });
    try {
      const c = await new Client(off).signUp();
      const t = await c.createWorkspace('Quiet Stays');
      await c.post('/api/v1/feedback', { kind: 'idea', message: 'hello' });
      await new Promise((r) => setTimeout(r, 300));
      const n = await off.owner.db.execute<{ n: number }>(
        sql`select count(*)::int as n from product_events where tenant_id = ${t}`,
      );
      expect(n.rows[0]!.n).toBe(0);
    } finally {
      await off.close();
    }
  });

  it('gives the Bloomstone team every workspace’s feedback and beta metrics', async () => {
    const admin = await new Client(h).signUp();
    expect((await admin.get('/api/v1/platform/feedback')).status).toBe(403);
    expect((await owner.get('/api/v1/platform/metrics')).status).toBe(403);
    await platformAdmin(ownerUrl!, 'grant', admin.email, 'test');

    const fb = await admin.get('/api/v1/platform/feedback?status=new');
    expect(fb.status).toBe(200);
    const mine = fb.body.items.find((i: { workspace: string }) => i.workspace === 'Feedback Stays');
    expect(mine).toMatchObject({ kind: 'problem', status: 'new' });

    const tri = await admin.patch(`/api/v1/platform/feedback/${mine.id}`, {
      status: 'reviewed',
      teamNote: 'Looking into calendar speed on mobile',
    });
    expect(tri.body).toMatchObject({ status: 'reviewed' });
    const seen = (await owner.get('/api/v1/feedback')).body.items[0];
    expect(seen).toMatchObject({
      status: 'reviewed',
      teamNote: 'Looking into calendar speed on mobile',
    });

    const m = await admin.get('/api/v1/platform/metrics?days=30');
    expect(m.status).toBe(200);
    const row = m.body.workspaces.find((w: { tenantId: string }) => w.tenantId === tenantId);
    expect(row.activeDays).toBe(1);
    expect(row.events).toMatchObject({ 'booking.created': 1, 'property.created': 1 });
  });

  it('deletes events past the retention period only', async () => {
    await h.owner.db.execute(
      sql`insert into product_events (tenant_id, name, occurred_at) values
            (${tenantId}, 'test.old', now() - interval '400 days'),
            (${tenantId}, 'test.recent', now() - interval '300 days')`,
    );
    const beta = h.app.get(BetaService);
    expect(await beta.purgeOldEvents()).toBeGreaterThanOrEqual(1);
    const names = (await events()).map((e) => e.name);
    expect(names).not.toContain('test.old');
    expect(names).toContain('test.recent');
  });
});
