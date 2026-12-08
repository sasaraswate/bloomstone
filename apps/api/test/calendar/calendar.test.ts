import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../../src/bookings/dates.js';
import { seedPlatform } from '../../src/db/seed.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';

/**
 * Prompt 7 acceptance: central calendar, availability, blocks, and double-booking prevention
 * under concurrency, with the [check-in, check-out) night semantics.
 */
const today = todayIn('Asia/Kolkata');
const day = (n: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!authConfigured)('calendar and availability', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;
  let propertyId: string;
  const unit: string[] = [];

  beforeAll(async () => {
    h = await createHarness();
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Calendar Stays');
    const res = await owner.post('/api/v1/properties', {
      name: 'Harbour View',
      city: 'Goa',
      units: ['U1', 'U2', 'U3', 'U4', 'U5', 'U6'].map((code) => ({
        code,
        name: `Room ${code}`,
        unitType: '1bhk',
        bedrooms: 1,
        bathrooms: 1,
        maxGuests: 3,
        baseRate: '3000',
        minRate: '2000',
        maxRate: '6000',
      })),
    });
    expect(res.status).toBe(201);
    propertyId = res.body.id;
    unit.push(...res.body.units.map((u: { id: string }) => u.id));
  });
  afterAll(async () => h?.close());

  const book = (unitId: string, from: number, to: number, over: Record<string, unknown> = {}) =>
    owner.post('/api/v1/bookings', {
      unitId,
      checkIn: day(from),
      checkOut: day(to),
      adults: 2,
      guest: { fullName: 'Calendar Guest' },
      ...over,
    });
  const block = (unitId: string, from: number, to: number, blockType = 'owner') =>
    owner.post('/api/v1/blocks', {
      unitId,
      blockType,
      startDate: day(from),
      endDate: day(to),
      reason: 'Owner visit',
    });

  it('lets exactly one of many simultaneous overlapping bookings through', async () => {
    const attempts = await Promise.all(
      Array.from({ length: 8 }, (_, i) => book(unit[0]!, 10 + (i % 2), 13 + (i % 3))),
    );
    const codes = attempts.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(7);
    for (const r of attempts.filter((x) => x.status === 409)) {
      expect(r.body.error.message).toMatch(/overlap/);
    }
    const n = await h.owner.db.execute(
      sql`select count(*)::int as n from inventory_claims where unit_id = ${unit[0]!}`,
    );
    expect(n.rows[0]).toEqual({ n: 1 });
  });

  it('lets exactly one of a simultaneous booking and owner block through', async () => {
    const [a, b] = await Promise.all([book(unit[1]!, 20, 23), block(unit[1]!, 21, 22)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });

  it('allows adjacent stays and blocks: the check-out day is not an occupied night', async () => {
    expect((await book(unit[2]!, 30, 32)).status).toBe(201); // nights 30, 31
    expect((await book(unit[2]!, 32, 34)).status).toBe(201); // arrives the day the first leaves
    expect((await book(unit[2]!, 28, 30)).status).toBe(201); // leaves the day the first arrives
    expect((await block(unit[2]!, 34, 36, 'maintenance')).status).toBe(201);
    expect((await block(unit[2]!, 26, 28, 'owner')).status).toBe(201);
    expect((await book(unit[2]!, 31, 33)).status).toBe(409); // straddles two stays
    expect((await book(unit[2]!, 35, 36)).status).toBe(409); // inside the maintenance block
    // A one-night stay on the boundary night is refused, the night after the block is free.
    expect((await book(unit[2]!, 33, 34)).status).toBe(409);
    expect((await book(unit[2]!, 36, 37)).status).toBe(201);
  });

  it('makes owner, maintenance and hold blocks conflict with confirmed stays', async () => {
    const stay = await book(unit[3]!, 40, 44);
    for (const t of ['owner', 'maintenance', 'hold']) {
      const r = await block(unit[3]!, 42, 45, t);
      expect(r.status).toBe(409);
      expect(r.body.error.message).toContain(stay.body.reference);
    }
    const owners = await block(unit[3]!, 44, 47, 'owner');
    expect(owners.status).toBe(201);
    const clash = await book(unit[3]!, 45, 46);
    expect(clash.status).toBe(409);
    expect(clash.body.error.message).toContain('owner block');

    // A pending booking may sit on blocked nights, but cannot be confirmed there.
    const pending = await book(unit[3]!, 45, 46, { status: 'pending' });
    expect(pending.status).toBe(201);
    expect(
      (await owner.post(`/api/v1/bookings/${pending.body.id}/status`, { status: 'confirmed' }))
        .status,
    ).toBe(409);

    // Moving a block onto a stay is refused; cancelling it releases the nights.
    expect(
      (await owner.patch(`/api/v1/blocks/${owners.body.id}`, { startDate: day(43) })).status,
    ).toBe(409);
    const moved = await owner.patch(`/api/v1/blocks/${owners.body.id}`, {
      endDate: day(48),
      reason: 'Longer visit',
    });
    expect(moved.body).toMatchObject({ endDate: day(48), nights: 4, reason: 'Longer visit' });
    expect((await owner.post(`/api/v1/blocks/${owners.body.id}/cancel`)).body.status).toBe(
      'cancelled',
    );
    expect(
      (await owner.post(`/api/v1/bookings/${pending.body.id}/status`, { status: 'confirmed' }))
        .status,
    ).toBe(200);

    const audit = await h.owner.db.execute<{ action: string }>(
      sql`select action from audit_logs where entity_id = ${owners.body.id} order by created_at, id`,
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'block.created',
      'block.updated',
      'block.cancelled',
    ]);
  });

  it('validates blocks', async () => {
    expect((await block(unit[4]!, 50, 50)).status).toBe(400);
    expect((await block(unit[4]!, 50, 51, 'external')).status).toBe(400); // only imports create these
    expect(
      (
        await owner.post('/api/v1/blocks', {
          unitId: unit[4],
          blockType: 'owner',
          startDate: day(1),
          endDate: day(400),
        })
      ).status,
    ).toBe(400);
  });

  it('answers availability night by night, from the server only', async () => {
    const u = unit[4]!;
    const stay = await book(u, 60, 62);
    await block(u, 63, 64, 'maintenance');
    await book(u, 64, 65, { status: 'inquiry' });
    await h.owner.db.execute(
      sql`insert into daily_availability (tenant_id, unit_id, date, is_open) values (${tenantId}, ${u}, ${day(65)}, false)`,
    );
    const r = await owner.get(`/api/v1/availability?unitId=${u}&from=${day(60)}&to=${day(67)}`);
    expect(r.status).toBe(200);
    expect(r.body.available).toBe(false);
    expect(r.body.dates.map((d: { state: string }) => d.state)).toEqual([
      'booked',
      'booked',
      'available', // day 62 = check-out day of the stay
      'blocked',
      'available', // an inquiry holds nothing...
      'closed',
      'available',
    ]);
    expect(r.body.dates[0]).toMatchObject({ reference: stay.body.reference });
    expect(r.body.dates[3]).toMatchObject({ blockType: 'maintenance' });
    expect(r.body.dates[4].tentative).toHaveLength(1); // ...but is listed
    const free = await owner.get(`/api/v1/availability?unitId=${u}&from=${day(62)}&to=${day(63)}`);
    expect(free.body).toMatchObject({ available: true, nights: 1 });

    // Closed nights refuse confirmed bookings too.
    const closed = await book(u, 65, 66);
    expect(closed.status).toBe(409);
    expect(closed.body.error.message).toContain('closed');

    expect(
      (await owner.get(`/api/v1/availability?unitId=${u}&from=${day(5)}&to=${day(5)}`)).status,
    ).toBe(400);
  });

  it('returns the calendar with bookings, blocks, conflicts and sync freshness', async () => {
    const u = unit[5]!;
    const confirmed = await book(u, 70, 73, {
      channelKey: 'airbnb',
      externalBookingId: 'HM-CAL-1',
    });
    const pending = await book(u, 72, 74, { status: 'pending' });
    await block(u, 75, 76, 'owner');
    // An iCal-imported block (Prompt 8 will create these) overlapping the confirmed stay.
    const feed = await h.owner.db.execute<{ id: string }>(
      sql`insert into calendar_feeds (tenant_id, unit_id, direction, label, url)
          values (${tenantId}, ${u}, 'import', 'Booking.com', 'https://example.test/ical.ics') returning id`,
    );
    await h.owner.db.execute(
      sql`insert into inventory_blocks (tenant_id, unit_id, block_type, start_date, end_date, calendar_feed_id, external_uid, external_summary)
          values (${tenantId}, ${u}, 'external', ${day(71)}, ${day(72)}, ${feed.rows[0]!.id}, 'uid-1', 'CLOSED - Not available')`,
    );

    const r = await owner.get(`/api/v1/calendar?from=${day(68)}&to=${day(80)}&unitId=${u}`);
    expect(r.status).toBe(200);
    expect(r.body.units).toHaveLength(1);
    expect(r.body.bookings.map((b: { reference: string }) => b.reference).sort()).toEqual(
      [confirmed.body.reference, pending.body.reference].sort(),
    );
    expect(r.body.bookings.find((b: { id: string }) => b.id === confirmed.body.id)).toMatchObject({
      guestName: 'Calendar Guest',
      channelName: 'Airbnb',
      checkIn: day(70),
      checkOut: day(73),
    });
    expect(r.body.blocks.map((b: { blockType: string }) => b.blockType).sort()).toEqual([
      'external',
      'owner',
    ]);
    const types = r.body.conflicts.map((c: { type: string }) => c.type).sort();
    expect(types).toEqual(['external_overlap', 'overlap']);
    expect(r.body.sync).toMatchObject({ stale: 1, failing: 0 });
    expect(r.body.sync.feeds[0]).toMatchObject({
      label: 'Booking.com',
      stale: true,
      lastSuccessAt: null,
    });
    expect(JSON.stringify(r.body)).not.toContain('example.test/ical'); // feed URLs are secrets

    // Filters: status and source apply to bookings; blocks still show.
    const onlyPending = await owner.get(
      `/api/v1/calendar?from=${day(68)}&to=${day(80)}&unitId=${u}&status=pending`,
    );
    expect(onlyPending.body.bookings).toHaveLength(1);
    expect(onlyPending.body.conflicts).toHaveLength(2); // conflicts ignore filters
    const airbnb = await owner.get(
      `/api/v1/calendar?from=${day(68)}&to=${day(80)}&propertyId=${propertyId}&channel=airbnb`,
    );
    expect(airbnb.body.units).toHaveLength(6);
    expect(airbnb.body.bookings).toHaveLength(1);

    // External blocks cannot be edited by hand.
    const ext = r.body.blocks.find((b: { blockType: string }) => b.blockType === 'external');
    expect((await owner.post(`/api/v1/blocks/${ext.id}/cancel`)).status).toBe(409);

    expect((await owner.get(`/api/v1/calendar?from=${day(0)}&to=${day(90)}`)).status).toBe(400);
  });

  it('refuses bookings on nights another site sold (iCal) unless the user confirms (pilot D-02)', async () => {
    const u = unit[4]!;
    const feed = await h.owner.db.execute<{ id: string }>(
      sql`insert into calendar_feeds (tenant_id, unit_id, direction, label, url, source_key)
          values (${tenantId}, ${u}, 'import', 'Airbnb listing', 'https://example.test/a.ics', 'airbnb') returning id`,
    );
    await h.owner.db.execute(
      sql`insert into inventory_blocks (tenant_id, unit_id, block_type, start_date, end_date, calendar_feed_id, external_uid, external_summary)
          values (${tenantId}, ${u}, 'external', ${day(130)}, ${day(133)}, ${feed.rows[0]!.id}, 'uid-d02', 'Reserved')`,
    );

    // New booking over the imported block: refused, naming the dates and the feed.
    const refused = await book(u, 131, 132);
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toMatchObject({
      reason: 'external_block',
      blocks: [{ startDate: day(130), endDate: day(133), feedLabel: 'Airbnb listing' }],
    });
    expect(refused.body.error.message).toMatch(/Airbnb listing/);
    // Adjacent nights are fine (the block's end date is not a night).
    expect((await book(u, 133, 135)).status).toBe(201);
    // Pending and inquiry hold no nights, so they are not checked…
    const pending = await book(u, 130, 131, { status: 'pending' });
    expect(pending.status).toBe(201);
    // …but confirming one is, and can be accepted after checking the other site.
    const confirm = await owner.post(`/api/v1/bookings/${pending.body.id}/status`, {
      status: 'confirmed',
    });
    expect(confirm.status).toBe(409);
    expect(confirm.body.error.details.reason).toBe('external_block');
    expect(
      (
        await owner.post(`/api/v1/bookings/${pending.body.id}/status`, {
          status: 'confirmed',
          acceptExternalOverlap: true,
        })
      ).status,
    ).toBe(200);

    // Accepted on create: saved, flagged on the calendar, and recorded in the audit log.
    const accepted = await book(u, 131, 132, { acceptExternalOverlap: true });
    expect(accepted.status).toBe(201);
    const audit = await h.owner.db.execute<{ metadata: Record<string, unknown> }>(
      sql`select after as metadata from audit_logs where tenant_id = ${tenantId} and entity_id = ${accepted.body.id} and action = 'booking.created'`,
    );
    expect(audit.rows[0]!.metadata).toMatchObject({ externalOverlapAccepted: 1 });
    const cal = await owner.get(`/api/v1/calendar?from=${day(128)}&to=${day(136)}&unitId=${u}`);
    expect(cal.body.conflicts.map((c: { type: string }) => c.type)).toContain('external_overlap');

    // Moving another stay onto the block: refused the same way unless accepted.
    const other = await book(u, 136, 137);
    const move = { checkIn: day(132), checkOut: day(133) };
    const moved = await owner.patch(`/api/v1/bookings/${other.body.id}`, move);
    expect(moved.status).toBe(409);
    expect(moved.body.error.details.reason).toBe('external_block');
    expect(
      (
        await owner.patch(`/api/v1/bookings/${other.body.id}`, {
          ...move,
          acceptExternalOverlap: true,
        })
      ).status,
    ).toBe(200);
    // A cancelled (removed) import no longer blocks anything.
    await h.owner.db.execute(
      sql`update inventory_blocks set status = 'cancelled' where external_uid = 'uid-d02'`,
    );
    const after = await owner.post(`/api/v1/bookings/${accepted.body.id}/cancel`, {
      reason: 'Test cleanup',
    });
    expect(after.status).toBe(200);
    expect((await book(u, 131, 132)).status).toBe(201);
  });

  it('enforces roles and tenant isolation', async () => {
    const reader = await memberWithRole(h, owner, 'read_only');
    reader.tenantHeader = tenantId;
    expect((await reader.get(`/api/v1/calendar?from=${day(0)}&to=${day(7)}`)).status).toBe(200);
    expect(
      (
        await reader.post('/api/v1/blocks', {
          unitId: unit[4],
          blockType: 'owner',
          startDate: day(90),
          endDate: day(91),
        })
      ).status,
    ).toBe(403);
    const ops = await memberWithRole(h, owner, 'operations');
    ops.tenantHeader = tenantId;
    const made = await ops.post('/api/v1/blocks', {
      unitId: unit[4],
      blockType: 'maintenance',
      startDate: day(90),
      endDate: day(91),
    });
    expect(made.status).toBe(201);

    const stranger = await new Client(h).signUp();
    await stranger.createWorkspace('Elsewhere');
    expect((await stranger.get(`/api/v1/blocks/${made.body.id}`)).status).toBe(404);
    expect((await stranger.post(`/api/v1/blocks/${made.body.id}/cancel`)).status).toBe(404);
    expect(
      (await stranger.get(`/api/v1/availability?unitId=${unit[4]}&from=${day(0)}&to=${day(7)}`))
        .status,
    ).toBe(404);
    expect((await stranger.get(`/api/v1/calendar?from=${day(0)}&to=${day(7)}`)).body.units).toEqual(
      [],
    );
  });
});
