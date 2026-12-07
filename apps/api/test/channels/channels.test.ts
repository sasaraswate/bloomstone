import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../../src/bookings/dates.js';
import { mockAdapter, signMockWebhook } from '../../src/channels/adapters/mock/index.js';
import { backoffSeconds, ChannelSyncService } from '../../src/channels/sync.service.js';
import { seedPlatform } from '../../src/db/seed.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';

/**
 * Prompt 11 acceptance (API): channel registry and capability matrix, connections, encrypted
 * credentials, listing mapping, the sync queue (idempotency, retries, dead jobs, leases),
 * signed webhooks with de-duplication, permissions and tenant isolation. Only the mock
 * connector is exercised; no OTA is contacted.
 */
const today = todayIn('Asia/Kolkata');
const day = (n: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const C = '/api/v1/channels';

describe.skipIf(!authConfigured)('channel connector framework', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;
  let sync: ChannelSyncService;
  const unit: string[] = [];

  beforeAll(async () => {
    h = await createHarness();
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    sync = h.app.get(ChannelSyncService);
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Channel Stays');
    const res = await owner.post('/api/v1/properties', {
      name: 'Hill Crest',
      city: 'Lonavala',
      units: ['H1', 'H2', 'H3'].map((code) => ({
        code,
        name: `Room ${code}`,
        unitType: '1bhk',
        bedrooms: 1,
        bathrooms: 1,
        maxGuests: 4,
        baseRate: '4000',
        minRate: '3000',
        maxRate: '9000',
      })),
    });
    expect(res.status).toBe(201);
    unit.push(...res.body.units.map((u: { id: string }) => u.id));
  });
  afterAll(async () => h?.close());

  const raw = <T>(q: ReturnType<typeof sql>) => h.owner.db.execute(q).then((r) => r.rows as T[]);
  /** Makes failed jobs due now (instead of waiting for backoff) and runs the queue. */
  const runAllNow = async () => {
    await raw(
      sql`update sync_jobs set run_after = now() where tenant_id = ${tenantId} and status in ('failed','running')`,
    );
    return sync.drain();
  };
  const job = async (id: string) => (await owner.get(`${C}/jobs/${id}`)).body;
  const enqueue = (account: string, type: string, idempotencyKey?: string) =>
    owner.post(`${C}/accounts/${account}/jobs`, {
      type,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });

  it('shows the capability matrix: OTAs need partner approval, iCal is calendar-only', async () => {
    const r = await owner.get(C);
    expect(r.status).toBe(200);
    const byKey = Object.fromEntries(r.body.channels.map((c: { key: string }) => [c.key, c]));
    expect(Object.keys(byKey)).toEqual([
      'direct',
      'manual',
      'ical',
      'airbnb',
      'booking_com',
      'agoda',
      'makemytrip',
      'expedia',
      'mock',
    ]);
    for (const k of ['airbnb', 'booking_com', 'agoda', 'makemytrip', 'expedia']) {
      expect(byKey[k]).toMatchObject({ status: 'awaiting_partner_approval', connectable: false });
      expect(Object.values(byKey[k].capabilities).some(Boolean)).toBe(false);
    }
    expect(byKey.ical).toMatchObject({ status: 'calendar_only', connectable: false });
    expect(byKey.mock).toMatchObject({ status: 'dev_only', connectable: true });
    expect(r.body.accounts).toEqual([]);
  });

  let acct = '';
  it('connects only channels that can be connected', async () => {
    for (const channelKey of ['airbnb', 'booking_com', 'ical', 'manual']) {
      const r = await owner.post(`${C}/accounts`, { channelKey, displayName: 'X' });
      expect(r.status, channelKey).toBe(409);
      expect(r.body.error.details.reason).toBe('not_connectable');
    }
    expect(
      (await owner.post(`${C}/accounts`, { channelKey: 'nope', displayName: 'X' })).status,
    ).toBe(400);
    const ok = await owner.post(`${C}/accounts`, { channelKey: 'mock', displayName: 'Mock OTA' });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ status: 'not_connected', hasCredentials: false });
    acct = ok.body.id;
    // Nothing can sync before credentials exist.
    expect((await enqueue(acct, 'import_listings')).status).toBe(409);
  });

  it('stores credentials encrypted, never returns them and never accepts passwords', async () => {
    const pw = await owner.put(`${C}/accounts/${acct}/credentials`, { values: { password: 'x' } });
    expect(pw.status).toBe(400);
    expect(JSON.stringify(pw.body)).toMatch(/never stores channel passwords/);
    const unknown = await owner.put(`${C}/accounts/${acct}/credentials`, {
      values: { token: 'x' },
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details[0].path).toBe('values.token');

    const r = await owner.put(`${C}/accounts/${acct}/credentials`, {
      values: { apiKey: 'mock_secret_value_1234' },
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ fields: ['apiKey'], job: { deduplicated: false } });
    expect(JSON.stringify(r.body)).not.toContain('mock_secret_value');

    const stored = await raw<{ encrypted_value: string; hint: string }>(
      sql`select encrypted_value, hint from channel_credentials where channel_account_id = ${acct}`,
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]!.encrypted_value).toMatch(/^v1\./);
    expect(stored[0]!.encrypted_value).not.toContain('mock_secret');
    expect(stored[0]!.hint).toBe('1234');
    const audit = await raw<{ after: unknown }>(
      sql`select after from audit_logs where tenant_id = ${tenantId} and action = 'channel_account.credentials_set'`,
    );
    expect(JSON.stringify(audit)).not.toContain('mock_secret');

    const detail = await owner.get(`${C}/accounts/${acct}`);
    expect(detail.body.credentials).toEqual([
      expect.objectContaining({ key: 'apiKey', set: true, hint: '1234' }),
    ]);
    expect(JSON.stringify(detail.body)).not.toContain('mock_secret');
  });

  it('tests the connection through the queue', async () => {
    expect(await sync.drain()).toBeGreaterThanOrEqual(1);
    const d = (await owner.get(`${C}/accounts/${acct}`)).body;
    expect(d.account).toMatchObject({ status: 'connected', lastError: null });
    expect(d.account.externalAccountId).toMatch(/^mock-account-/);
    expect(d.jobs[0]).toMatchObject({
      jobType: 'test_connection',
      status: 'succeeded',
      attempts: 1,
    });
    const j = await job(d.jobs[0].id);
    expect(j.logs.map((l: { message: string }) => l.message)).toContain('Connection works');
  });

  let listings: { id: string; externalListingId: string }[] = [];
  it('imports listings idempotently and maps them to units', async () => {
    const q = await enqueue(acct, 'import_listings', 'listings-run-1');
    expect(q.status).toBe(201);
    const again = await enqueue(acct, 'import_listings', 'listings-run-1');
    expect(again.body).toEqual({ id: q.body.id, deduplicated: true });
    await sync.drain();
    expect((await job(q.body.id)).job).toMatchObject({
      status: 'succeeded',
      result: { listings: 3, created: 3 },
    });
    // A second import finds the same listings and creates none.
    await enqueue(acct, 'import_listings', 'listings-run-2');
    await sync.drain();
    listings = (await owner.get(`${C}/accounts/${acct}`)).body.listings;
    expect(listings).toHaveLength(3);

    const map = (i: number, body: object) =>
      owner.put(`${C}/listings/${listings[i]!.id}/mapping`, body);
    expect(
      (await map(0, { unitId: unit[0], syncAvailability: true, syncRates: true })).status,
    ).toBe(200);
    const dup = await map(1, { unitId: unit[0] });
    expect(dup.status).toBe(409);
    expect(dup.body.error.message).toMatch(/already mapped/);
    expect((await map(1, { unitId: '00000000-0000-4000-8000-000000000000' })).status).toBe(400);
    expect((await map(1, { unitId: unit[1], syncAvailability: true })).status).toBe(200);
    // Re-mapping replaces the previous mapping; null unmaps.
    expect((await map(2, { unitId: unit[2] })).status).toBe(200);
    expect((await map(2, { unitId: null })).status).toBe(200);
    const d = (await owner.get(`${C}/accounts/${acct}`)).body;
    expect(
      d.listings.map((l: { mapping: { unitId: string } | null }) => l.mapping?.unitId ?? null),
    ).toEqual([unit[0], unit[1], null]);
  });

  it('imports reservations as bookings, once, and reports conflicts without failing', async () => {
    // Listing 2's reservation (12 days ahead) collides with a booking made by hand.
    const manual = await owner.post('/api/v1/bookings', {
      unitId: unit[1],
      checkIn: day(12),
      checkOut: day(13),
      guest: { fullName: 'Walk In' },
    });
    expect(manual.status).toBe(201);

    const q = await enqueue(acct, 'import_reservations', 'reservations-run-1');
    await sync.drain();
    const j = await job(q.body.id);
    expect(j.job).toMatchObject({
      status: 'succeeded',
      result: { seen: 4, created: 1, existing: 0, unmapped: 1, conflicts: 1, cancelled: 0 },
    });
    const messages = j.logs.map((l: { message: string }) => l.message).join('\n');
    expect(messages).toMatch(/Skipped .*-3-R1: listing .* is not mapped/);
    expect(messages).toMatch(/Could not import .*-2-R1/);

    const b = await owner.get(`/api/v1/bookings?q=${listings[0]!.externalListingId}-R1`);
    expect(b.body.items).toHaveLength(1);
    expect(b.body.items[0]).toMatchObject({
      checkIn: day(7),
      checkOut: day(9),
      status: 'confirmed',
    });

    await enqueue(acct, 'import_reservations', 'reservations-run-2');
    await sync.drain();
    const again = (await owner.get(`${C}/accounts/${acct}`)).body.jobs[0];
    expect(again.result).toMatchObject({ created: 0, existing: 1 });
    expect(
      (await owner.get(`/api/v1/bookings?q=${listings[0]!.externalListingId}-R1`)).body.items,
    ).toHaveLength(1);
  });

  it('sends availability, rates and restrictions for mapped units', async () => {
    const a = await enqueue(acct, 'push_availability', 'push-av-1');
    const r = await enqueue(acct, 'push_rates', 'push-rates-1');
    const s = await enqueue(acct, 'push_restrictions', 'push-restr-1');
    await sync.drain();
    expect((await job(a.body.id)).job.result).toEqual({ listings: 2, nights: 360 });
    expect((await job(r.body.id)).job.result).toEqual({ listings: 1, nights: 180 });
    expect((await job(s.body.id)).job.result).toEqual({ listings: 1, nights: 180 });

    const ctx = {
      accountId: acct,
      externalAccountId: null,
      credentials: { apiKey: 'mock_x' },
      attempt: 1,
      today,
    };
    const av = await mockAdapter.readAvailability!(ctx, listings[0]!.externalListingId, {
      from: day(6),
      to: day(10),
    });
    // The imported stay (day 7 to 9) is unavailable; the nights around it are open.
    expect(av.map((d) => d.available)).toEqual([true, false, false, true]);
    const rates = await mockAdapter.readRates!(ctx, listings[0]!.externalListingId, {
      from: day(1),
      to: day(2),
    });
    expect(rates).toEqual([
      { date: day(1), amount: expect.stringMatching(/^\d+(\.\d{2})?$/), currency: 'INR' },
    ]);
  });

  it('retries temporary failures with backoff, then gives up', async () => {
    expect([1, 2, 3, 4, 8, 20].map((n) => backoffSeconds(n))).toEqual([
      30, 60, 120, 240, 3600, 3600,
    ]);
    expect(backoffSeconds(1, 600)).toBe(600);

    await owner.put(`${C}/accounts/${acct}/credentials`, { values: { apiKey: 'mock_flaky' } });
    await sync.drain(); // the connection test fails once…
    let d = (await owner.get(`${C}/accounts/${acct}`)).body;
    expect(d.jobs[0]).toMatchObject({ jobType: 'test_connection', status: 'failed', attempts: 1 });
    expect(new Date(d.jobs[0].runAfter).getTime()).toBeGreaterThan(Date.now() + 20_000);
    expect(d.account.status).toBe('not_connected'); // a pending retry is not an error
    await runAllNow(); // …and the retry succeeds
    d = (await owner.get(`${C}/accounts/${acct}`)).body;
    expect(d.jobs[0]).toMatchObject({ status: 'succeeded', attempts: 2 });
    expect(d.account.status).toBe('connected');

    await owner.put(`${C}/accounts/${acct}/credentials`, { values: { apiKey: 'mock_down' } });
    for (let i = 0; i < 6; i++) await runAllNow();
    d = (await owner.get(`${C}/accounts/${acct}`)).body;
    expect(d.jobs[0]).toMatchObject({ status: 'dead', attempts: 5 });
    expect(d.account).toMatchObject({ status: 'error', lastError: 'Mock: service unavailable' });
    const logs = (await job(d.jobs[0].id)).logs.map((l: { message: string }) => l.message);
    expect(logs).toContain('No attempts left; giving up');

    // Retry puts it back with fresh attempts; with a working key it succeeds.
    await owner.put(`${C}/accounts/${acct}/credentials`, { values: { apiKey: 'mock_ok_9999' } });
    await sync.drain();
    const retry = await owner.post(`${C}/jobs/${d.jobs[0].id}/retry`);
    expect(retry.status).toBe(201);
    await sync.drain();
    expect((await job(d.jobs[0].id)).job).toMatchObject({ status: 'succeeded', attempts: 1 });
    expect((await owner.post(`${C}/jobs/${d.jobs[0].id}/retry`)).status).toBe(409);
  });

  it('stops at once on authentication errors', async () => {
    await owner.put(`${C}/accounts/${acct}/credentials`, { values: { apiKey: 'mock_fail_auth' } });
    await sync.drain();
    const d = (await owner.get(`${C}/accounts/${acct}`)).body;
    expect(d.jobs[0]).toMatchObject({
      status: 'dead',
      attempts: 1,
      lastError: 'Mock: API key rejected',
    });
    expect(d.account.status).toBe('error');
    await owner.put(`${C}/accounts/${acct}/credentials`, { values: { apiKey: 'mock_ok_9999' } });
    await sync.drain();
    expect((await owner.get(`${C}/accounts/${acct}`)).body.account.status).toBe('connected');
  });

  it('reclaims a job whose worker died (expired lease)', async () => {
    const q = await enqueue(acct, 'import_listings', 'lease-test-1');
    await raw(
      sql`update sync_jobs set status = 'running', attempts = 1, run_after = now() - interval '1 second' where id = ${q.body.id}`,
    );
    await sync.drain();
    expect((await job(q.body.id)).job).toMatchObject({ status: 'succeeded', attempts: 2 });
  });

  const webhookBody = (id: string, type: string, extra: object = {}) =>
    JSON.stringify({
      id,
      type,
      reservation: {
        externalId: 'WH-1',
        listingExternalId: listings[0]!.externalListingId,
        checkIn: day(40),
        checkOut: day(43),
        adults: 2,
        guestName: 'Webhook Guest',
        total: '12000.00',
        currency: 'INR',
        ...extra,
      },
    });
  /** Raw POST like an external sender: no session cookie, signature over the exact bytes. */
  const sendWebhook = (account: string, body: string, signature?: string) => {
    const r = request(h.app.getHttpServer())
      .post(`${C}/webhooks/${account}`)
      .set('Content-Type', 'application/json')
      .set(
        'X-Forwarded-For',
        `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
      );
    if (signature) r.set('X-Mock-Signature', signature);
    return r.send(body);
  };

  let secret = '';
  it('accepts only correctly signed webhooks, once per event', async () => {
    const body = webhookBody('evt-100', 'reservation.created');
    // No signing secret yet: refused.
    expect((await sendWebhook(acct, body, signMockWebhook(body, 'guess'))).status).toBe(401);

    const s = await owner.post(`${C}/accounts/${acct}/webhook-secret`);
    expect(s.status).toBe(201);
    expect(s.body.url).toMatch(new RegExp(`/api/v1/channels/webhooks/${acct}$`));
    secret = s.body.secret;
    expect(secret).toMatch(/^whsec_/);
    expect(JSON.stringify((await owner.get(`${C}/accounts/${acct}`)).body)).not.toContain(secret);

    expect((await sendWebhook(acct, body)).status).toBe(401);
    expect((await sendWebhook(acct, body, signMockWebhook(body, 'wrong'))).status).toBe(401);
    expect((await sendWebhook(acct, `${body} `, signMockWebhook(body, secret))).status).toBe(401);
    const stored = await raw(sql`select 1 from webhook_events where channel_account_id = ${acct}`);
    expect(stored).toHaveLength(0); // refused requests are not stored

    const ok = await sendWebhook(acct, body, signMockWebhook(body, secret));
    expect(ok.status).toBe(202);
    expect(ok.body).toMatchObject({ received: true, duplicate: false });
    const dup = await sendWebhook(acct, body, signMockWebhook(body, secret));
    expect(dup.status).toBe(202);
    expect(dup.body).toEqual({ received: true, duplicate: true, jobId: null });

    await sync.drain();
    const j = await job(ok.body.jobId);
    expect(j.job).toMatchObject({
      jobType: 'process_webhook',
      status: 'succeeded',
      trigger: 'webhook',
    });
    const b = await owner.get('/api/v1/bookings?q=WH-1');
    expect(b.body.items).toHaveLength(1);
    expect(b.body.items[0]).toMatchObject({ checkIn: day(40), status: 'confirmed' });
    const ev = await raw<{ status: string; signature_valid: boolean }>(
      sql`select status, signature_valid from webhook_events where channel_account_id = ${acct}`,
    );
    expect(ev).toEqual([{ status: 'processed', signature_valid: true }]);
  });

  it('cancels bookings from cancellation webhooks and flags modifications', async () => {
    const mod = webhookBody('evt-101', 'reservation.modified', { checkOut: day(44) });
    const m = await sendWebhook(acct, mod, signMockWebhook(mod, secret));
    const cancel = webhookBody('evt-102', 'reservation.cancelled');
    const c = await sendWebhook(acct, cancel, signMockWebhook(cancel, secret));
    expect([m.status, c.status]).toEqual([202, 202]);
    await sync.drain();
    const modLogs = (await job(m.body.jobId)).logs.map((l: { message: string }) => l.message);
    expect(modLogs.join('\n')).toMatch(/changed on the channel: check its dates/);
    expect((await job(c.body.jobId)).job.result).toMatchObject({ cancelled: 1 });
    const b = await raw<{ status: string }>(
      sql`select b.status from bookings b join booking_channel_refs r on r.booking_id = b.id
          where r.channel_account_id = ${acct} and r.external_booking_id = 'WH-1'`,
    );
    expect(b).toEqual([{ status: 'cancelled' }]);
  });

  it('refuses webhooks for unknown or disabled connections', async () => {
    const body = webhookBody('evt-200', 'reservation.created');
    expect((await sendWebhook('not-a-uuid', body, 'x')).status).toBe(404);
    expect((await sendWebhook('00000000-0000-4000-8000-000000000000', body, 'x')).status).toBe(404);

    const second = await owner.post(`${C}/accounts`, { channelKey: 'mock', displayName: 'Second' });
    await owner.put(`${C}/accounts/${second.body.id}/credentials`, {
      values: { apiKey: 'mock_a' },
    });
    await owner.put(`${C}/accounts/${second.body.id}/credentials`, {
      values: { apiKey: 'mock_b' },
    });
    const off = await owner.patch(`${C}/accounts/${second.body.id}`, { enabled: false });
    expect(off.body.status).toBe('disabled');
    // Queued work for a disabled connection is cancelled and nothing new can be queued.
    const jobs = (await owner.get(`${C}/jobs?accountId=${second.body.id}`)).body.items;
    expect(jobs.every((j: { status: string }) => j.status === 'dead')).toBe(true);
    expect((await enqueue(second.body.id, 'import_listings')).status).toBe(409);
    expect((await sendWebhook(second.body.id, body, signMockWebhook(body, secret))).status).toBe(
      404,
    );
    const on = await owner.patch(`${C}/accounts/${second.body.id}`, { enabled: true });
    expect(on.body.status).toBe('not_connected');
  });

  it('enforces permissions and keeps workspaces apart', async () => {
    const manager = await memberWithRole(h, owner, 'manager');
    expect((await manager.get(C)).status).toBe(200);
    expect((await manager.get(`${C}/accounts/${acct}`)).status).toBe(200);
    expect(
      (await manager.post(`${C}/accounts`, { channelKey: 'mock', displayName: 'M' })).status,
    ).toBe(403);
    expect(
      (await manager.put(`${C}/accounts/${acct}/credentials`, { values: { apiKey: 'mock_m' } }))
        .status,
    ).toBe(403);
    expect(
      (await manager.post(`${C}/accounts/${acct}/jobs`, { type: 'import_listings' })).status,
    ).toBe(403);
    expect(
      (await manager.put(`${C}/listings/${listings[2]!.id}/mapping`, { unitId: null })).status,
    ).toBe(403);
    // process_webhook is internal only.
    expect((await enqueue(acct, 'process_webhook')).status).toBe(400);

    const other = await new Client(h).signUp();
    await other.createWorkspace('Other Channels');
    expect((await other.get(`${C}/accounts/${acct}`)).status).toBe(404);
    expect((await other.get(C)).body.accounts).toEqual([]);
    expect(
      (await other.put(`${C}/listings/${listings[0]!.id}/mapping`, { unitId: null })).status,
    ).toBe(404);
    expect(
      (await other.post(`${C}/accounts/${acct}/jobs`, { type: 'import_listings' })).status,
    ).toBe(404);
    const theirs = await other.post(`${C}/accounts`, { channelKey: 'mock', displayName: 'Theirs' });
    // Our signing secret does not work for their connection.
    const body = webhookBody('evt-300', 'reservation.created');
    await other.post(`${C}/accounts/${theirs.body.id}/webhook-secret`);
    expect((await sendWebhook(theirs.body.id, body, signMockWebhook(body, secret))).status).toBe(
      401,
    );
  });

  it('turns the mock connector off when configured (production)', async () => {
    const h2 = await createHarness({ CHANNEL_MOCK_ENABLED: 'false' });
    try {
      const c = await new Client(h2).signUp();
      await c.createWorkspace('No Mock');
      const cat = await c.get(C);
      expect(cat.body.channels.find((x: { key: string }) => x.key === 'mock').connectable).toBe(
        false,
      );
      const r = await c.post(`${C}/accounts`, { channelKey: 'mock', displayName: 'X' });
      expect(r.status).toBe(409);
    } finally {
      await h2.close();
    }
  });
});
