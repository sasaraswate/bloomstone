import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../../src/bookings/dates.js';
import { seedPlatform } from '../../src/db/seed.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';
import { authConfigured } from '../db/env.js';

/**
 * Prompt 12 acceptance (API): expenses, reports that reconcile to the bookings they come from,
 * occupancy with owner blocks and unavailable nights, and housekeeping tasks that follow
 * confirmed reservations without duplicates.
 */
const today = todayIn('Asia/Kolkata');
const day = (n: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!authConfigured)('finance, reports and housekeeping', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;
  let propertyId: string;
  let otherPropertyId: string;
  const unit: Record<string, string> = {};
  const booking: Record<string, string> = {};

  const raw = <T>(q: ReturnType<typeof sql>) => h.owner.db.execute(q).then((r) => r.rows as T[]);
  const units = (codes: string[]) =>
    codes.map((code) => ({
      code,
      name: `Room ${code}`,
      unitType: '1bhk',
      bedrooms: 1,
      bathrooms: 1,
      maxGuests: 4,
      baseRate: '4000',
      minRate: '1000',
      maxRate: '20000',
    }));
  const book = async (
    key: string,
    body: Record<string, unknown>,
    financials: Record<string, unknown>,
  ) => {
    const res = await owner.post('/api/v1/bookings', {
      adults: 2,
      guest: { fullName: `Guest ${key}` },
      ...body,
      financials,
    });
    expect(res.status, res.text).toBe(201);
    booking[key] = res.body.id;
    return res.body;
  };
  const tasksFor = (bookingId: string) =>
    raw<{ id: string; status: string; due_date: string; unit_id: string }>(
      sql`select id, status, due_date::text, unit_id from housekeeping_tasks
          where booking_id = ${bookingId} and task_type = 'checkout_clean'`,
    );

  beforeAll(async () => {
    h = await createHarness();
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Report Stays');
    const res = await owner.post('/api/v1/properties', {
      name: 'Report Villas',
      city: 'Alibag',
      units: units(['R1', 'R2', 'R3']),
    });
    expect(res.status).toBe(201);
    propertyId = res.body.id;
    for (const u of res.body.units) unit[u.code] = u.id;
    const other = await owner.post('/api/v1/properties', {
      name: 'Other Villa',
      city: 'Alibag',
      units: units(['O1']),
    });
    otherPropertyId = other.body.id;
    unit.O1 = other.body.units[0].id;

    // Period under test: day 40 to day 49 (10 nights × 3 units = 30 unit-nights).
    await book(
      'b1',
      { unitId: unit.R1, checkIn: day(38), checkOut: day(42), channelKey: 'airbnb' },
      {
        roomRevenue: '8000',
        cleaningFee: '1000',
        taxLines: [{ name: 'GST', ratePercent: '12' }],
        otaCommission: '1500',
      },
    );
    await book(
      'b2',
      { unitId: unit.R2, checkIn: day(40), checkOut: day(43), channelKey: 'direct' },
      { roomRevenue: '10000', cleaningFee: '600', discountAmount: '400', paymentFees: '100' },
    );
    await book(
      'b3',
      { unitId: unit.R1, checkIn: day(45), checkOut: day(47) },
      { roomRevenue: '5000' },
    );
    // Discount larger than room revenue: the rest comes off the cleaning fee.
    await book(
      'b4',
      { unitId: unit.R3, checkIn: day(48), checkOut: day(52), channelKey: 'booking_com' },
      { roomRevenue: '7001', cleaningFee: '300', discountAmount: '7100' },
    );
    await book(
      'b5',
      { unitId: unit.R2, checkIn: day(46), checkOut: day(48), status: 'pending' },
      { roomRevenue: '3000' },
    );
    expect(
      (await owner.post(`/api/v1/bookings/${booking.b3}/cancel`, { reason: 'Guest cancelled' }))
        .status,
    ).toBe(200);

    const block = (unitId: string, from: number, to: number, blockType: string) =>
      owner.post('/api/v1/blocks', {
        unitId,
        blockType,
        startDate: day(from),
        endDate: day(to),
        reason: 'test',
      });
    expect((await block(unit.R2!, 44, 46, 'owner')).status).toBe(201);
    expect((await block(unit.R3!, 40, 42, 'maintenance')).status).toBe(201);
    await raw(sql`insert into daily_availability (tenant_id, unit_id, date, is_open)
                  values (${tenantId}, ${unit.R3}, ${day(43)}, false)`);

    expect(
      (
        await owner.post(`/api/v1/bookings/${booking.b2}/payments`, {
          method: 'upi',
          amount: '5000',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await owner.post(`/api/v1/bookings/${booking.b2}/payments`, {
          kind: 'refund',
          method: 'upi',
          amount: '1000',
        })
      ).status,
    ).toBe(201);
  });
  afterAll(async () => h?.close());

  // ------------------------------------------------------------------ expenses

  it('records expenses in the property currency, with unit, vendor, notes and receipt', async () => {
    const e1 = await owner.post('/api/v1/expenses', {
      propertyId,
      category: 'utilities',
      amount: '2500',
      expenseDate: day(41),
      vendor: 'MSEB',
      receiptRef: 'INV-77',
    });
    expect(e1.status, e1.text).toBe(201);
    expect(e1.body).toMatchObject({
      amount: '2500.00',
      currency: 'INR',
      category: 'utilities',
      vendor: 'MSEB',
      receiptRef: 'INV-77',
      propertyName: 'Report Villas',
      isDemo: false,
    });
    const e2 = await owner.post('/api/v1/expenses', {
      propertyId,
      unitId: unit.R1,
      category: 'cleaning',
      amount: '1000',
      expenseDate: day(45),
      notes: 'Deep clean after owner stay',
    });
    expect(e2.body).toMatchObject({ unitCode: 'R1' });
    await owner.post('/api/v1/expenses', {
      propertyId,
      category: 'rent',
      amount: '700',
      expenseDate: day(60),
    });

    const bad = await owner.post('/api/v1/expenses', {
      propertyId,
      unitId: unit.O1,
      category: 'other',
      amount: '10',
      expenseDate: day(1),
      currency: 'USD',
    });
    expect(bad.status).toBe(400);
    const wrongUnit = await owner.post('/api/v1/expenses', {
      propertyId,
      unitId: unit.O1,
      category: 'other',
      amount: '10',
      expenseDate: day(1),
    });
    expect(wrongUnit.status).toBe(400);
    expect(wrongUnit.body.error.details[0].path).toBe('unitId');
    expect(
      (
        await owner.post('/api/v1/expenses', {
          propertyId,
          category: 'other',
          amount: '0',
          expenseDate: day(1),
        })
      ).status,
    ).toBe(400);

    const list = await owner.get(`/api/v1/expenses?from=${day(40)}&to=${day(49)}`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(2);
    expect(list.body.totals).toEqual([
      {
        currency: 'INR',
        total: '3500.00',
        byCategory: [
          { category: 'cleaning', amount: '1000.00' },
          { category: 'utilities', amount: '2500.00' },
        ],
      },
    ]);

    const csv = await owner.get(`/api/v1/expenses?from=${day(40)}&to=${day(49)}&format=csv`);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Utilities,2500.00,INR,MSEB,INV-77');
  });

  it('edits and deletes expenses with an audit trail', async () => {
    const e = await owner.post('/api/v1/expenses', {
      propertyId,
      category: 'marketing',
      amount: '999',
      expenseDate: day(2),
    });
    const upd = await owner.patch(`/api/v1/expenses/${e.body.id}`, {
      amount: '1099.50',
      vendor: 'Print shop',
    });
    expect(upd.body).toMatchObject({ amount: '1099.50', vendor: 'Print shop' });
    // Moving it to another property drops the unit and keeps that property's currency.
    const moved = await owner.patch(`/api/v1/expenses/${e.body.id}`, {
      propertyId: otherPropertyId,
    });
    expect(moved.body).toMatchObject({ propertyName: 'Other Villa', unitId: null });
    expect((await owner.delete(`/api/v1/expenses/${e.body.id}`)).status).toBe(200);
    expect((await owner.get(`/api/v1/expenses/${e.body.id}`)).status).toBe(404);
    const audit = await raw<{ action: string; before: { amount: string } | null }>(
      sql`select action, before from audit_logs where entity_id = ${e.body.id} order by created_at, id`,
    );
    expect(audit.map((a) => a.action)).toEqual([
      'expense.created',
      'expense.updated',
      'expense.updated',
      'expense.deleted',
    ]);
    expect(audit[3]!.before!.amount).toBe('1099.50');
  });

  // ------------------------------------------------------------------ reports

  it('reports the period: revenue split by night, tax apart, occupancy with blocked nights', async () => {
    const r = await owner.get(
      `/api/v1/reports?from=${day(40)}&to=${day(49)}&propertyId=${propertyId}`,
    );
    expect(r.status, r.text).toBe(200);
    expect(r.body.currency).toBe('INR');
    expect(r.body.totals).toMatchObject({
      // b1: 2 of 4 nights (2000 + 250 cleaning a night), b2: 3 nights (10000 − 400 discount),
      // b4: 2 of 4 nights, room fully discounted, 201 cleaning left (50.25 a night).
      roomRevenue: '13600.00',
      cleaningFees: '1200.50',
      extraFees: '0.00',
      earnedRevenue: '14800.50',
      taxCollected: '540.00',
      otaCommission: '750.00',
      paymentFees: '100.00',
      netRevenue: '13950.50',
      expenses: '3500.00',
      operatingProfit: '10450.50',
      unitNights: 30,
      soldNights: 7,
      unavailable: { owner: 2, maintenance: 2, hold: 0, inactive: 0, closed: 1, external: 0 },
      unavailableNights: 5,
      availableNights: 25,
      occupancy: '28.0',
      adr: '1942.86',
      revpar: '544.00',
      staysStarted: 2,
      averageLengthOfStay: '3.5',
    });
    const mix = Object.fromEntries(
      r.body.channels.map(
        (c: { channelKey: string; soldNights: number; shareOfNights: string }) => [
          c.channelKey,
          [c.soldNights, c.shareOfNights],
        ],
      ),
    );
    expect(mix).toEqual({ direct: [3, '42.9'], airbnb: [2, '28.6'], booking_com: [2, '28.6'] });
    // The series adds up to the totals.
    const sumSeries = (k: 'soldNights' | 'availableNights') =>
      r.body.series.reduce((s: number, p: Record<string, number>) => s + (p[k] ?? 0), 0);
    expect(sumSeries('soldNights')).toBe(7);
    expect(sumSeries('availableNights')).toBe(25);
    const daily = await owner.get(
      `/api/v1/reports?from=${day(40)}&to=${day(49)}&propertyId=${propertyId}&groupBy=day`,
    );
    expect(daily.body.series).toHaveLength(10);
    expect(daily.body.series[0]).toMatchObject({
      period: day(40),
      soldNights: 2,
      availableNights: 2,
    });
  });

  it('separates booking value, cancellations and cash received by the day they happened', async () => {
    const r = await owner.get(`/api/v1/reports?from=${today}&to=${today}&propertyId=${propertyId}`);
    expect(r.body.totals).toMatchObject({
      bookingsMade: 5,
      cancelledBookings: 1,
      cancellationRate: '20.0',
      // Gross (incl. tax) of sold bookings made today: 10080 + 10200 + 201.
      bookingValue: '20481.00',
      cashReceived: '5000.00',
      cashRefunded: '1000.00',
      netCash: '4000.00',
      // Nothing was stayed today, so nothing was earned.
      earnedRevenue: '0.00',
    });
  });

  it('reconciles every sold stay to its booking financials over a period that covers it', async () => {
    const r = await owner.get(
      `/api/v1/reports?from=${day(30)}&to=${day(70)}&propertyId=${propertyId}`,
    );
    const [expected] = await raw<Record<string, string>>(sql`
      select sum(f.gross_amount)::text as gross, sum(f.tax_amount)::text as tax,
             sum(f.ota_commission)::text as commission, sum(f.payment_fees)::text as fees,
             sum(b.nights)::int as nights
        from bookings b join booking_financials f on f.booking_id = b.id
       where b.tenant_id = ${tenantId} and b.property_id = ${propertyId}
         and b.status in ('confirmed', 'checked_in', 'checked_out', 'no_show')`);
    const t = r.body.totals;
    const add = (...v: string[]) =>
      (v.reduce((s, x) => s + BigInt(x.replace('.', '')), 0n) / 1n).toString();
    expect(add(t.earnedRevenue, t.taxCollected)).toBe(add(expected!.gross!));
    expect(t.taxCollected).toBe(expected!.tax);
    expect(t.otaCommission).toBe(expected!.commission);
    expect(t.paymentFees).toBe(expected!.fees);
    expect(t.soldNights).toBe(expected!.nights);
  });

  it('reconciles the demo bookings to the reports', async () => {
    const demo = await new Client(h).signUp();
    const demoTenant = await demo.createWorkspace('Demo Reconcile');
    expect((await demo.post('/api/v1/properties/sample')).status).toBeLessThan(300);
    expect((await demo.post('/api/v1/bookings/sample')).status).toBeLessThan(300);
    expect((await demo.post('/api/v1/expenses/sample')).body).toMatchObject({ created: 12 });
    expect((await demo.post('/api/v1/expenses/sample')).body).toMatchObject({ skipped: true });
    const r = await demo.get(`/api/v1/reports?from=${day(-40)}&to=${day(40)}`);
    expect(r.status).toBe(200);
    const [x] = await h.owner.db
      .execute(
        sql`
        select sum(f.gross_amount)::text as gross, sum(f.ota_commission)::text as commission,
               sum(b.nights)::int as nights, count(*)::int as stays
          from bookings b join booking_financials f on f.booking_id = b.id
         where b.tenant_id = ${demoTenant}
           and b.status in ('confirmed', 'checked_in', 'checked_out', 'no_show')`,
      )
      .then((q) => q.rows as Record<string, string>[]);
    const t = r.body.totals;
    const P = (v: string) => BigInt(v.replace('.', ''));
    expect(P(t.earnedRevenue) + P(t.taxCollected)).toBe(P(x!.gross!));
    expect(t.otaCommission).toBe(x!.commission);
    expect(t.soldNights).toBe(Number(x!.nights));
    const [e] = await h.owner.db
      .execute(
        sql`select sum(amount)::text as total from expenses
                   where tenant_id = ${demoTenant} and expense_date between ${day(-40)} and ${day(40)}`,
      )
      .then((q) => q.rows as Record<string, string>[]);
    expect(t.expenses).toBe(e!.total);
    expect(P(t.operatingProfit)).toBe(P(t.netRevenue) - P(t.expenses));
    // Per-property figures add up to the totals.
    const sum = (k: string) =>
      r.body.properties.reduce((s: bigint, p: Record<string, string>) => s + P(p[k]!), 0n);
    expect(sum('netRevenue')).toBe(P(t.netRevenue));
    expect(sum('expenses')).toBe(P(t.expenses));
    // Booking CSV: one line per booking overlapping the period.
    const csv = await demo.get(
      `/api/v1/reports/export?report=bookings&from=${day(-40)}&to=${day(40)}`,
    );
    expect(csv.text.split('\r\n')[0]).toContain('reference,property,unit');
    expect(csv.text).toContain('DEMO-1001');
  });

  it('exports each report table as CSV', async () => {
    for (const report of ['series', 'properties', 'channels', 'occupancy', 'bookings']) {
      const res = await owner.get(
        `/api/v1/reports/export?report=${report}&from=${day(40)}&to=${day(49)}&propertyId=${propertyId}`,
      );
      expect(res.status, report).toBe(200);
      expect(res.headers['content-disposition']).toContain(`${report}-${day(40)}`);
    }
    const series = await owner.get(
      `/api/v1/reports/export?report=series&from=${day(40)}&to=${day(49)}&propertyId=${propertyId}`,
    );
    const total = series.text.split('\r\n').find((l) => l.startsWith('Total,'))!;
    expect(total).toContain('13600.00');
    expect(
      (await owner.get(`/api/v1/reports/export?report=nope&from=${day(1)}&to=${day(2)}`)).status,
    ).toBe(400);
  });

  it('validates report periods and leaves other currencies out', async () => {
    expect((await owner.get(`/api/v1/reports?from=${day(5)}&to=${day(1)}`)).status).toBe(400);
    expect((await owner.get(`/api/v1/reports?from=${day(0)}&to=${day(900)}`)).status).toBe(400);
    const usd = await owner.get(`/api/v1/reports?from=${day(40)}&to=${day(49)}&currency=USD`);
    expect(usd.body.totals).toMatchObject({ roomRevenue: '0.00', unitNights: 0, occupancy: null });
    expect(usd.body.otherCurrencies).toEqual([{ currency: 'INR', properties: 2 }]);
  });

  it('limits reports to owners, admins and managers; staff record and see only their own expenses', async () => {
    const manager = await memberWithRole(h, owner, 'manager');
    const ops = await memberWithRole(h, owner, 'operations');
    const ops2 = await memberWithRole(h, owner, 'operations');
    const viewer = await memberWithRole(h, owner, 'read_only');
    const range = `from=${day(300)}&to=${day(300)}`;
    const add = (c: Client, amount: string) =>
      c.post('/api/v1/expenses', {
        propertyId,
        category: 'toiletries',
        amount,
        expenseDate: day(300),
      });

    expect((await manager.get(`/api/v1/reports?from=${day(0)}&to=${day(1)}`)).status).toBe(200);
    expect((await ops.get(`/api/v1/reports?from=${day(0)}&to=${day(1)}`)).status).toBe(403);
    expect((await viewer.get(`/api/v1/expenses?${range}`)).status).toBe(403);
    expect((await add(viewer, '1')).status).toBe(403);
    expect((await ops.post('/api/v1/expenses/sample')).status).toBe(403);

    const mine = await add(ops, '150.00');
    expect(mine.status, mine.text).toBe(201);
    expect(mine.body.createdByUserId).toBe(ops.id);
    const theirs = await add(ops2, '275.00');
    expect(theirs.status, theirs.text).toBe(201);
    const managers = await add(manager, '90.00');
    expect(managers.status, managers.text).toBe(201);
    const owners = await add(owner, '500.00');
    expect(owners.status, owners.text).toBe(201);

    // Staff see only what they added, with totals to match.
    const opsList = await ops.get(`/api/v1/expenses?${range}`);
    expect(opsList.body.scope).toBe('mine');
    expect(opsList.body.items.map((e: { id: string }) => e.id)).toEqual([mine.body.id]);
    expect(opsList.body.totals).toMatchObject([{ currency: 'INR', total: '150.00' }]);
    const opsCsv = await ops.get(`/api/v1/expenses?${range}&format=csv`);
    expect(opsCsv.text).toContain('150.00');
    expect(opsCsv.text).not.toContain('275.00');
    // Someone else's expense reads as not found, and cannot be changed or deleted.
    expect((await ops.get(`/api/v1/expenses/${theirs.body.id}`)).status).toBe(404);
    expect((await ops.patch(`/api/v1/expenses/${theirs.body.id}`, { amount: '1.00' })).status).toBe(
      404,
    );
    expect((await ops.delete(`/api/v1/expenses/${owners.body.id}`)).status).toBe(404);
    // Their own they can change and delete.
    expect(
      (await ops.patch(`/api/v1/expenses/${mine.body.id}`, { amount: '160.00' })).body.amount,
    ).toBe('160.00');

    // Owners, admins and managers see everyone's, with who added each.
    for (const c of [owner, manager]) {
      const all = await c.get(`/api/v1/expenses?${range}`);
      expect(all.body.scope).toBe('all');
      expect(all.body.items).toHaveLength(4);
      expect(all.body.totals).toMatchObject([{ currency: 'INR', total: '1025.00' }]);
      expect(all.body.items.every((e: { createdByName: string }) => e.createdByName)).toBe(true);
    }
    expect((await owner.get(`/api/v1/expenses?${range}&format=csv`)).text).toContain('Added by');
    // Managers change only their own; owners and admins change any.
    expect(
      (await manager.patch(`/api/v1/expenses/${theirs.body.id}`, { amount: '1.00' })).status,
    ).toBe(404);
    expect(
      (await owner.patch(`/api/v1/expenses/${theirs.body.id}`, { amount: '280.00' })).status,
    ).toBe(200);

    for (const e of [mine, theirs, managers, owners]) {
      expect((await owner.delete(`/api/v1/expenses/${e.body.id}`)).status).toBe(200);
    }
    // Another workspace sees none of this.
    const stranger = await new Client(h).signUp();
    await stranger.createWorkspace('Elsewhere');
    const s = await stranger.get(`/api/v1/expenses?from=${day(-100)}&to=${day(100)}`);
    expect(s.body.items).toEqual([]);
    expect(
      (await stranger.get(`/api/v1/reports?from=${day(0)}&to=${day(1)}&propertyId=${propertyId}`))
        .status,
    ).toBe(404);
  });

  // ------------------------------------------------------------------ housekeeping

  it('creates one checkout clean per confirmed booking and keeps it in step', async () => {
    expect(await tasksFor(booking.b5!)).toEqual([]); // pending: no task yet
    const [t1] = await tasksFor(booking.b1!);
    expect(t1).toMatchObject({ status: 'pending', due_date: day(42), unit_id: unit.R1 });
    // The cancelled booking's task was cancelled.
    expect((await tasksFor(booking.b3!))[0]).toMatchObject({ status: 'cancelled' });

    // Confirming creates it; moving the stay moves it.
    const c = await owner.post(`/api/v1/bookings/${booking.b5}/status`, { status: 'confirmed' });
    expect(c.status, c.text).toBe(200);
    expect(await tasksFor(booking.b5!)).toEqual([
      expect.objectContaining({ status: 'pending', due_date: day(48) }),
    ]);
    const moved = await owner.patch(`/api/v1/bookings/${booking.b5}`, {
      checkIn: day(56),
      checkOut: day(59),
    });
    expect(moved.status, moved.text).toBe(200);
    expect((await tasksFor(booking.b5!))[0]).toMatchObject({ due_date: day(59) });
  });

  it('never duplicates a checkout clean on repeated booking events', async () => {
    // Replayed status writes (as a repeated webhook would cause) touch the same task.
    for (let i = 0; i < 3; i++) {
      await raw(sql`update bookings set status = status where id = ${booking.b2}`);
    }
    expect(await tasksFor(booking.b2!)).toHaveLength(1);
    // The database itself refuses a second one.
    await expect(
      raw(sql`insert into housekeeping_tasks (tenant_id, unit_id, booking_id, task_type, due_date)
              values (${tenantId}, ${unit.R2}, ${booking.b2}, 'checkout_clean', ${day(43)})`),
    ).rejects.toThrow();
    // A checkout clean must belong to a booking.
    await expect(
      raw(sql`insert into housekeeping_tasks (tenant_id, unit_id, task_type, due_date)
              values (${tenantId}, ${unit.R2}, 'checkout_clean', ${day(43)})`),
    ).rejects.toThrow();
  });

  it('runs the task flow: assign, start, complete, inspect', async () => {
    const ops = await memberWithRole(h, owner, 'operations');
    const opsId = (await ops.get('/api/v1/me')).body.user.id;
    const list = await owner.get(`/api/v1/housekeeping/tasks?from=${day(40)}&to=${day(45)}`);
    expect(list.status).toBe(200);
    const t = list.body.items.find((i: { bookingId: string }) => i.bookingId === booking.b1);
    expect(t).toMatchObject({
      taskType: 'checkout_clean',
      status: 'pending',
      bookingReference: expect.stringMatching(/^BK-/),
      unitCode: 'R1',
      propertyName: 'Report Villas',
      guestName: 'Guest b1',
    });
    expect(list.body.assignees.map((a: { id: string }) => a.id)).toContain(opsId);

    expect(
      (await owner.post(`/api/v1/housekeeping/tasks/${t.id}/status`, { status: 'assigned' }))
        .status,
    ).toBe(400);
    const a = await owner.patch(`/api/v1/housekeeping/tasks/${t.id}`, { assignedToUserId: opsId });
    expect(a.body).toMatchObject({ status: 'assigned', assignedToUserId: opsId });
    expect(
      (await owner.patch(`/api/v1/housekeeping/tasks/${t.id}`, { dueDate: day(50) })).status,
    ).toBe(400);

    const mine = await ops.get(
      `/api/v1/housekeeping/tasks?from=${day(40)}&to=${day(45)}&assignee=me`,
    );
    expect(mine.body.items.map((i: { id: string }) => i.id)).toEqual([t.id]);

    expect(
      (await ops.post(`/api/v1/housekeeping/tasks/${t.id}/status`, { status: 'in_progress' })).body,
    ).toMatchObject({ status: 'in_progress', startedAt: expect.any(String) });
    expect(
      (await ops.post(`/api/v1/housekeeping/tasks/${t.id}/status`, { status: 'inspected' })).status,
    ).toBe(409);
    expect(
      (await ops.post(`/api/v1/housekeeping/tasks/${t.id}/status`, { status: 'completed' })).body,
    ).toMatchObject({ status: 'completed', completedAt: expect.any(String) });
    const openIds = async () =>
      (await owner.get(`/api/v1/housekeeping/tasks?from=${day(40)}&to=${day(45)}`)).body.items.map(
        (i: { id: string }) => i.id,
      );
    // Done but not yet inspected: still on the default list for a supervisor to check.
    expect(await openIds()).toContain(t.id);
    // Inspection is a supervisor's sign-off.
    expect(
      (await ops.post(`/api/v1/housekeeping/tasks/${t.id}/status`, { status: 'inspected' })).status,
    ).toBe(403);
    const done = await owner.post(`/api/v1/housekeeping/tasks/${t.id}/status`, {
      status: 'inspected',
    });
    expect(done.body).toMatchObject({ status: 'inspected', inspectedAt: expect.any(String) });
    expect(await openIds()).not.toContain(t.id);
    // Cancelling the booking now leaves the finished task alone.
    await owner.post(`/api/v1/bookings/${booking.b1}/cancel`, { reason: 'late cancel' });
    expect((await tasksFor(booking.b1!))[0]).toMatchObject({ status: 'inspected' });
  });

  it('adds manual tasks and maintenance requests; read-only members only view', async () => {
    const reader = await memberWithRole(h, owner, 'read_only');
    const task = await owner.post('/api/v1/housekeeping/tasks', {
      unitId: unit.R3,
      taskType: 'deep_clean',
      dueDate: day(3),
      notes: 'Monsoon deep clean',
    });
    expect(task.status, task.text).toBe(201);
    expect(task.body).toMatchObject({ taskType: 'deep_clean', status: 'pending', bookingId: null });
    expect(
      (
        await owner.post('/api/v1/housekeeping/tasks', {
          unitId: unit.R3,
          taskType: 'checkout_clean',
          dueDate: day(3),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await reader.post('/api/v1/housekeeping/tasks', {
          unitId: unit.R3,
          taskType: 'other',
          dueDate: day(3),
        })
      ).status,
    ).toBe(403);
    expect(
      (await reader.get(`/api/v1/housekeeping/tasks?from=${day(0)}&to=${day(7)}`)).status,
    ).toBe(200);

    const m = await owner.post('/api/v1/maintenance', {
      propertyId,
      unitId: unit.R2,
      title: 'Leaking tap',
      priority: 'high',
      dueDate: day(2),
    });
    expect(m.status, m.text).toBe(201);
    expect(m.body).toMatchObject({ status: 'open', priority: 'high', unitCode: 'R2' });
    const resolved = await owner.patch(`/api/v1/maintenance/${m.body.id}`, { status: 'resolved' });
    expect(resolved.body).toMatchObject({ status: 'resolved', resolvedAt: expect.any(String) });
    expect(
      (await owner.patch(`/api/v1/maintenance/${m.body.id}`, { status: 'in_progress' })).status,
    ).toBe(409);
    expect(
      (await owner.patch(`/api/v1/maintenance/${m.body.id}`, { status: 'open' })).body,
    ).toMatchObject({ resolvedAt: null });
    expect(
      (
        await owner.post('/api/v1/maintenance', {
          propertyId: otherPropertyId,
          unitId: unit.R1,
          title: 'x',
        })
      ).status,
    ).toBe(400);
    const open = await reader.get('/api/v1/maintenance');
    expect(open.body.items.map((i: { id: string }) => i.id)).toContain(m.body.id);
    expect((await reader.patch(`/api/v1/maintenance/${m.body.id}`, { title: 'y' })).status).toBe(
      403,
    );
  });
});
