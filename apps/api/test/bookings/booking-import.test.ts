import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../../src/bookings/dates.js';
import { seedPlatform } from '../../src/db/seed.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';

/**
 * Existing-booking CSV import (pilot defect D-01, docs/BOOKINGS.md): preview, all-or-nothing
 * import, duplicates, overlaps (with the database and within the file), past stays, roles
 * and tenant isolation.
 */
const B = '/api/v1/bookings';
const today = todayIn('Asia/Kolkata');
const day = (offset: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const HEADER =
  'property_code,unit_code,check_in,check_out,status,guest_name,adults,children,channel,external_booking_id,room_revenue,tax_amount,ota_commission';
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n') + '\n';

describe.skipIf(!authConfigured)('booking import', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;

  beforeAll(async () => {
    h = await createHarness();
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Import Stays');
    const unit = (code: string, maxGuests: number) => ({
      code,
      name: `Unit ${code}`,
      unitType: '1bhk',
      bedrooms: 1,
      bathrooms: 1,
      maxGuests,
      baseRate: '3000',
      minRate: '2000',
      maxRate: '6000',
    });
    const res = await owner.post('/api/v1/properties', {
      code: 'GOA',
      name: 'Goa Stays',
      city: 'Goa',
      units: [unit('G-101', 3), unit('G-102', 3), unit('G-201', 5)],
    });
    expect(res.status).toBe(201);
  });
  afterAll(async () => h?.close());

  const count = async () =>
    (
      await h.owner.db.execute<{ n: number }>(
        sql`select count(*)::int as n from bookings where tenant_id = ${tenantId}`,
      )
    ).rows[0]!.n;

  it('offers a template that imports cleanly', async () => {
    const t = await owner.get(`${B}/import/template`);
    expect(t.status).toBe(200);
    expect(t.headers['content-type']).toMatch(/text\/csv/);
    expect(t.text.split('\r\n')[0]).toMatch(/^property_code,unit_code,check_in,check_out,status/);
  });

  it('previews without saving, then imports; importing again changes nothing', async () => {
    const file = csv(
      `GOA,G-101,${day(10)},${day(13)},confirmed,Import Guest One,2,0,airbnb,HMIMP001,9000,450,1350`,
      `goa,g-102,${day(10)},${day(12)},,Import Guest Two,1,0,Booking.com,BCIMP002,,,`,
      `GOA,G-201,${day(-10)},${day(-7)},checked_out,Import Guest Three,4,0,direct,,15000,,`,
      `GOA,G-201,${day(20)},${day(22)},pending,Import Guest Four,2,0,,,,,`,
    );
    const dry = await owner.postCsv(`${B}/import?dryRun=true`, file);
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ ok: true, dryRun: true, summary: { created: 4 } });
    expect(await count()).toBe(0);

    const run = await owner.postCsv(`${B}/import`, file);
    expect(run.body).toMatchObject({
      ok: true,
      dryRun: false,
      summary: { rows: 4, created: 4, unchanged: 0 },
    });
    expect(await count()).toBe(4);

    const find = async (q: string) =>
      (await owner.get(`${B}/${(await owner.get(`${B}?view=all&q=${q}`)).body.items[0].id}`)).body;
    const detail = await find('HMIMP001');
    expect(detail).toMatchObject({ status: 'confirmed', channelKey: 'airbnb', checkIn: day(10) });
    expect(detail.financials).toMatchObject({
      roomRevenue: '9000.00',
      taxAmount: '450.00',
      otaCommission: '1350.00',
      grossAmount: '9450.00',
      netAmount: '8100.00',
    });
    expect(detail.events[detail.events.length - 1].eventType).toBe('imported');
    // Defaults: blank status is confirmed, channel names are normalised, room revenue is
    // base rate × nights.
    const two = await find('BCIMP002');
    expect(two).toMatchObject({ status: 'confirmed', channelKey: 'booking_com' });
    expect(two.financials.roomRevenue).toBe('6000.00');
    // A past stay comes in as checked out, without an overdue cleaning task.
    const past = await find('Three');
    expect(past.status).toBe('checked_out');
    const cleans = await h.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from housekeeping_tasks where booking_id = ${past.id}`,
    );
    expect(cleans.rows[0]!.n).toBe(0);

    const again = await owner.postCsv(`${B}/import`, file);
    expect(again.body).toMatchObject({ ok: true, summary: { created: 0, unchanged: 4 } });
    expect(await count()).toBe(4);

    const audit = await h.owner.db.execute<{ after: Record<string, unknown> }>(
      sql`select after from audit_logs where tenant_id = ${tenantId} and action = 'bookings.imported' order by created_at`,
    );
    expect(audit.rows.map((r) => r.after)).toEqual([
      { rows: 4, created: 4, unchanged: 0, warnings: 0 },
      { rows: 4, created: 0, unchanged: 4, warnings: 0 },
    ]);
    expect(JSON.stringify(audit.rows)).not.toContain('Import Guest'); // no guest data in audit
  });

  it('rejects the whole file when any row has a problem, naming each row', async () => {
    const before = await count();
    const r = await owner.postCsv(
      `${B}/import`,
      csv(
        `GOA,G-101,${day(40)},${day(42)},confirmed,Good Row,2,0,direct,,,,`,
        // Overlaps the stay imported above.
        `GOA,G-101,${day(11)},${day(12)},confirmed,Overlap Row,2,0,agoda,AGIMP1,,,`,
        // Overlaps row 2 of this same file.
        `GOA,G-101,${day(41)},${day(43)},confirmed,Same File Overlap,1,0,direct,,,,`,
        `GOA,G-999,${day(40)},${day(42)},confirmed,Unknown Unit,1,0,direct,,,,`,
        `GOA,G-102,${day(40)},${day(42)},confirmed,Too Many,4,0,direct,,,,`,
        `GOA,G-102,${day(50)},${day(52)},confirmed,Bad Channel,1,0,expedia_x,,,,`,
        `GOA,G-102,${day(-5)},${day(-3)},confirmed,Ended Stay,1,0,direct,,,,`,
        `GOA,G-102,${day(60)},${day(58)},confirmed,Backwards,1,0,direct,,,,`,
      ),
    );
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(false);
    expect(await count()).toBe(before); // nothing saved
    // Row 9 fails while parsing, so the database checks are not reached.
    expect(r.body.issues).toEqual([
      { row: 9, column: 'check_out', message: 'must be after check-in' },
    ]);

    const fixed = await owner.postCsv(
      `${B}/import`,
      csv(
        `GOA,G-101,${day(40)},${day(42)},confirmed,Good Row,2,0,direct,,,,`,
        `GOA,G-101,${day(11)},${day(12)},confirmed,Overlap Row,2,0,agoda,AGIMP1,,,`,
        `GOA,G-101,${day(41)},${day(43)},confirmed,Same File Overlap,1,0,direct,,,,`,
        `GOA,G-999,${day(40)},${day(42)},confirmed,Unknown Unit,1,0,direct,,,,`,
        `GOA,G-102,${day(40)},${day(42)},confirmed,Too Many,4,0,direct,,,,`,
        `GOA,G-102,${day(50)},${day(52)},confirmed,Bad Channel,1,0,expedia_x,,,,`,
        `GOA,G-102,${day(-5)},${day(-3)},confirmed,Ended Stay,1,0,direct,,,,`,
      ),
    );
    expect(fixed.body.ok).toBe(false);
    expect(await count()).toBe(before);
    const byRow = Object.fromEntries(
      fixed.body.issues.map((i: { row: number; column: string; message: string }) => [
        i.row,
        `${i.column}: ${i.message}`,
      ]),
    );
    expect(Object.keys(byRow).map(Number)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(byRow[3]).toMatch(/^check_in: These dates overlap booking BK-/);
    expect(byRow[4]).toMatch(/^check_in: These dates overlap booking BK-/);
    expect(byRow[5]).toBe('unit_code: No unit G-999 in property GOA');
    expect(byRow[6]).toBe('adults: G-102 sleeps at most 3 guests');
    expect(byRow[7]).toMatch(/^channel: /);
    expect(byRow[8]).toBe('status: This stay has ended: import it as checked_out');
  });

  it('imports one guest’s several units from one row, sharing guests and amounts', async () => {
    const before = await count();
    const file = csv(
      `GOA,"G-101, g-102,G-201",${day(120)},${day(122)},confirmed,Group Guest,6,1,airbnb,HMGRP01,10000.01,300,`,
    );
    const dry = await owner.postCsv(`${B}/import?dryRun=true`, file);
    expect(dry.body).toMatchObject({ ok: true, summary: { rows: 1, created: 3, unchanged: 0 } });
    expect(await count()).toBe(before);

    const run = await owner.postCsv(`${B}/import`, file);
    expect(run.body).toMatchObject({ ok: true, summary: { rows: 1, created: 3, unchanged: 0 } });
    expect(await count()).toBe(before + 3);
    const list = (await owner.get(`${B}?view=all&q=Group%20Guest`)).body.items;
    expect(list).toHaveLength(3);
    const group = await Promise.all(
      list.map(async (b: { id: string }) => (await owner.get(`${B}/${b.id}`)).body),
    );
    group.sort((a, b) => a.internalNotes.localeCompare(b.internalNotes));
    const unitCodes = await h.owner.db.execute<{ code: string }>(
      sql`select u.code from bookings b join units u on u.id = b.unit_id
          where b.tenant_id = ${tenantId} and b.internal_notes like 'Group booking%' order by b.internal_notes`,
    );
    expect(unitCodes.rows.map((r) => r.code)).toEqual(['G-101', 'G-102', 'G-201']);
    expect(group.map((b) => [b.adults, b.children])).toEqual([
      [2, 1],
      [2, 0],
      [2, 0],
    ]);
    // Amounts are shared to the paisa; leftovers go to the first units.
    expect(group.map((b) => b.financials.roomRevenue)).toEqual(['3333.34', '3333.34', '3333.33']);
    expect(group.map((b) => b.financials.taxAmount)).toEqual(['100.00', '100.00', '100.00']);
    // The OTA booking ID is kept once (on the first unit); each booking names the group.
    expect(group.map((b) => b.externalBookingId)).toEqual(['HMGRP01', null, null]);
    expect(group[1].internalNotes).toBe(
      'Group booking 2 of 3 (G-101, G-102, G-201), booking ID HMGRP01',
    );

    const again = await owner.postCsv(`${B}/import`, file);
    expect(again.body).toMatchObject({ ok: true, summary: { rows: 1, created: 0, unchanged: 3 } });
    expect(await count()).toBe(before + 3);
  });

  it('refuses a group row it cannot split, and the same booking ID on two rows', async () => {
    const before = await count();
    const r = await owner.postCsv(
      `${B}/import`,
      csv(
        `GOA,"G-101,G-102",${day(130)},${day(132)},confirmed,One Adult,1,0,direct,,,,`,
        `GOA,"G-101,G-101",${day(130)},${day(132)},confirmed,Twice Listed,2,0,direct,,,,`,
        `GOA,G-101,${day(140)},${day(142)},confirmed,Split Rows,2,0,airbnb,HMSPLIT,,,`,
        `GOA,G-102,${day(140)},${day(142)},confirmed,Split Rows,2,0,airbnb,HMSPLIT,,,`,
      ),
    );
    expect(r.body.ok).toBe(false);
    expect(await count()).toBe(before);
    expect(r.body.issues).toEqual([
      { row: 2, column: 'adults', message: 'a group booking needs at least one adult per unit' },
      { row: 3, column: 'unit_code', message: 'the same unit is listed twice' },
      {
        row: 5,
        column: 'external_booking_id',
        message:
          'Booking ID HMSPLIT is already on row 4. For one guest with several units, put them in one row, e.g. unit_code "D-101,D-102"',
      },
    ]);

    // A unit of a group that cannot take the booking is named in the issue.
    const busy = await owner.postCsv(
      `${B}/import`,
      csv(`GOA,"G-201,G-101",${day(120)},${day(121)},confirmed,Busy Group,2,0,direct,,,,`),
    );
    expect(busy.body.ok).toBe(false);
    expect(busy.body.issues).toHaveLength(2);
    expect(busy.body.issues[0].message).toMatch(/^G-201: These dates overlap booking BK-/);
    expect(busy.body.issues[1].message).toMatch(/^G-101: These dates overlap booking BK-/);
  });

  it('checks the header and the file', async () => {
    const missing = await owner.postCsv(`${B}/import`, 'property_code,unit_code\nGOA,G-101\n');
    expect(missing.body.ok).toBe(false);
    expect(missing.body.issues.map((i: { column: string }) => i.column)).toEqual([
      'check_in',
      'check_out',
      'guest_name',
    ]);
    const unknown = await owner.postCsv(
      `${B}/import`,
      `${HEADER},passport\nGOA,G-101,${day(90)},${day(91)},,X Guest,1,0,,,,,,P123\n`,
    );
    expect(unknown.body.issues[0]).toMatchObject({ row: 1, column: 'passport' });
    const json = await owner.post(`${B}/import`, { rows: [] });
    expect(json.status).toBe(400);
  });

  it('warns, but imports, when an imported calendar shows the same nights (probably the same booking)', async () => {
    const units = (await owner.get('/api/v1/units')).body.items;
    const g102 = units.find((u: { code: string }) => u.code === 'G-102').id;
    const feed = await h.owner.db.execute<{ id: string }>(
      sql`insert into calendar_feeds (tenant_id, unit_id, direction, label, url, source_key)
          values (${tenantId}, ${g102}, 'import', 'Airbnb', 'https://example.test/i.ics', 'airbnb') returning id`,
    );
    await h.owner.db.execute(
      sql`insert into inventory_blocks (tenant_id, unit_id, block_type, start_date, end_date, calendar_feed_id, external_uid)
          values (${tenantId}, ${g102}, 'external', ${day(70)}, ${day(73)}, ${feed.rows[0]!.id}, 'uid-imp')`,
    );
    const r = await owner.postCsv(
      `${B}/import`,
      csv(`GOA,G-102,${day(70)},${day(73)},confirmed,Calendar Guest,2,0,airbnb,HMIMP070,,,`),
    );
    expect(r.body).toMatchObject({ ok: true, summary: { created: 1 } });
    expect(r.body.warnings).toEqual([
      expect.objectContaining({ row: 2, message: expect.stringMatching(/imported calendar/) }),
    ]);
  });

  it('is limited to roles that may write bookings, and to the caller’s workspace', async () => {
    const ro = await memberWithRole(h, owner, 'read_only');
    ro.tenantHeader = tenantId;
    const file = csv(`GOA,G-201,${day(80)},${day(81)},confirmed,Role Guest,1,0,direct,,,,`);
    expect((await ro.postCsv(`${B}/import`, file)).status).toBe(403);
    const ops = await memberWithRole(h, owner, 'operations');
    ops.tenantHeader = tenantId;
    expect((await ops.postCsv(`${B}/import?dryRun=true`, file)).body.ok).toBe(true);

    // Another workspace cannot import into this one's units: the codes do not resolve.
    const other = await new Client(h).signUp();
    await other.createWorkspace('Elsewhere');
    const r = await other.postCsv(`${B}/import`, file);
    expect(r.body.ok).toBe(false);
    expect(r.body.issues[0].message).toBe('No unit G-201 in property GOA');
  });
});
