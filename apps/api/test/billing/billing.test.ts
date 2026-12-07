import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BillingScheduler } from '../../src/billing/billing.scheduler.js';
import { platformAdmin } from '../../src/db/platform-admin.js';
import { CSV_COLUMNS } from '../../src/properties/inventory-csv.js';
import { seedPlatform } from '../../src/db/seed.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';
import { authConfigured, ownerUrl } from '../db/env.js';

/**
 * Prompt 13 acceptance (API): plan limits enforced by the server, feature entitlements,
 * trial and read-only states, plan changes, the super-admin view, and Razorpay TEST-MODE
 * checkout and webhooks (signature, duplicates, payment failure and grace). Razorpay itself
 * is replaced by a local stub: nothing here talks to Razorpay.
 */
const WEBHOOK_SECRET = 'whsec-local-test-only-123';
const unit = (code: string) => ({
  code,
  name: `Room ${code}`,
  unitType: '1bhk',
  bedrooms: 1,
  bathrooms: 1,
  maxGuests: 2,
  baseRate: '3000',
  minRate: '1000',
  maxRate: '9000',
});

describe.skipIf(!authConfigured)('plans, limits and billing', () => {
  let h: Harness;
  let stub: http.Server;
  const stubCalls: { path: string; body: Record<string, unknown>; auth?: string }[] = [];
  let nextSub = 0;
  const RUN = Date.now().toString(36).toUpperCase(); // the test database outlives a run
  const subIdOf = (n: number) => `sub_T${RUN}${n}`;
  const raw = <T>(q: ReturnType<typeof sql>) => h.owner.db.execute(q).then((r) => r.rows as T[]);

  const addProperty = (c: Client, name: string) =>
    c.post('/api/v1/properties', { name, city: 'Goa', units: [unit(`${name.slice(0, 3)}1`)] });

  const sign = (body: string) => createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
  const webhook = (body: object, eventId: string, signature?: string) => {
    const text = JSON.stringify(body);
    return request(h.app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Event-Id', eventId)
      .set('X-Razorpay-Signature', signature ?? sign(text))
      .send(text);
  };
  const subEvent = (
    event: string,
    subId: string,
    createdAt: number,
    extra: { payment?: object; start?: number; end?: number } = {},
  ) => ({
    entity: 'event',
    event,
    created_at: createdAt,
    contains: extra.payment ? ['subscription', 'payment'] : ['subscription'],
    payload: {
      subscription: {
        entity: {
          id: subId,
          entity: 'subscription',
          plan_id: 'plan_PRO_M',
          status: event.split('.')[1] === 'charged' ? 'active' : event.split('.')[1],
          current_start: extra.start ?? null,
          current_end: extra.end ?? null,
        },
      },
      ...(extra.payment ? { payment: { entity: extra.payment } } : {}),
    },
  });

  beforeAll(async () => {
    stub = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        stubCalls.push({
          path: req.url ?? '',
          body: data ? JSON.parse(data) : {},
          auth: req.headers.authorization,
        });
        res.setHeader('content-type', 'application/json');
        if (req.url === '/v1/subscriptions') {
          nextSub += 1;
          res.end(
            JSON.stringify({
              id: subIdOf(nextSub),
              status: 'created',
              short_url: `https://rzp.io/i/test${nextSub}`,
            }),
          );
        } else res.end(JSON.stringify({ id: 'ok', status: 'cancelled' }));
      });
    });
    await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r));
    const port = (stub.address() as AddressInfo).port;
    h = await createHarness({
      RAZORPAY_KEY_ID: 'rzp_test_LOCALSTUB',
      RAZORPAY_KEY_SECRET: 'stub-secret-123',
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
      RAZORPAY_API_URL: `http://127.0.0.1:${port}/v1`,
    });
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    // Razorpay plan ids are set by a super-admin; here directly.
    await h.owner.db.execute(sql`
      update plans set provider_plan_ids = '{"razorpay": {"monthly": "plan_PRO_M", "annual": "plan_PRO_A"}}'
       where code = 'professional'`);
  });
  afterAll(async () => {
    await h?.close();
    await new Promise((r) => stub?.close(r));
  });

  it('enforces the property limit on every path, including concurrent requests and restores', async () => {
    const owner = await new Client(h).signUp();
    await owner.createWorkspace('Limit Stays', { plan: 'starter' });
    const ids: string[] = [];
    for (let i = 1; i <= 4; i++) {
      const r = await addProperty(owner, `Villa ${i}`);
      expect(r.status, r.text).toBe(201);
      ids.push(r.body.id);
    }
    // Three requests race for the last free slot: exactly one wins.
    const race = await Promise.all([5, 6, 7].map((n) => addProperty(owner, `Villa ${n}`)));
    expect(race.map((r) => r.status).sort()).toEqual([201, 403, 403]);
    const refused = race.find((r) => r.status === 403)!;
    expect(refused.body.error).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { limit: 'properties', max: 5, plan: 'Starter' },
    });
    expect(refused.body.error.message).toMatch(/Starter plan allows 5 properties/);

    // CSV import reports the limit as an import problem, and writes nothing.
    const values: Record<string, string> = {
      property_code: 'NEW',
      property_name: 'New Villa',
      city: 'Goa',
      country_code: 'IN',
      time_zone: 'Asia/Kolkata',
      currency: 'INR',
      unit_code: 'N1',
      unit_name: 'Room',
      unit_type: '1bhk',
      bedrooms: '1',
      bathrooms: '1',
      max_guests: '2',
      base_rate: '3000',
      min_rate: '1000',
      max_rate: '9000',
      unit_status: 'active',
    };
    const csv = await owner.postCsv(
      '/api/v1/properties/import',
      `${CSV_COLUMNS.join(',')}\n${CSV_COLUMNS.map((c) => values[c] ?? '').join(',')}\n`,
    );
    expect(csv.body.ok).toBe(false);
    expect(JSON.stringify(csv.body.issues)).toMatch(/Starter plan allows 5 properties/);

    // Archiving frees a slot; restoring is refused while the plan is full.
    expect((await owner.post(`/api/v1/properties/${ids[0]}/archive`)).status).toBe(200);
    expect((await addProperty(owner, 'Villa 8')).status).toBe(201);
    const restore = await owner.post(`/api/v1/properties/${ids[0]}/restore`);
    expect(restore.status).toBe(403);
    expect(restore.body.error.code).toBe('PLAN_LIMIT_REACHED');
  });

  it('enforces the user limit when inviting, counting open invitations, and in the database', async () => {
    const owner = await new Client(h).signUp();
    const tenantId = await owner.createWorkspace('Team Stays', { plan: 'starter' });
    await memberWithRole(h, owner, 'manager'); // 2 of 3
    const open = await owner.post('/api/v1/invitations', {
      email: 'third@example.test',
      role: 'operations',
    });
    expect(open.status).toBe(201); // 3 of 3 counting the open invitation
    const over = await owner.post('/api/v1/invitations', {
      email: 'fourth@example.test',
      role: 'read_only',
    });
    expect(over.status).toBe(403);
    expect(over.body.error).toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
      details: { limit: 'users', max: 3 },
    });
    // The database refuses a fourth member whatever the path.
    const [u1, u2] = await Promise.all([new Client(h).signUp(), new Client(h).signUp()]);
    await raw(
      sql`insert into tenant_memberships (tenant_id, user_id, role) values (${tenantId}, ${u1.id}, 'read_only')`,
    );
    await expect(
      raw(
        sql`insert into tenant_memberships (tenant_id, user_id, role) values (${tenantId}, ${u2.id}, 'read_only')`,
      ),
    ).rejects.toMatchObject({ cause: { code: 'BSL01' } });
  });

  it('gates plan features in the API, and switches plans freely during the trial', async () => {
    const owner = await new Client(h).signUp();
    await owner.createWorkspace('Feature Stays', { plan: 'starter' });
    const market = await owner.get('/api/v1/market/competitors');
    expect(market.status).toBe(403);
    expect(market.body.error).toMatchObject({
      code: 'FEATURE_NOT_IN_PLAN',
      details: { feature: 'market_intelligence' },
    });
    expect((await owner.get('/api/v1/channels')).body.error.code).toBe('FEATURE_NOT_IN_PLAN');
    const me = await owner.get('/api/v1/me');
    expect(me.body.currentWorkspace.billing).toMatchObject({
      planCode: 'starter',
      features: { market_intelligence: false, channel_manager: false },
      standing: { effectiveStatus: 'trialing', access: 'full', reason: 'trial' },
    });

    const up = await owner.post('/api/v1/billing/plan', {
      planCode: 'professional',
      interval: 'annual',
    });
    expect(up.status, up.text).toBe(200);
    expect(up.body).toMatchObject({
      planCode: 'professional',
      status: 'trialing',
      billingInterval: 'annual',
    });
    expect((await owner.get('/api/v1/market/competitors')).status).toBe(200);

    for (let i = 1; i <= 6; i++) expect((await addProperty(owner, `Home ${i}`)).status).toBe(201);
    const down = await owner.post('/api/v1/billing/plan', { planCode: 'starter' });
    expect(down.status).toBe(409);
    expect(down.body.error.details).toMatchObject({
      reason: 'over_limits',
      problems: [{ limit: 'properties', used: 6, max: 5 }],
    });
    expect((await owner.post('/api/v1/billing/plan', { planCode: 'nope' })).status).toBe(404);

    const overview = await owner.get('/api/v1/billing');
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({
      subscription: { planCode: 'professional', status: 'trialing' },
      usage: { properties: 6, users: 1 },
      provider: { key: 'razorpay', mode: 'test' },
      graceDays: 7,
    });
    expect(overview.body.plans.map((p: { code: string }) => p.code)).toEqual([
      'starter',
      'professional',
      'business',
    ]);
    expect(overview.body.plans[1].payable).toEqual({ monthly: true, annual: true });
    expect(overview.body.thirdPartyCosts.length).toBeGreaterThan(0);
  });

  it('makes a lapsed workspace read-only (data kept), with billing and settings still usable', async () => {
    const owner = await new Client(h).signUp();
    const tenantId = await owner.createWorkspace('Lapsed Stays', { plan: 'starter' });
    expect((await addProperty(owner, 'Kept Villa')).status).toBe(201);
    await raw(
      sql`update subscriptions set trial_ends_at = now() - interval '1 hour' where tenant_id = ${tenantId}`,
    );

    expect((await owner.get('/api/v1/properties')).body.items).toHaveLength(1);
    const blocked = await addProperty(owner, 'New Villa');
    expect(blocked.status).toBe(402);
    expect(blocked.body.error).toMatchObject({
      code: 'SUBSCRIPTION_INACTIVE',
      details: { reason: 'trial_ended' },
    });
    expect(
      (
        await owner.patch('/api/v1/workspace', {
          name: 'Lapsed Stays Renamed',
          countryCode: 'IN',
          currency: 'INR',
          timeZone: 'Asia/Kolkata',
        })
      ).status,
    ).toBe(200);
    expect((await owner.get('/api/v1/billing')).body.standing).toMatchObject({
      access: 'read_only',
      reason: 'trial_ended',
    });
    // Trial changes are no longer possible: it must be paid for.
    expect(
      (await owner.post('/api/v1/billing/plan', { planCode: 'business' })).body.error.details
        .reason,
    ).toBe('checkout_required');

    // The sweep writes the outcome back and audits it.
    const changed = await h.app.get(BillingScheduler).sweep();
    expect(changed).toBeGreaterThanOrEqual(1);
    const [s] = await raw<{ status: string }>(
      sql`select status from subscriptions where tenant_id = ${tenantId}`,
    );
    expect(s!.status).toBe('expired');
    const audit = await raw<{ action: string }>(
      sql`select action from audit_logs where tenant_id = ${tenantId} and action = 'subscription.trial_ended'`,
    );
    expect(audit).toHaveLength(1);
  });

  it('lets an owner cancel a trial (access continues to its end) and resume it', async () => {
    const owner = await new Client(h).signUp();
    await owner.createWorkspace('Cancel Stays', { plan: 'starter' });
    const c = await owner.post('/api/v1/billing/cancel');
    expect(c.status, c.text).toBe(200);
    expect(c.body).toMatchObject({
      status: 'cancelled',
      standing: { access: 'full', reason: 'cancelled' },
    });
    expect((await addProperty(owner, 'Still Allowed')).status).toBe(201);
    const r = await owner.post('/api/v1/billing/resume');
    expect(r.body.status).toBe('trialing');
    expect((await owner.post('/api/v1/billing/resume')).status).toBe(409);
  });

  it('limits billing to owners (admins may view) and keeps subscriptions read-only for the app role', async () => {
    const owner = await new Client(h).signUp();
    const tenantId = await owner.createWorkspace('Role Stays');
    const admin = await memberWithRole(h, owner, 'admin');
    const manager = await memberWithRole(h, owner, 'manager');
    expect((await admin.get('/api/v1/billing')).status).toBe(200);
    expect((await admin.post('/api/v1/billing/plan', { planCode: 'starter' })).status).toBe(403);
    expect(
      (await admin.post('/api/v1/billing/checkout', { planCode: 'professional' })).status,
    ).toBe(403);
    expect((await manager.get('/api/v1/billing')).status).toBe(403);

    const app = (await import('../../src/db/client.js')).createDatabase(
      process.env.TEST_DATABASE_URL!,
      { max: 1 },
    );
    try {
      const updated = await app.db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
        return (
          await tx.execute(
            sql`update subscriptions set status = 'active' where tenant_id = ${tenantId}`,
          )
        ).rowCount;
      });
      expect(updated).toBe(0);
      await expect(app.db.execute(sql`select * from payment_events limit 1`)).rejects.toMatchObject(
        {
          cause: { code: '42501' },
        },
      );
    } finally {
      await app.close();
    }
  });

  it('pays through a Razorpay TEST-MODE checkout: signed webhooks only, once per event', async () => {
    const owner = await new Client(h).signUp();
    const tenantId = await owner.createWorkspace('Paying Stays', { plan: 'starter' });

    expect(
      (await owner.post('/api/v1/billing/checkout', { planCode: 'business' })).body.error.details
        .reason,
    ).toBe('no_provider_plan');
    const co = await owner.post('/api/v1/billing/checkout', {
      planCode: 'professional',
      interval: 'monthly',
    });
    expect(co.status, co.text).toBe(201);
    expect(co.body).toMatchObject({
      checkoutUrl: expect.stringMatching(/^https:\/\/rzp\.io\/i\/test/),
      mode: 'test',
    });
    const call = stubCalls.at(-1)!;
    expect(call.path).toBe('/v1/subscriptions');
    expect(call.auth).toBe(
      `Basic ${Buffer.from('rzp_test_LOCALSTUB:stub-secret-123').toString('base64')}`,
    );
    expect(call.body).toMatchObject({ plan_id: 'plan_PRO_M', notes: { tenant_id: tenantId } });
    const subId = subIdOf(nextSub);
    // Nothing changes until the provider confirms payment.
    expect((await owner.get('/api/v1/billing')).body.subscription).toMatchObject({
      planCode: 'starter',
      status: 'trialing',
    });

    const t0 = Math.floor(Date.now() / 1000);
    const period = { start: t0, end: t0 + 30 * 86400 };
    const charged = subEvent('subscription.charged', subId, t0, {
      ...period,
      payment: {
        id: `pay_1_${RUN}`,
        amount: 249900,
        currency: 'INR',
        status: 'captured',
        invoice_id: `inv_1_${RUN}`,
      },
    });

    // Unsigned, wrongly signed and tampered requests are refused and not stored.
    expect((await webhook(charged, `evt_bad_${RUN}`, 'a'.repeat(64))).status).toBe(401);
    const tampered = await request(h.app.getHttpServer())
      .post('/api/v1/billing/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', sign(JSON.stringify(charged)))
      .send(JSON.stringify({ ...charged, event: 'subscription.cancelled' }));
    expect(tampered.status).toBe(401);
    expect(
      (await request(h.app.getHttpServer()).post('/api/v1/billing/webhooks/stripe').send('{}'))
        .status,
    ).toBe(404);

    const first = await webhook(charged, `evt_1_${RUN}`);
    expect(first.status, first.text).toBe(200);
    expect(first.body.outcome).toBe('applied');
    // The same event again, even concurrently, changes nothing.
    const dupes = await Promise.all([
      webhook(charged, `evt_1_${RUN}`),
      webhook(charged, `evt_1_${RUN}`),
    ]);
    expect(dupes.map((d) => d.body.outcome)).toEqual(['duplicate', 'duplicate']);
    const events = await raw(
      sql`select 1 from payment_events where provider = 'razorpay' and event_id = ${`evt_1_${RUN}`}`,
    );
    expect(events).toHaveLength(1);

    let b = (await owner.get('/api/v1/billing')).body;
    expect(b.subscription).toMatchObject({
      planCode: 'professional',
      status: 'active',
      billingInterval: 'monthly',
      provider: 'razorpay',
      providerSubscriptionId: subId,
      currentPeriodEnd: new Date(period.end * 1000).toISOString(),
    });
    expect(b.invoices).toEqual([
      expect.objectContaining({
        number: `RZP-inv_1_${RUN}`,
        status: 'paid',
        total: '2499.00',
        currency: 'INR',
      }),
    ]);
    expect(b.pendingCheckouts).toEqual([]);
    expect((await owner.get('/api/v1/market/competitors')).status).toBe(200);

    // A failed renewal: past due with a 7-day grace period; still fully usable.
    const failed = subEvent('subscription.pending', subId, t0 + 60, {
      payment: { id: `pay_2_${RUN}`, amount: 249900, currency: 'INR', status: 'failed' },
    });
    expect((await webhook(failed, `evt_2_${RUN}`)).body.outcome).toBe('applied');
    b = (await owner.get('/api/v1/billing')).body;
    expect(b.standing).toMatchObject({
      effectiveStatus: 'past_due',
      access: 'full',
      reason: 'grace',
      daysLeft: 7,
    });
    expect(b.invoices.map((i: { status: string }) => i.status).sort()).toEqual(['failed', 'paid']);
    expect((await addProperty(owner, 'During Grace')).status).toBe(201);

    // A late, older event does not undo the newer state.
    expect(
      (await webhook(subEvent('subscription.activated', subId, t0 - 600), `evt_old_${RUN}`)).body
        .outcome,
    ).toBe('ignored');
    expect((await owner.get('/api/v1/billing')).body.subscription.status).toBe('past_due');

    // Grace runs out: read-only.
    await raw(
      sql`update subscriptions set grace_until = now() - interval '1 minute' where tenant_id = ${tenantId}`,
    );
    expect((await addProperty(owner, 'After Grace')).status).toBe(402);

    // The retried payment succeeds: active again, grace cleared.
    const retried = subEvent('subscription.charged', subId, t0 + 120, {
      start: period.start,
      end: period.end,
      payment: {
        id: `pay_3_${RUN}`,
        amount: 249900,
        currency: 'INR',
        status: 'captured',
        invoice_id: `inv_2_${RUN}`,
      },
    });
    expect((await webhook(retried, `evt_3_${RUN}`)).body.outcome).toBe('applied');
    b = (await owner.get('/api/v1/billing')).body;
    expect(b.subscription).toMatchObject({ status: 'active', graceUntil: null });
    expect(b.standing.access).toBe('full');

    // Cancelling cancels at Razorpay at the end of the cycle; access continues until then.
    const cancel = await owner.post('/api/v1/billing/cancel');
    expect(cancel.status, cancel.text).toBe(200);
    expect(stubCalls.at(-1)).toMatchObject({
      path: `/v1/subscriptions/${subId}/cancel`,
      body: { cancel_at_cycle_end: 1 },
    });
    expect(cancel.body.standing).toMatchObject({ access: 'full', reason: 'cancelled' });

    // Webhooks for subscriptions we do not know are stored and ignored.
    expect(
      (await webhook(subEvent('subscription.charged', 'sub_UNKNOWN', t0), `evt_4_${RUN}`)).body
        .outcome,
    ).toBe('ignored');
    const audit = await raw<{ action: string }>(
      sql`select action from audit_logs where tenant_id = ${tenantId} and action like 'subscription.%' order by created_at`,
    );
    expect(audit.map((a) => a.action)).toEqual([
      'subscription.activated',
      'subscription.past_due',
      'subscription.active',
      'subscription.cancelled',
    ]);
  });

  it('gives super-admins a view of every workspace, manual subscription changes and plan editing', async () => {
    const owner = await new Client(h).signUp();
    const tenantId = await owner.createWorkspace('Pilot Stays', { plan: 'starter' });
    const admin = await new Client(h).signUp();

    expect((await admin.get('/api/v1/platform/tenants')).status).toBe(403);
    expect((await owner.get('/api/v1/platform/tenants')).status).toBe(403);
    expect((await admin.get('/api/v1/me')).body.isPlatformAdmin).toBe(false);
    await platformAdmin(ownerUrl!, 'grant', admin.email, 'test');
    expect((await admin.get('/api/v1/me')).body.isPlatformAdmin).toBe(true);

    const list = await admin.get('/api/v1/platform/tenants?q=Pilot');
    expect(list.status).toBe(200);
    const row = list.body.items.find((i: { id: string }) => i.id === tenantId);
    expect(row).toMatchObject({
      owners: [owner.email],
      subscription: { planCode: 'starter', status: 'trialing' },
      standing: { access: 'full' },
    });

    // A pilot paid by bank transfer: active until a date, on Business.
    const until = new Date(Date.now() + 90 * 86_400_000).toISOString();
    const upd = await admin.patch(`/api/v1/platform/tenants/${tenantId}/subscription`, {
      planCode: 'business',
      status: 'active',
      currentPeriodEnd: until,
      notes: 'Pilot, paid by bank transfer',
    });
    expect(upd.status, upd.text).toBe(200);
    expect(upd.body).toMatchObject({
      planCode: 'business',
      status: 'active',
      currentPeriodEnd: until,
    });
    // Active cannot go back to a trial by hand.
    expect(
      (
        await admin.patch(`/api/v1/platform/tenants/${tenantId}/subscription`, {
          status: 'trialing',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await admin.patch(`/api/v1/platform/tenants/${tenantId}/subscription`, {
          status: 'past_due',
          graceUntil: until,
        })
      ).status,
    ).toBe(200);
    const detail = await admin.get(`/api/v1/platform/tenants/${tenantId}`);
    expect(detail.body).toMatchObject({
      notes: 'Pilot, paid by bank transfer',
      usage: { users: 1 },
    });
    expect(detail.body.audit[0]).toMatchObject({
      action: 'subscription.changed_by_admin',
      actorUserId: admin.id,
    });
    expect(
      (
        await admin.patch(`/api/v1/platform/tenants/${tenantId}/subscription`, {
          status: 'expired',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await admin.patch(`/api/v1/platform/tenants/${tenantId}/subscription`, {
          status: 'past_due',
        })
      ).status,
    ).toBe(409);
    // An expired workspace can be given a new trial, which needs an end date in the future.
    const noDate = await admin.patch(`/api/v1/platform/tenants/${tenantId}/subscription`, {
      status: 'trialing',
      trialEndsAt: null,
    });
    expect(noDate.status).toBe(400);
    expect(noDate.body.error.details[0].path).toBe('trialEndsAt');
    const trial = await admin.patch(`/api/v1/platform/tenants/${tenantId}/subscription`, {
      status: 'trialing',
      trialEndsAt: until,
    });
    expect(trial.body).toMatchObject({ status: 'trialing', standing: { access: 'full' } });

    // Plan catalogue: edit limits, prices, features and Razorpay plan ids; add a plan.
    const plans = (await admin.get('/api/v1/platform/plans')).body.items;
    const starter = plans.find((p: { code: string }) => p.code === 'starter');
    const edit = await admin.patch(`/api/v1/platform/plans/${starter.id}`, {
      monthlyPrice: '999',
      features: { market_intelligence: false },
      providerPlanIds: { razorpay: { monthly: 'plan_START_M' } },
    });
    expect(edit.status, edit.text).toBe(200);
    expect(edit.body.plan).toMatchObject({
      monthlyPrice: '999.00',
      payable: { monthly: true, annual: false },
    });
    expect(
      (await admin.patch(`/api/v1/platform/plans/${starter.id}`, { maxProperties: 0 })).status,
    ).toBe(400);
    const created = await admin.post('/api/v1/platform/plans', {
      code: `pilot-${Date.now().toString(36)}`,
      name: 'Pilot',
      maxProperties: null,
      maxUnits: null,
      maxUsers: 5,
      monthlyPrice: null,
      annualPrice: null,
      isActive: false,
    });
    expect(created.status, created.text).toBe(201);
    expect(created.body.limits).toEqual({ properties: null, units: null, users: 5 });
    // Restore the example price so other tests see the seed values.
    await admin.patch(`/api/v1/platform/plans/${starter.id}`, {
      monthlyPrice: null,
      providerPlanIds: { razorpay: { monthly: null } },
    });
    await platformAdmin(ownerUrl!, 'revoke', admin.email);
    expect((await admin.get('/api/v1/platform/tenants')).status).toBe(403);
  });
});
