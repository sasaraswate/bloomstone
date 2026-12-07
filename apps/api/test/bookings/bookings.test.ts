import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BookingsService } from '../../src/bookings/bookings.service.js';
import { todayIn } from '../../src/bookings/dates.js';
import { DEMO_BOOKING_SEED } from '../../src/db/seed-data.js';
import { seedPlatform } from '../../src/db/seed.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';

/**
 * Prompt 6 acceptance: reservations through the real API (guards, RLS, triggers): manual
 * bookings, lifecycle, double-booking prevention, money, payments, history and audit.
 */
const B = '/api/v1/bookings';

const today = todayIn('Asia/Kolkata');
const day = (offset: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!authConfigured)('bookings', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;
  let unitA: string; // sleeps 3, base 3500
  let unitB: string; // sleeps 5, base 6000
  let propertyId: string;

  beforeAll(async () => {
    h = await createHarness();
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Booking Stays');
    const res = await owner.post('/api/v1/properties', {
      name: 'Konkan Cottages',
      city: 'Dapoli',
      units: [
        {
          code: 'A',
          name: 'Cottage A',
          unitType: '1bhk',
          bedrooms: 1,
          bathrooms: 1,
          maxGuests: 3,
          baseRate: '3500',
          minRate: '2500',
          maxRate: '7000',
        },
        {
          code: 'B',
          name: 'Cottage B',
          unitType: '2bhk',
          bedrooms: 2,
          bathrooms: 2,
          maxGuests: 5,
          baseRate: '6000',
          minRate: '4000',
          maxRate: '12000',
        },
      ],
    });
    expect(res.status).toBe(201);
    propertyId = res.body.id;
    unitA = res.body.units[0].id;
    unitB = res.body.units[1].id;
  });
  afterAll(async () => h?.close());

  const booking = (over: Record<string, unknown> = {}) => ({
    unitId: unitA,
    checkIn: day(30),
    checkOut: day(33),
    adults: 2,
    guest: { fullName: 'Asha Verma', email: 'Asha@Example.com', phone: '+91 98000 11111' },
    ...over,
  });

  const audits = async (entityId: string) =>
    (
      await h.owner.db.execute<{ action: string; after: unknown; before: unknown }>(
        sql`select action, after, before from audit_logs where tenant_id = ${tenantId} and entity_id = ${entityId} order by created_at, id`,
      )
    ).rows;

  it('creates a manual booking, pricing room revenue from the unit base rate', async () => {
    const res = await owner.post(
      B,
      booking({
        financials: { cleaningFee: '500', taxLines: [{ name: 'GST', ratePercent: '5' }] },
      }),
    );
    expect(res.status).toBe(201);
    const b = res.body;
    expect(b.reference).toMatch(/^BK-[A-HJ-NP-Z2-9]{6}$/);
    expect(b).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'unpaid',
      nights: 3,
      currency: 'INR',
      channelKey: 'manual',
      guest: { fullName: 'Asha Verma', email: 'asha@example.com', phone: '+919800011111' },
      property: { id: propertyId, name: 'Konkan Cottages' },
      unit: { id: unitA, code: 'A' },
      allowedTransitions: ['checked_in', 'no_show', 'cancelled'],
      stayEditable: true,
    });
    expect(b.confirmedAt).not.toBeNull();
    expect(b.financials).toMatchObject({
      roomRevenue: '10500.00',
      cleaningFee: '500.00',
      taxAmount: '550.00',
      grossAmount: '11550.00',
      netAmount: '11550.00',
      taxLines: [{ name: 'GST', rate: '0.0500', ratePercent: '5', amount: '550.00' }],
    });
    // gross = 10500 + 500 + 550
    expect(b.balance.due).toBe('11550.00');
    expect(b.events.map((e: { eventType: string }) => e.eventType)).toEqual(['created']);

    // The confirmed stay holds the unit's nights (trigger-maintained claim).
    const claims = await h.owner.db.execute(
      sql`select 1 from inventory_claims where booking_id = ${b.id}`,
    );
    expect(claims.rows).toHaveLength(1);

    // Audit: ids, dates and amounts only; no guest personal data.
    const a = await audits(b.id);
    expect(a.map((r) => r.action)).toEqual(['booking.created']);
    expect(JSON.stringify(a)).not.toMatch(/Asha|example\.com|98000/i);
  });

  it('validates dates, capacity, sources and amounts', async () => {
    const bad = await owner.post(B, booking({ checkIn: day(40), checkOut: day(40) }));
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toContain('Check-out must be after check-in');

    expect(
      (await owner.post(B, booking({ checkIn: '2026-02-30', checkOut: '2026-03-02' }))).status,
    ).toBe(400);
    expect((await owner.post(B, booking({ checkIn: day(1), checkOut: day(400) }))).status).toBe(
      400,
    );

    const crowd = await owner.post(
      B,
      booking({ checkIn: day(50), checkOut: day(52), adults: 3, children: 1 }),
    );
    expect(crowd.status).toBe(400);
    expect(crowd.body.error.message).toContain('at most 3 guests');
    // infants do not count
    expect(
      (
        await owner.post(
          B,
          booking({
            checkIn: day(50),
            checkOut: day(52),
            adults: 3,
            infants: 1,
            status: 'inquiry',
          }),
        )
      ).status,
    ).toBe(201);

    const ical = await owner.post(
      B,
      booking({ checkIn: day(60), checkOut: day(61), channelKey: 'ical' }),
    );
    expect(ical.status).toBe(400);
    expect(ical.body.error.message).toContain('calendar-only');
    expect((await owner.post(B, booking({ channelKey: 'nope' }))).status).toBe(400);

    const disc = await owner.post(
      B,
      booking({
        checkIn: day(60),
        checkOut: day(61),
        financials: { roomRevenue: '1000', discountAmount: '1500' },
      }),
    );
    expect(disc.status).toBe(400);
    expect(disc.body.error.details[0].path).toBe('financials.discountAmount');

    const pii = await owner.post(
      B,
      booking({ guest: { fullName: 'X Y', passportNumber: 'Z123' } }),
    );
    expect(pii.status).toBe(400); // unknown guest fields are refused, not stored
  });

  it('prevents double booking, allows back-to-back stays and surfaces pending overlaps', async () => {
    const first = await owner.post(
      B,
      booking({ unitId: unitB, checkIn: day(70), checkOut: day(73) }),
    );
    expect(first.status).toBe(201);

    const clash = await owner.post(
      B,
      booking({ unitId: unitB, checkIn: day(72), checkOut: day(75) }),
    );
    expect(clash.status).toBe(409);
    expect(clash.body.error.message).toContain(first.body.reference);

    const backToBack = await owner.post(
      B,
      booking({ unitId: unitB, checkIn: day(73), checkOut: day(75) }),
    );
    expect(backToBack.status).toBe(201);

    // A pending booking on the same nights is allowed (it holds nothing) and shows the clash.
    const pending = await owner.post(
      B,
      booking({ unitId: unitB, checkIn: day(71), checkOut: day(72), status: 'pending' }),
    );
    expect(pending.status).toBe(201);
    expect(pending.body.conflicts.map((c: { reference: string }) => c.reference)).toContain(
      first.body.reference,
    );
    const confirm = await owner.post(`${B}/${pending.body.id}/status`, { status: 'confirmed' });
    expect(confirm.status).toBe(409);

    // Moving a booking onto taken nights is refused too.
    const move = await owner.patch(`${B}/${backToBack.body.id}`, { checkIn: day(72) });
    expect(move.status).toBe(409);

    // Cancelling releases the nights.
    expect(
      (await owner.post(`${B}/${first.body.id}/cancel`, { reason: 'Guest asked to cancel' }))
        .status,
    ).toBe(200);
    expect(
      (await owner.post(`${B}/${pending.body.id}/status`, { status: 'confirmed' })).status,
    ).toBe(200);
  });

  it('refuses a duplicate external booking reference for the same source', async () => {
    const one = await owner.post(
      B,
      booking({
        unitId: unitB,
        checkIn: day(90),
        checkOut: day(91),
        channelKey: 'airbnb',
        externalBookingId: 'HMABC123',
      }),
    );
    expect(one.status).toBe(201);
    expect(one.body.externalBookingId).toBe('HMABC123');
    const dup = await owner.post(
      B,
      booking({
        unitId: unitB,
        checkIn: day(95),
        checkOut: day(96),
        channelKey: 'airbnb',
        externalBookingId: 'HMABC123',
      }),
    );
    expect(dup.status).toBe(409);
    expect(dup.body.error.details).toMatchObject({
      reason: 'duplicate_external',
      reference: one.body.reference,
    });
    // Same id from another source is a different booking.
    expect(
      (
        await owner.post(
          B,
          booking({
            unitId: unitB,
            checkIn: day(95),
            checkOut: day(96),
            channelKey: 'booking_com',
            externalBookingId: 'HMABC123',
          }),
        )
      ).status,
    ).toBe(201);
  });

  it('imports external bookings idempotently by provider, account and external id', async () => {
    const svc = h.app.get(BookingsService);
    const [acct] = (
      await h.owner.db.execute<{ id: string }>(
        sql`insert into channel_accounts (tenant_id, channel_key, display_name) values (${tenantId}, 'booking_com', 'Test account') returning id`,
      )
    ).rows;
    const actor = { tenantId, actorUserId: owner.id, role: 'owner' as const, requestId: null };
    const input = {
      ...booking({ unitId: unitA, checkIn: day(100), checkOut: day(102) }),
      adults: 2,
      children: 0,
      infants: 0,
      guest: { fullName: 'Imported Guest' },
      channelKey: 'booking_com',
      externalBookingId: '555000111',
      channelAccountId: acct!.id,
      status: 'confirmed' as const,
      financials: { roomRevenue: '7000.00', otaCommission: '1050.00' },
    };
    const first = await svc.importExternal(actor, input);
    const again = await svc.importExternal(actor, { ...input, guest: { fullName: 'Changed' } });
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.booking.id).toBe(first.booking.id);
    expect(first.booking.financials).toMatchObject({
      grossAmount: '7000.00',
      netAmount: '5950.00',
    });
    expect(first.booking.events[0]!.eventType).toBe('imported');
    const n = await h.owner.db.execute(
      sql`select count(*)::int as n from booking_channel_refs where tenant_id = ${tenantId} and external_booking_id = '555000111'`,
    );
    expect(n.rows[0]).toEqual({ n: 1 });
  });

  it('edits a booking: re-prices a changed stay, records history without personal data', async () => {
    const res = await owner.post(
      B,
      booking({
        unitId: unitA,
        checkIn: day(120),
        checkOut: day(123),
        financials: { roomRevenue: '9000', taxLines: [{ name: 'GST', ratePercent: '12' }] },
      }),
    );
    const id = res.body.id;
    expect(res.body.financials).toMatchObject({ grossAmount: '10080.00' });

    const upd = await owner.patch(`${B}/${id}`, {
      checkOut: day(124),
      guest: { email: 'new@example.com' },
      internalNotes: 'Early arrival',
    });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({
      nights: 4,
      checkOut: day(124),
      internalNotes: 'Early arrival',
    });
    // room revenue re-priced per night (3000 × 4), tax line kept and recomputed
    expect(upd.body.financials).toMatchObject({
      roomRevenue: '12000.00',
      taxAmount: '1440.00',
      grossAmount: '13440.00',
    });
    const ev = upd.body.events.map((e: { eventType: string }) => e.eventType);
    expect(ev).toEqual(expect.arrayContaining(['financials_updated', 'updated', 'created']));
    const updated = upd.body.events.find((e: { eventType: string }) => e.eventType === 'updated');
    expect(updated.payload).toMatchObject({
      changes: { checkOut: { from: day(123), to: day(124) } },
      guestFieldsChanged: ['email'],
      notesChanged: true,
    });
    expect(JSON.stringify(upd.body.events)).not.toContain('new@example.com');

    // An explicit amount wins; switching to a typed tax amount drops the lines.
    const money = await owner.patch(`${B}/${id}`, {
      financials: { roomRevenue: '11000', taxAmount: '0', otaCommission: '500' },
    });
    expect(money.body.financials).toMatchObject({
      grossAmount: '11000.00',
      netAmount: '10500.00',
      taxLines: [],
    });
    expect((await audits(id)).map((a) => a.action)).toEqual([
      'booking.created',
      'booking.updated',
      'booking.updated',
    ]);

    // Re-sending unchanged values (as the edit form does) records nothing.
    const same = await owner.patch(`${B}/${id}`, {
      externalBookingId: '',
      channelKey: 'manual',
      internalNotes: 'Early arrival',
    });
    expect(same.status).toBe(200);
    expect(
      same.body.events.filter((e: { eventType: string }) => e.eventType === 'updated'),
    ).toHaveLength(1);
    expect(await audits(id)).toHaveLength(3);

    expect((await owner.patch(`${B}/${id}`, {})).status).toBe(400);
    expect((await owner.patch(`${B}/${id}`, { checkIn: day(130) })).status).toBe(400); // after check-out
  });

  it('runs the lifecycle: check-in, check-out, no-show, invalid transitions', async () => {
    const now = await owner.post(B, booking({ unitId: unitB, checkIn: day(0), checkOut: day(2) }));
    const id = now.body.id;
    expect((await owner.post(`${B}/${id}/status`, { status: 'checked_out' })).status).toBe(409);
    const inn = await owner.post(`${B}/${id}/status`, { status: 'checked_in' });
    expect(inn.status).toBe(200);
    expect(inn.body.allowedTransitions).toEqual(['checked_out']);
    // Checked in: the unit and arrival date are fixed, the departure can move.
    expect((await owner.patch(`${B}/${id}`, { unitId: unitA })).status).toBe(409);
    expect((await owner.patch(`${B}/${id}`, { checkOut: day(3) })).status).toBe(200);
    expect((await owner.post(`${B}/${id}/cancel`, { reason: 'too late' })).status).toBe(409);
    const out = await owner.post(`${B}/${id}/status`, { status: 'checked_out' });
    expect(out.body).toMatchObject({
      status: 'checked_out',
      stayEditable: false,
      allowedTransitions: [],
    });
    // Closed: stay locked, notes still editable.
    expect((await owner.patch(`${B}/${id}`, { checkOut: day(4) })).status).toBe(409);
    expect((await owner.patch(`${B}/${id}`, { internalNotes: 'Left a review' })).status).toBe(200);

    const future = await owner.post(
      B,
      booking({ unitId: unitA, checkIn: day(140), checkOut: day(141) }),
    );
    const early = await owner.post(`${B}/${future.body.id}/status`, { status: 'checked_in' });
    expect(early.status).toBe(409);
    expect((await owner.post(`${B}/${future.body.id}/status`, { status: 'no_show' })).status).toBe(
      409,
    );
    expect((await owner.post(`${B}/${future.body.id}/cancel`, {})).status).toBe(400); // reason required

    const past = await owner.post(
      B,
      booking({ unitId: unitA, checkIn: day(-3), checkOut: day(-1) }),
    );
    const ns = await owner.post(`${B}/${past.body.id}/status`, { status: 'no_show' });
    expect(ns.status).toBe(200);
    const claims = await h.owner.db.execute(
      sql`select 1 from inventory_claims where booking_id = ${past.body.id}`,
    );
    expect(claims.rows).toHaveLength(0); // no-show releases the nights

    const inquiry = await owner.post(
      B,
      booking({ unitId: unitA, checkIn: day(150), checkOut: day(151), status: 'inquiry' }),
    );
    expect(inquiry.body.confirmedAt).toBeNull();
    const c = await owner.post(`${B}/${inquiry.body.id}/cancel`, { reason: 'No reply from guest' });
    expect(c.body).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'No reply from guest',
    });
    expect(c.body.cancelledAt).not.toBeNull();
    expect(c.body.events[0]).toMatchObject({
      eventType: 'cancelled',
      fromStatus: 'inquiry',
      toStatus: 'cancelled',
    });
  });

  it('records payments and refunds and keeps the payment status in step', async () => {
    const res = await owner.post(
      B,
      booking({
        unitId: unitA,
        checkIn: day(160),
        checkOut: day(162),
        financials: { roomRevenue: '7000' },
      }),
    );
    const id = res.body.id;
    const p1 = await owner.post(`${B}/${id}/payments`, {
      method: 'upi',
      amount: '2000',
      reference: 'UPI-1',
    });
    expect(p1.status).toBe(201);
    expect(p1.body).toMatchObject({
      paymentStatus: 'partially_paid',
      balance: { paid: '2000.00', due: '5000.00' },
    });
    const p2 = await owner.post(`${B}/${id}/payments`, {
      method: 'cash',
      amount: '5000',
      paidAt: day(0),
    });
    expect(p2.body).toMatchObject({ paymentStatus: 'paid', balance: { due: '0.00' } });

    const tooMuch = await owner.post(`${B}/${id}/payments`, {
      kind: 'refund',
      method: 'upi',
      amount: '7000.01',
    });
    expect(tooMuch.status).toBe(400);
    const refund = await owner.post(`${B}/${id}/payments`, {
      kind: 'refund',
      method: 'upi',
      amount: '1000',
    });
    expect(refund.body).toMatchObject({
      paymentStatus: 'partially_refunded',
      balance: { paid: '6000.00', due: '1000.00' },
    });
    expect((await owner.post(`${B}/${id}/payments`, { method: 'upi', amount: '0' })).status).toBe(
      400,
    );
    expect(
      (
        await owner.post(`${B}/${id}/payments`, {
          method: 'card',
          amount: '10',
          cardNumber: '4111',
        })
      ).status,
    ).toBe(400);

    // Raising the price re-derives the status.
    const pricier = await owner.patch(`${B}/${id}`, { financials: { roomRevenue: '9000' } });
    expect(pricier.body.paymentStatus).toBe('partially_refunded');
    expect(pricier.body.balance.due).toBe('3000.00');

    const manager = await memberWithRole(h, owner, 'manager');
    manager.tenantHeader = tenantId;
    const refundId = refund.body.payments.find((p: { kind: string }) => p.kind === 'refund').id;
    const del = await manager.delete(`${B}/${id}/payments/${refundId}`);
    expect(del.status).toBe(403); // finance.write: owners and admins only
    const ok = await owner.delete(`${B}/${id}/payments/${refundId}`);
    expect(ok.status).toBe(200);
    expect(ok.body.paymentStatus).toBe('partially_paid');
    const kinds = ok.body.events.map((e: { eventType: string }) => e.eventType);
    expect(kinds).toEqual(
      expect.arrayContaining(['payment_recorded', 'refund_recorded', 'payment_removed']),
    );
  });

  it('searches and filters', async () => {
    const tagged = await owner.post(
      B,
      booking({
        unitId: unitB,
        checkIn: day(200),
        checkOut: day(203),
        channelKey: 'agoda',
        externalBookingId: 'AGODA-777',
        guest: { fullName: 'Zubin Kapoor', phone: '+919811112222' },
      }),
    );
    const ref = tagged.body.reference;
    const ids = async (q: string) =>
      (await owner.get(`${B}?${q}`)).body.items.map((i: { reference: string }) => i.reference);
    expect(await ids('q=zubin')).toEqual([ref]);
    expect(await ids(`q=${ref.toLowerCase()}`)).toEqual([ref]);
    expect(await ids('q=AGODA-7')).toEqual([ref]);
    expect(await ids('q=9811112222')).toEqual([ref]);
    expect(await ids('channel=agoda')).toEqual([ref]);
    expect(await ids(`from=${day(201)}&to=${day(202)}&unitId=${unitB}`)).toEqual([ref]);
    expect(await ids(`from=${day(203)}&to=${day(210)}&unitId=${unitB}`)).toEqual([]); // check-out day is free
    expect(await ids('status=no_show')).toHaveLength(1);
    const all = await owner.get(
      `${B}?propertyId=${propertyId}&status=confirmed,checked_in&pageSize=2&sort=-check_in`,
    );
    expect(all.body.items).toHaveLength(2);
    expect(all.body.total).toBeGreaterThan(2);
    expect(all.body.items[0]).toMatchObject({
      reference: ref,
      guestName: 'Zubin Kapoor',
      propertyName: 'Konkan Cottages',
      unitCode: 'B',
      channelName: 'Agoda',
      grossAmount: '18000.00',
      nights: 3,
    });
    expect((await owner.get(`${B}?status=bogus`)).status).toBe(400);
    expect((await owner.get(`${B}?from=${day(5)}&to=${day(1)}`)).status).toBe(400);
  });

  it('enforces roles and tenant isolation', async () => {
    const reader = await memberWithRole(h, owner, 'read_only');
    reader.tenantHeader = tenantId;
    const ops = await memberWithRole(h, owner, 'operations');
    ops.tenantHeader = tenantId;
    const list = await reader.get(B);
    expect(list.status).toBe(200);
    expect((await reader.post(B, booking({ checkIn: day(300), checkOut: day(301) }))).status).toBe(
      403,
    );
    const made = await ops.post(B, booking({ checkIn: day(300), checkOut: day(301) }));
    expect(made.status).toBe(201);

    const stranger = await new Client(h).signUp();
    await stranger.createWorkspace('Other Stays');
    expect((await stranger.get(`${B}/${made.body.id}`)).status).toBe(404);
    expect((await stranger.patch(`${B}/${made.body.id}`, { internalNotes: 'x' })).status).toBe(404);
    expect(
      (await stranger.post(B, booking({ checkIn: day(300), checkOut: day(301) }))).status,
    ).toBe(400); // unit not found
    expect((await stranger.get(B)).body.total).toBe(0);
  });

  it('loads demo reservations on the sample units, once', async () => {
    const demo = await new Client(h).signUp();
    await demo.createWorkspace('Demo Stays');
    const none = await demo.post(`${B}/sample`);
    expect(none.body.created).toEqual([]); // no sample units yet
    expect((await demo.post('/api/v1/properties/sample')).status).toBe(201);
    const first = await demo.post(`${B}/sample`);
    expect(first.status).toBe(201);
    expect(first.body.created).toHaveLength(DEMO_BOOKING_SEED.length);
    const again = await demo.post(`${B}/sample`);
    expect(again.body).toMatchObject({ created: [], skipped: expect.any(Array) });

    const list = await demo.get(`${B}?pageSize=100`);
    const statuses = new Set(list.body.items.map((i: { status: string }) => i.status));
    expect([...statuses].sort()).toEqual([
      'cancelled',
      'checked_in',
      'checked_out',
      'confirmed',
      'inquiry',
      'no_show',
      'pending',
    ]);
    const paid = list.body.items.find((i: { reference: string }) => i.reference === 'DEMO-1001');
    expect(paid).toMatchObject({ channelKey: 'airbnb', paymentStatus: 'paid' });

    const s = await demo.get(`${B}/summary`);
    expect(s.body).toMatchObject({ today, arrivals: 1, departures: 1, inHouse: 2 });
    expect(s.body.awaitingConfirmation).toBe(2);
  });
});
