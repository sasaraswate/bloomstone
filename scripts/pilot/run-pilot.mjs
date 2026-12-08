#!/usr/bin/env node
/**
 * Bloomstone Stays pilot runner (playbook Prompt 15, docs/BLOOMSTONE_PILOT_REPORT.md).
 *
 *   node scripts/pilot/run-pilot.mjs [--base http://localhost:3000] [--only 1,2,5]
 *        [--api-log path/to/api.log] [--out docs/pilot] [--label run-1]
 *
 * Runs the 16 pilot scenarios against a running web app + API, the way a user would (through
 * the web app's API proxy, with a session cookie), and writes a results table with the
 * expected result, the actual result, pass/fail and evidence for each scenario.
 *
 * Data: every workspace, user and guest here is created by this script and labelled as test
 * data ("Pilot Test Guest 01", addresses under example.test). No real guest details are used
 * or invented. The inventory is Bloomstone's real shape (8 Dapoli 1BHK, 2 Goa 1BHK, 1 Goa
 * 2BHK) with placeholder rates. No OTA is contacted: the channel scenario uses the mock
 * connector, and nothing is published to any channel.
 *
 * Needs a development API with test switches the production API refuses:
 *   TRUST_PROXY=1 ICAL_ALLOW_PRIVATE_NETWORK=true CHANNEL_MOCK_ENABLED=true EMAIL_TRANSPORT=log
 * --api-log: the API's log file, to read invitation links from logged development emails.
 * Scenario 16 also runs scripts/ops/backup.sh and restore-check.sh when BACKUP_DATABASE_URL
 * and ADMIN_URL are set. RESTORE_AS_USER (e.g. postgres) runs the restore check as that OS
 * user, for a local PostgreSQL with peer authentication. NEVER run this against production.
 */
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import http from 'node:http';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from './client.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const BASE = arg('base', 'http://localhost:3000');
const ONLY = arg('only', '').split(',').filter(Boolean).map(Number);
const API_LOG = arg('api-log', '');
const OUT = arg('out', join(ROOT, 'docs/pilot'));
const LABEL = arg('label', new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ''));
if (/bloomstone\.(in|com|app)/.test(BASE)) {
  console.error('Refusing to run the pilot against what looks like a production host.');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const addDays = (iso, n) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const isoWeekday = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};
/** First date on or after `from` with this ISO weekday (Mon = 1). */
const nextWeekday = (from, wd) => {
  let d = from;
  while (isoWeekday(d) !== wd) d = addDays(d, 1);
  return d;
};
let guestNo = 0;
const testGuest = () => ({ fullName: `Pilot Test Guest ${String(++guestNo).padStart(2, '0')}` });

// ------------------------------------------------------------------ pilot inventory

const INVENTORY_HEADER =
  'property_code,property_name,city,state,country_code,time_zone,currency,check_in_time,check_out_time,unit_code,unit_name,unit_type,bedrooms,bathrooms,max_guests,base_rate,min_rate,max_rate';
const inventoryCsv = () => {
  const rows = [INVENTORY_HEADER];
  for (let i = 1; i <= 8; i++) {
    rows.push(
      `PILOT-DAPOLI,Dapoli Villas (Pilot),Dapoli,Maharashtra,IN,Asia/Kolkata,INR,14:00,11:00,D-${100 + i},Dapoli Villa ${i} (1BHK),1bhk,1,1,3,3500,2500,7000`,
    );
  }
  for (const n of [101, 102]) {
    rows.push(
      `PILOT-GOA,Goa Stays (Pilot),Goa,Goa,IN,Asia/Kolkata,INR,14:00,11:00,G-${n},Goa Apartment ${n} (1BHK),1bhk,1,1,3,4000,3000,9000`,
    );
  }
  rows.push(
    'PILOT-GOA,Goa Stays (Pilot),Goa,Goa,IN,Asia/Kolkata,INR,14:00,11:00,G-201,Goa Apartment 201 (2BHK),2bhk,2,2,5,6500,5000,14000',
  );
  return rows.join('\n') + '\n';
};

// ------------------------------------------------------------------ harness

const results = [];
const ctx = {}; // shared between scenarios: owner client, units, …

/**
 * Runs one scenario. `fn(t)` records evidence with t.note(), checks with t.check(); the
 * scenario passes when every check passed and nothing threw.
 */
async function scenario(id, title, expected, fn) {
  if (ONLY.length && !ONLY.includes(id)) return;
  const t = {
    evidence: [],
    failures: [],
    actual: [],
    note(s) {
      this.evidence.push(s);
    },
    saw(s) {
      this.actual.push(s);
    },
    check(ok, what) {
      if (!ok) this.failures.push(what);
      return ok;
    },
  };
  const t0 = Date.now();
  process.stdout.write(`${String(id).padStart(2)}. ${title} … `);
  try {
    await fn(t);
  } catch (e) {
    t.failures.push(`error: ${e.message}`);
  }
  const pass = t.failures.length === 0;
  console.log(pass ? 'PASS' : 'FAIL', `(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  for (const f of t.failures) console.log(`      ✗ ${f}`);
  results.push({
    id,
    title,
    expected,
    actual: t.actual.join('; '),
    pass,
    failures: t.failures,
    evidence: t.evidence,
    seconds: Math.round((Date.now() - t0) / 100) / 10,
  });
}

const ok = (r) => r.status >= 200 && r.status < 300;
const errCode = (r) => r.json?.error?.code ?? r.status;

async function newOwner(name, workspace) {
  const c = new Client(BASE, name);
  await c.signUp(name);
  await c.createWorkspace(workspace);
  return c;
}

// ------------------------------------------------------------------ scenarios

async function main() {
  console.log(`Bloomstone pilot run "${LABEL}" against ${BASE}\n`);
  const owner = await newOwner('Pilot Owner', 'Bloomstone Stays (Pilot)');
  ctx.owner = owner;

  await scenario(
    1,
    'Property and unit setup',
    'The pilot inventory CSV previews and imports 2 properties and 11 units (8 Dapoli 1BHK, 2 Goa 1BHK, 1 Goa 2BHK); importing again changes nothing; a unit rate can be edited',
    async (t) => {
      const csv = inventoryCsv();
      const dry = await owner.post('/properties/import?dryRun=true', csv);
      t.check(dry.status === 200, `preview returned ${dry.status}`);
      t.note(`preview: ${JSON.stringify(dry.json?.summary ?? dry.json).slice(0, 200)}`);
      const props0 = (await owner.get('/properties')).json;
      t.check((props0.items ?? []).length === 0, 'the preview must not create anything');
      const run = await owner.post('/properties/import', csv);
      t.check(run.status === 200, `import returned ${run.status}`);
      t.note(`import: ${JSON.stringify(run.json?.summary ?? run.json).slice(0, 200)}`);
      const units = (await owner.get('/units')).json.items;
      const props = (await owner.get('/properties')).json.items;
      const by = (p, type) =>
        units.filter((u) => u.code.startsWith(p) && u.unitType === type).length;
      const shape = `${by('D-', '1bhk')} Dapoli 1BHK, ${by('G-', '1bhk')} Goa 1BHK, ${by('G-', '2bhk')} Goa 2BHK`;
      t.saw(`${props.length} properties, ${units.length} units (${shape})`);
      t.check(props.length === 2 && units.length === 11, 'expected 2 properties and 11 units');
      t.check(shape === '8 Dapoli 1BHK, 2 Goa 1BHK, 1 Goa 2BHK', `unexpected unit mix: ${shape}`);
      const again = await owner.post('/properties/import', csv);
      const after = (await owner.get('/units')).json.items.length;
      t.check(again.status === 200 && after === 11, 're-import must not duplicate units');
      t.saw(`re-import: still ${after} units`);
      t.note(`re-import: ${JSON.stringify(again.json?.summary ?? again.json).slice(0, 200)}`);
      const g201 = units.find((u) => u.code === 'G-201');
      const edit = await owner.patch(`/units/${g201.id}`, { baseRate: '6800.00' });
      const edited = (await owner.get('/units')).json.items.find((u) => u.code === 'G-201');
      t.check(ok(edit) && edited.baseRate === '6800.00', 'unit rate edit did not stick');
      t.saw(`G-201 base rate edited 6500 → ${edited.baseRate}`);
      ctx.units = Object.fromEntries(
        (await owner.get('/units')).json.items.map((u) => [u.code, u]),
      );
      ctx.properties = Object.fromEntries(props.map((p) => [p.code, p]));
    },
  );
  if (!ctx.units) {
    // Later scenarios need inventory; fall back to the demo loader.
    await owner.post('/properties/sample');
    ctx.units = Object.fromEntries((await owner.get('/units')).json.items.map((u) => [u.code, u]));
    ctx.properties = Object.fromEntries(
      (await owner.get('/properties')).json.items.map((p) => [p.code, p]),
    );
  }
  const U = (code) => ctx.units[code] ?? Object.values(ctx.units)[0];

  await scenario(
    2,
    'Booking creation, edit and cancellation',
    'A booking is created with the right nights and amount, edited (dates and guests) with the change in its history, and cancelled with a reason, which frees the nights',
    async (t) => {
      const u = U('D-101');
      const ci = day(20);
      const b = await owner.post('/bookings', {
        unitId: u.id,
        checkIn: ci,
        checkOut: addDays(ci, 3),
        adults: 2,
        guest: testGuest(),
        channelKey: 'direct',
      });
      t.check(b.status === 201, `create returned ${b.status} ${errCode(b)}`);
      const id = b.json.id;
      t.check(b.json.nights === 3, 'expected 3 nights');
      t.check(b.json.financials?.roomRevenue === '10500.00', 'room revenue should be 3 × ₹3,500');
      t.saw(`created ${b.json.reference}: 3 nights, room ₹${b.json.financials?.roomRevenue}`);
      const e = await owner.patch(`/bookings/${id}`, {
        checkIn: addDays(ci, 1),
        checkOut: addDays(ci, 4),
        adults: 3,
      });
      t.check(ok(e), `edit returned ${e.status} ${errCode(e)}`);
      const v = (await owner.get(`/bookings/${id}`)).json;
      t.check(v.checkIn === addDays(ci, 1) && v.adults === 3, 'edit did not stick');
      const kinds = (v.events ?? v.history ?? []).map((x) => x.eventType ?? x.type);
      t.note(`history: ${kinds.join(', ')}`);
      t.check(kinds.length >= 2, 'history should show the creation and the edit');
      t.saw(`edited to ${v.checkIn}–${v.checkOut}, 3 adults`);
      const c = await owner.post(`/bookings/${id}/cancel`, { reason: 'Guest changed plans' });
      t.check(ok(c), `cancel returned ${c.status} ${errCode(c)}`);
      const after = (await owner.get(`/bookings/${id}`)).json;
      t.check(after.status === 'cancelled', 'status should be cancelled');
      const rebook = await owner.post('/bookings', {
        unitId: u.id,
        checkIn: addDays(ci, 1),
        checkOut: addDays(ci, 4),
        guest: testGuest(),
      });
      t.check(rebook.status === 201, 'the cancelled nights should be bookable again');
      t.saw(`cancelled; same nights rebooked as ${rebook.json?.reference}`);
    },
  );

  await scenario(
    3,
    'Existing booking import',
    'A CSV of existing bookings (test data, with OTA references) is checked row by row; a file with an overlapping row and an unknown unit is refused as a whole with both rows named; the corrected file imports with amounts and channel; importing it again creates no duplicates',
    async (t) => {
      const ci = day(40);
      const rows = [
        'property_code,unit_code,check_in,check_out,guest_name,adults,children,channel,external_booking_id,status,room_revenue,ota_commission',
        `PILOT-DAPOLI,D-103,${ci},${addDays(ci, 2)},Pilot Test Guest 31,2,0,airbnb,HMPILOT001,confirmed,7000,1050`,
        `PILOT-DAPOLI,D-104,${ci},${addDays(ci, 3)},Pilot Test Guest 32,2,1,booking_com,BCPILOT002,confirmed,10500,1575`,
        `PILOT-GOA,G-201,${addDays(ci, 5)},${addDays(ci, 9)},Pilot Test Guest 33,4,0,direct,,confirmed,26000,0`,
        // Overlaps row 1's unit and nights: must be reported, not imported.
        `PILOT-DAPOLI,D-103,${addDays(ci, 1)},${addDays(ci, 3)},Pilot Test Guest 34,1,0,agoda,AGPILOT004,confirmed,7000,1050`,
        // Unknown unit: must be reported.
        `PILOT-DAPOLI,D-999,${ci},${addDays(ci, 2)},Pilot Test Guest 35,1,0,direct,,confirmed,7000,0`,
      ].join('\n');
      const dry = await owner.post('/bookings/import?dryRun=true', rows);
      t.note(
        `preview: HTTP ${dry.status} ${JSON.stringify(dry.json?.issues ?? dry.json?.summary ?? dry.json?.error ?? '').slice(0, 400)}`,
      );
      if (!t.check(dry.status === 200, `booking import endpoint returned ${dry.status}`)) {
        t.saw(`no booking import: POST /bookings/import → ${dry.status}`);
        return;
      }
      // All-or-nothing: rows 5 (overlaps row 2) and 6 (unknown unit) reject the whole file.
      const bad = await owner.post('/bookings/import', rows);
      const issueRows = (bad.json?.issues ?? []).map((i) => i.row);
      t.check(bad.json?.ok === false, 'a file with bad rows must be refused');
      t.check(
        issueRows.join(',') === '5,6',
        `problems reported on rows ${issueRows.join(',')}, expected 5,6`,
      );
      const afterBad = (await owner.get(`/bookings?q=PILOT00&view=all`)).json.items.length;
      t.check(afterBad === 0, `${afterBad} bookings saved from a refused file`);
      t.note(`refused file: ${JSON.stringify(bad.json?.issues)}`);
      // The operator removes the two bad rows and imports again.
      const fixed = rows.split('\n').slice(0, 4).join('\n');
      const run = await owner.post('/bookings/import', fixed);
      const s = run.json?.summary ?? {};
      t.note(
        `fixed file: ${JSON.stringify(run.json?.summary)} ${JSON.stringify(run.json?.warnings ?? [])}`,
      );
      t.check(run.json?.ok === true && s.created === 3, `expected 3 created, got ${s.created}`);
      const g = (await owner.get(`/bookings?q=HMPILOT001&view=all`)).json.items[0];
      const d = g ? (await owner.get(`/bookings/${g.id}`)).json : null;
      t.check(
        d?.financials?.otaCommission === '1050.00' && d?.channelKey === 'airbnb',
        'imported amounts and channel',
      );
      t.check(
        d?.events?.some((e) => e.eventType === 'imported'),
        'history should say imported',
      );
      const again = await owner.post('/bookings/import', fixed);
      const s2 = again.json?.summary ?? {};
      t.check(s2.created === 0 && s2.unchanged === 3, `re-import: ${JSON.stringify(s2)}`);
      t.note(`re-import: ${JSON.stringify(s2)}`);
      t.saw(
        `file with 2 bad rows refused (rows ${issueRows.join(', ')} named, nothing saved); fixed file: ${s.created} created; re-import: ${s2.created} created, ${s2.unchanged} unchanged`,
      );
    },
  );

  await scenario(
    4,
    'iCal feed import and export with test feeds',
    'An imported test feed blocks its dates (dates only, no guest details); a failing feed keeps the existing blocks; the export link lists bookings without guest names',
    async (t) => {
      const a = day(60);
      let feedStatus = 200;
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Pilot test feed//EN',
        'BEGIN:VEVENT',
        `UID:pilot-ical-1@example.test`,
        `DTSTART;VALUE=DATE:${a.replace(/-/g, '')}`,
        `DTEND;VALUE=DATE:${addDays(a, 3).replace(/-/g, '')}`,
        'SUMMARY:Reserved',
        'END:VEVENT',
        'BEGIN:VEVENT',
        `UID:pilot-ical-2@example.test`,
        `DTSTART;VALUE=DATE:${addDays(a, 7).replace(/-/g, '')}`,
        `DTEND;VALUE=DATE:${addDays(a, 9).replace(/-/g, '')}`,
        'SUMMARY:Not available',
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n');
      const server = http.createServer((req, res) => {
        res.writeHead(feedStatus, { 'Content-Type': 'text/calendar' });
        res.end(feedStatus === 200 ? ics : 'error');
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const url = `http://127.0.0.1:${server.address().port}/pilot.ics`;
      try {
        const u = U('G-101');
        const f = await owner.post('/calendar-feeds/import', {
          unitId: u.id,
          sourceKey: 'airbnb',
          label: 'Pilot test feed',
          url,
          pollIntervalMinutes: 360,
        });
        t.check(f.status === 201, `feed create returned ${f.status} ${errCode(f)}`);
        const feedId = f.json?.id ?? f.json?.feed?.id;
        // Creating a feed downloads it straight away; wait for that first run.
        let runs = [];
        for (let i = 0; i < 20 && !runs.length; i++) {
          runs = (await owner.get(`/calendar-feeds/${feedId}/runs`)).json?.items ?? [];
          if (!runs.length) await sleep(500);
        }
        t.note(`first run: ${JSON.stringify(runs[0] ?? null).slice(0, 250)}`);
        const calendar = async () =>
          (await owner.get(`/calendar?from=${a}&to=${addDays(a, 12)}`)).json;
        const blocks = async () =>
          (await calendar()).blocks.filter((x) => x.unitId === u.id && x.blockType === 'external');
        const b1 = await blocks();
        t.note(`calendar items for G-101: ${JSON.stringify(b1).slice(0, 300)}`);
        t.check(b1.length === 2, `expected 2 imported blocks, found ${b1.length}`);
        t.saw(`feed imported ${b1.length} blocks`);
        // Another site sold these nights: a new booking must not silently take them.
        const overBody = {
          unitId: u.id,
          checkIn: addDays(a, 1),
          checkOut: addDays(a, 2),
          guest: testGuest(),
        };
        const over = await owner.post('/bookings', overBody);
        t.check(
          over.status === 409 && over.json?.error?.details?.reason === 'external_block',
          `booking over an imported block returned ${over.status} ${over.json?.error?.details?.reason ?? ''}`,
        );
        t.note(`booking over the block: ${over.status} ${over.json?.error?.message ?? ''}`);
        let accepted = over;
        if (over.status === 409) {
          // Staff checked the other site and book anyway: allowed, and flagged on the calendar.
          accepted = await owner.post('/bookings', { ...overBody, acceptExternalOverlap: true });
          t.check(accepted.status === 201, `confirmed override returned ${accepted.status}`);
        }
        const conflicts = (await calendar()).conflicts.filter((x) => x.unitId === u.id);
        t.check(
          conflicts.some((x) => x.kind === 'external_overlap' || x.type === 'external_overlap'),
          'the overlap should be flagged on the calendar',
        );
        t.note(`calendar conflicts: ${JSON.stringify(conflicts).slice(0, 250)}`);
        t.saw(
          `booking over the block: ${over.status}${over.status === 409 ? ', then accepted with confirmation' : ''}; calendar conflict flagged: ${conflicts.length}`,
        );
        feedStatus = 500;
        await sleep(31_000); // manual "sync now" is limited to once per 30 s per feed
        const s2 = await owner.post(`/calendar-feeds/${feedId}/sync`);
        t.note(`sync with the feed down: ${JSON.stringify(s2.json).slice(0, 250)}`);
        const b2 = await blocks();
        t.check(b2.length === 2, 'blocks must be kept when the feed fails');
        t.saw(`feed down: ${b2.length} blocks kept`);

        const d = U('D-102');
        const bk = await owner.post('/bookings', {
          unitId: d.id,
          checkIn: addDays(a, 2),
          checkOut: addDays(a, 5),
          guest: testGuest(),
        });
        const ex = await owner.post('/calendar-feeds/export', {
          unitId: d.id,
          label: 'For Airbnb',
        });
        t.check(ex.status === 201, `export create returned ${ex.status}`);
        const body = (await owner.req('GET', ex.json.url.replace(/^https?:\/\/[^/]+/, BASE))).text;
        const hasDates = body.includes(`DTSTART;VALUE=DATE:${addDays(a, 2).replace(/-/g, '')}`);
        const leaks = body.includes(bk.json?.guest?.fullName ?? '@@');
        t.check(hasDates, 'export should contain the booking dates');
        t.check(!leaks, 'export must not contain the guest name');
        t.saw(`export lists the booking dates: ${hasDates}; guest name present: ${leaks}`);
        t.note(
          `export: ${body
            .split('\r\n')
            .filter((l) => /^(DTSTART|DTEND|SUMMARY)/.test(l))
            .join(' | ')}`,
        );
      } finally {
        server.close();
      }
    },
  );

  await scenario(
    5,
    'Adjacent check-in and check-out',
    'A guest can check in on the day the previous guest checks out (same unit)',
    async (t) => {
      const u = U('D-105');
      const ci = day(30);
      const a = await owner.post('/bookings', {
        unitId: u.id,
        checkIn: ci,
        checkOut: addDays(ci, 2),
        guest: testGuest(),
      });
      const b = await owner.post('/bookings', {
        unitId: u.id,
        checkIn: addDays(ci, 2),
        checkOut: addDays(ci, 4),
        guest: testGuest(),
      });
      const before = await owner.post('/bookings', {
        unitId: u.id,
        checkIn: addDays(ci, -2),
        checkOut: ci,
        guest: testGuest(),
      });
      t.check(
        a.status === 201 && b.status === 201 && before.status === 201,
        'all three should be created',
      );
      t.saw(
        `stays ${addDays(ci, -2)}→${ci}, ${ci}→${addDays(ci, 2)}, ${addDays(ci, 2)}→${addDays(ci, 4)}: ${[before, a, b].map((r) => r.status).join(', ')}`,
      );
    },
  );

  await scenario(
    6,
    'Overlapping reservation rejection',
    'Any booking sharing at least one night with a confirmed stay is refused (inside, around, partial at either end); pending inquiries do not hold nights but cannot be confirmed over a stay',
    async (t) => {
      const u = U('D-106');
      const ci = day(33);
      const base = await owner.post('/bookings', {
        unitId: u.id,
        checkIn: ci,
        checkOut: addDays(ci, 4),
        guest: testGuest(),
      });
      t.check(base.status === 201, 'base booking');
      const cases = [
        ['inside', 1, 3],
        ['around', -1, 5],
        ['overlaps start', -2, 1],
        ['overlaps end', 3, 6],
        ['same dates', 0, 4],
      ];
      const seen = [];
      for (const [name, s, e] of cases) {
        const r = await owner.post('/bookings', {
          unitId: u.id,
          checkIn: addDays(ci, s),
          checkOut: addDays(ci, e),
          guest: testGuest(),
        });
        seen.push(`${name} ${r.status}`);
        t.check(r.status === 409, `${name}: expected 409, got ${r.status}`);
      }
      const p = await owner.post('/bookings', {
        unitId: u.id,
        checkIn: addDays(ci, 1),
        checkOut: addDays(ci, 2),
        guest: testGuest(),
        status: 'pending',
      });
      const conf = await owner.post(`/bookings/${p.json?.id}/status`, { status: 'confirmed' });
      t.check(
        p.status === 201 && conf.status === 409,
        `pending ${p.status}, confirm ${conf.status}`,
      );
      seen.push(`pending allowed ${p.status}, confirming it ${conf.status}`);
      t.saw(seen.join(', '));
    },
  );

  await scenario(
    7,
    'Concurrent booking attempts',
    'Ten simultaneous requests for the same nights on one unit: exactly one succeeds, nine are refused, and the unit has exactly one stay',
    async (t) => {
      const u = U('D-107');
      const ci = day(36);
      const rs = await Promise.all(
        Array.from({ length: 10 }, () =>
          owner.post('/bookings', {
            unitId: u.id,
            checkIn: ci,
            checkOut: addDays(ci, 2),
            guest: testGuest(),
          }),
        ),
      );
      const codes = rs.map((r) => r.status);
      const won = codes.filter((c) => c === 201).length;
      const lost = codes.filter((c) => c === 409).length;
      const list = (
        await owner.get(`/bookings?unitId=${u.id}&from=${ci}&to=${addDays(ci, 2)}&status=confirmed`)
      ).json;
      t.check(won === 1 && lost === 9, `expected 1 × 201 and 9 × 409, got ${codes.join(',')}`);
      t.check(list.items.length === 1, `unit has ${list.items.length} stays on those nights`);
      t.saw(`${won} succeeded, ${lost} refused; ${list.items.length} stay on the unit`);
    },
  );

  await scenario(
    8,
    'Sync retry and duplicate event handling',
    'A temporarily failing channel call is retried with back-off and succeeds; a reservation webhook delivered twice, or re-sent under a new event id, creates one booking; unsigned webhooks are refused (mock connector, no OTA)',
    async (t) => {
      const C = '/channels';
      // Channel management is in the Professional plan; owners can switch freely in the trial.
      const plan = await owner.post('/billing/plan', { planCode: 'professional' });
      t.note(`trial plan switched to Professional: ${plan.status}`);
      const acct = await owner.post(`${C}/accounts`, {
        channelKey: 'mock',
        displayName: 'Pilot mock channel',
      });
      t.check(acct.status === 201, `account create ${acct.status} ${errCode(acct)}`);
      const id = acct.json.id;
      await owner.put(`${C}/accounts/${id}/credentials`, { values: { apiKey: 'mock_flaky' } });
      // The connection test fails once (temporary), then the scheduler retries it.
      let d;
      const t0 = Date.now();
      let sawFailure = false;
      for (;;) {
        d = (await owner.get(`${C}/accounts/${id}`)).json;
        const j = d.jobs?.[0];
        if (j?.status === 'failed') sawFailure = true;
        if (j?.status === 'succeeded' || Date.now() - t0 > 90_000) break;
        await sleep(2000);
      }
      const j = d.jobs[0];
      t.note(
        `connection test job: status ${j.status}, attempts ${j.attempts}, waited ${Math.round((Date.now() - t0) / 1000)} s`,
      );
      t.check(sawFailure || j.attempts >= 2, 'the first attempt should have failed');
      t.check(
        j.status === 'succeeded' && j.attempts === 2,
        `job ended ${j.status} after ${j.attempts} attempts`,
      );
      t.saw(`flaky call: failed once, retried, ${j.status} on attempt ${j.attempts}`);

      await owner.put(`${C}/accounts/${id}/credentials`, { values: { apiKey: 'mock_ok_pilot' } });
      const q = await owner.post(`${C}/accounts/${id}/jobs`, { type: 'import_listings' });
      for (let i = 0; i < 30; i++) {
        const s = (await owner.get(`${C}/jobs/${q.json.id}`)).json?.job?.status;
        if (s === 'succeeded' || s === 'dead') break;
        await sleep(1000);
      }
      const listings = (await owner.get(`${C}/accounts/${id}`)).json.listings;
      const u = U('D-108');
      const m = await owner.put(`${C}/listings/${listings[0].id}/mapping`, {
        unitId: u.id,
        syncAvailability: false,
        syncRates: false,
      });
      t.check(ok(m), `mapping ${m.status}`);
      const sec = await owner.post(`${C}/accounts/${id}/webhook-secret`);
      const secret = sec.json.secret;
      const ci = day(70);
      const body = (evt) =>
        JSON.stringify({
          id: evt,
          type: 'reservation.created',
          reservation: {
            externalId: 'MOCK-PILOT-1',
            listingExternalId: listings[0].externalListingId,
            checkIn: ci,
            checkOut: addDays(ci, 2),
            adults: 2,
            guestName: 'Pilot Test Guest 80',
            total: '7000.00',
            currency: 'INR',
          },
        });
      const send = async (raw, sign = true) => {
        const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.99.0.1' };
        if (sign)
          headers['X-Mock-Signature'] =
            `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
        const r = await fetch(`${BASE}/api/v1${C}/webhooks/${id}`, {
          method: 'POST',
          headers,
          body: raw,
        });
        return { status: r.status, json: await r.json().catch(() => null) };
      };
      const unsigned = await send(body('evt-pilot-0'), false);
      t.check(unsigned.status === 401, `unsigned webhook returned ${unsigned.status}`);
      const w1 = await send(body('evt-pilot-1'));
      const w2 = await send(body('evt-pilot-1'));
      const w3 = await send(body('evt-pilot-2')); // same reservation, new event id
      t.note(
        `webhooks: unsigned ${unsigned.status}; first ${w1.status} ${JSON.stringify(w1.json)}; repeat ${w2.status} ${JSON.stringify(w2.json)}; new id ${w3.status} ${JSON.stringify(w3.json)}`,
      );
      let found = [];
      for (let i = 0; i < 30; i++) {
        found = (await owner.get(`/bookings?q=MOCK-PILOT-1&view=all`)).json.items;
        const jobs = (await owner.get(`${C}/accounts/${id}`)).json.jobs ?? [];
        if (found.length && !jobs.some((x) => x.status === 'queued' || x.status === 'running'))
          break;
        await sleep(1000);
      }
      t.check(found.length === 1, `expected 1 booking for MOCK-PILOT-1, found ${found.length}`);
      t.check(
        w2.json?.duplicate === true || w2.status === 200 || w2.status === 202,
        'repeat delivery accepted as a duplicate',
      );
      t.saw(
        `unsigned refused (${unsigned.status}); event sent twice + re-sent under a new id → ${found.length} booking`,
      );
    },
  );

  await scenario(
    9,
    '30/60/90-day pricing recommendations',
    'With the demo rules, every night in the next 30, 60 and 90 days has a recommended price within the unit’s minimum and maximum, with an explanation; nothing is published to any channel',
    async (t) => {
      const ps = await owner.post('/pricing/sample');
      t.note(`demo pricing: ${JSON.stringify(ps.json)}`);
      const out = [];
      for (const code of ['D-101', 'G-101', 'G-201']) {
        const u = U(code);
        const cal = (
          await owner.get(`/pricing/calendar?unitId=${u.id}&from=${day(0)}&to=${day(90)}`)
        ).json;
        const days = cal.days ?? [];
        const min = Number(cal.unit.minRate);
        const max = Number(cal.unit.maxRate);
        const bad = days.filter(
          (x) => !(Number(x.recommended) >= min && Number(x.recommended) <= max) || !x.explanation,
        );
        t.check(days.length >= 90, `${code}: ${days.length} days returned`);
        t.check(bad.length === 0, `${code}: ${bad.length} nights out of range or unexplained`);
        for (const n of [30, 60, 90]) {
          const w = days.slice(0, n).map((x) => Number(x.recommended));
          out.push(
            `${code} ${n}d avg ₹${Math.round(w.reduce((a, b) => a + b, 0) / w.length)} (₹${Math.min(...w)}–₹${Math.max(...w)})`,
          );
        }
        t.note(
          `${code} sample: ${days[5]?.date} ₹${days[5]?.recommended} "${days[5]?.explanation}"`,
        );
      }
      const jobs = (await owner.get('/channels/jobs')).json;
      const pushes = (jobs.items ?? []).filter((j) =>
        /rate|availability|restriction/.test(j.jobType ?? ''),
      );
      t.check(pushes.length === 0, `${pushes.length} rate/availability jobs queued to a channel`);
      t.saw(`${out.join('; ')}; channel pushes queued: ${pushes.length}`);
    },
  );

  await scenario(
    10,
    'Weekend, season, occupancy and lead-time pricing',
    'On one unit with its own rules: weekend +20%, a season +30%, occupancy 50–100% +15%, last-minute (0–3 days) −10%; each night’s price equals base × (1 + Σ percentages), rounded to ₹50 and clamped, and names the rules used',
    async (t) => {
      const u = U('G-201');
      // Clear the demo rules so only this scenario's rules apply to G-201.
      for (const r of (await owner.get('/pricing/rules')).json.items) {
        await owner.patch(`/pricing/rules/${r.id}`, { isActive: false });
      }
      const seasonFrom = day(45);
      const seasonTo = day(52);
      const md = (iso) => iso.slice(5);
      const rule = (name, ruleType, adjustmentValue, conditions) =>
        owner.post('/pricing/rules', {
          name,
          scope: 'unit',
          unitId: u.id,
          ruleType,
          adjustmentType: 'percent',
          adjustmentValue,
          conditions,
        });
      const made = await Promise.all([
        rule('Pilot weekend', 'weekday_weekend', '20', { weekdays: [5, 6] }),
        rule('Pilot season', 'season', '30', { from: md(seasonFrom), to: md(seasonTo) }),
        rule('Pilot busy', 'occupancy', '15', { minPercent: 50, maxPercent: 100 }),
        rule('Pilot last minute', 'lead_time', '-10', { minDays: 0, maxDays: 3 }),
      ]);
      t.check(
        made.every((r) => r.status === 201),
        `rules: ${made.map((r) => `${r.status} ${errCode(r)}`).join(', ')}`,
      );
      // Occupancy is per property: book the two Goa 1BHKs on one night → 2 of 3 units = 67%.
      const busy = nextWeekday(day(24), 2);
      for (const code of ['G-101', 'G-102']) {
        await owner.post('/bookings', {
          unitId: U(code).id,
          checkIn: busy,
          checkOut: addDays(busy, 1),
          guest: testGuest(),
        });
      }
      const cal = (await owner.get(`/pricing/calendar?unitId=${u.id}&from=${day(0)}&to=${day(60)}`))
        .json;
      const base = Number(cal.unit.baseRate);
      const by = Object.fromEntries(cal.days.map((x) => [x.date, x]));
      const expect = (pct) => {
        const raw = base * (1 + pct / 100);
        const r = Math.floor(raw / 50 + 0.5) * 50;
        return Math.min(Math.max(r, Number(cal.unit.minRate)), Number(cal.unit.maxRate));
      };
      const cases = [
        ['weekday, no rule', nextWeekday(day(14), 3), 0, []],
        ['Saturday', nextWeekday(day(14), 6), 20, ['Pilot weekend']],
        ['season weekday', nextWeekday(seasonFrom, 2), 30, ['Pilot season']],
        ['season Friday', nextWeekday(seasonFrom, 5), 50, ['Pilot weekend', 'Pilot season']],
        ['busy Tuesday (67%)', busy, 15, ['Pilot busy']],
        ['tomorrow (last minute)', day(1), null, ['Pilot last minute']],
      ];
      const seen = [];
      for (const [name, date, pct, rules] of cases) {
        const n = by[date];
        if (!t.check(n, `${name}: ${date} missing`)) continue;
        const want = pct === null ? null : expect(pct);
        const priceOk = want === null || Number(n.recommended) === want;
        const named = rules.every((r) => n.explanation.includes(r));
        t.check(priceOk, `${name} ${date}: ₹${n.recommended}, expected ₹${want}`);
        t.check(
          named,
          `${name} ${date}: explanation "${n.explanation}" should name ${rules.join(' + ')}`,
        );
        seen.push(`${name} ₹${n.recommended}`);
        t.note(`${name} ${date}: "${n.explanation}"`);
      }
      t.saw(`base ₹${base}: ${seen.join(', ')}`);
    },
  );

  await scenario(
    11,
    'Manual override and price approval',
    'A manual price is previewed (nothing changes), then applied only with the previewed values; it shows as an override with history and can be removed; in Assisted mode a recommendation is approved explicitly; an apply with stale values is refused',
    async (t) => {
      const u = U('G-102');
      const dates = [day(50), day(51)];
      const action = { type: 'set_price', price: '5555', reason: 'Pilot test override' };
      const pv = await owner.post('/pricing/preview', { unitId: u.id, dates, action });
      t.check(pv.status === 200, `preview ${pv.status}`);
      const unchanged = (
        await owner.get(`/pricing/calendar?unitId=${u.id}&from=${dates[0]}&to=${day(52)}`)
      ).json.days;
      t.check(
        unchanged.every((x) => x.source !== 'manual_override'),
        'preview must not change prices',
      );
      const expected = pv.json.rows.map((r) => ({
        date: r.date,
        price: r.after.price,
        minStay: r.after.minStay,
      }));
      const stale = await owner.post('/pricing/apply', {
        unitId: u.id,
        dates,
        action,
        expected: expected.map((e) => ({ ...e, price: '1.00' })),
      });
      t.check(stale.status === 409, `apply with stale values returned ${stale.status}`);
      const ap = await owner.post('/pricing/apply', { unitId: u.id, dates, action, expected });
      t.check(ok(ap), `apply ${ap.status} ${errCode(ap)}`);
      const cal = (
        await owner.get(`/pricing/calendar?unitId=${u.id}&from=${dates[0]}&to=${day(52)}`)
      ).json.days;
      t.check(
        cal.every((x) => x.price === '5555.00' && x.source === 'manual_override'),
        'override not shown',
      );
      const hist = (await owner.get(`/pricing/history?unitId=${u.id}&date=${dates[0]}`)).json;
      t.note(`history: ${JSON.stringify(hist.items?.[0] ?? hist).slice(0, 300)}`);
      t.check((hist.items ?? hist).length >= 1, 'history should record the override');
      const clr = { type: 'clear_override' };
      const pv2 = await owner.post('/pricing/preview', { unitId: u.id, dates, action: clr });
      const ex2 = pv2.json.rows.map((r) => ({
        date: r.date,
        price: r.after.price,
        minStay: r.after.minStay,
      }));
      const cl = await owner.post('/pricing/apply', {
        unitId: u.id,
        dates,
        action: clr,
        expected: ex2,
      });
      t.check(ok(cl), `clear ${cl.status}`);
      await owner.patch(`/pricing/profiles/${u.id}`, { mode: 'assisted' });
      // An event rule makes the recommendation differ from the stored price for one night.
      const ev = await owner.post('/pricing/rules', {
        name: 'Pilot event night',
        scope: 'unit',
        unitId: u.id,
        ruleType: 'event',
        adjustmentType: 'percent',
        adjustmentValue: '25',
        startDate: day(55),
        endDate: day(55),
      });
      t.check(ev.status === 201, `event rule ${ev.status} ${errCode(ev)}`);
      const before = (
        await owner.get(`/pricing/calendar?unitId=${u.id}&from=${day(55)}&to=${day(56)}`)
      ).json.days[0];
      t.note(`before approval: price ₹${before.price}, recommended ₹${before.recommended}`);
      t.check(
        before.price !== before.recommended,
        'in Assisted mode the recommendation must not apply until approved',
      );
      const appr = { type: 'approve' };
      const pv3 = await owner.post('/pricing/preview', {
        unitId: u.id,
        dates: [day(55)],
        action: appr,
      });
      const ex3 = pv3.json.rows.map((r) => ({
        date: r.date,
        price: r.after.price,
        minStay: r.after.minStay,
      }));
      const ok3 = await owner.post('/pricing/apply', {
        unitId: u.id,
        dates: [day(55)],
        action: appr,
        expected: ex3,
      });
      t.check(ok(ok3), `approve ${ok3.status} ${errCode(ok3)}`);
      const d55 = (
        await owner.get(`/pricing/calendar?unitId=${u.id}&from=${day(55)}&to=${day(56)}`)
      ).json.days[0];
      t.note(
        `approved night: ${JSON.stringify({ price: d55.price, source: d55.source, recommended: d55.recommended })}`,
      );
      t.check(
        d55.price === before.recommended,
        `approved price ₹${d55.price}, expected the recommendation ₹${before.recommended}`,
      );
      t.saw(
        `preview changed nothing; stale apply ${stale.status}; override ₹5,555 applied, in history, removed; Assisted: ₹${before.price} kept until approval, then ₹${d55.price}`,
      );
    },
  );

  await scenario(
    12,
    'OTA commission, taxes, expense and profit',
    'Booking: room ₹9,000 + cleaning ₹500, GST 12% (₹1,140), Airbnb commission ₹1,350 → gross ₹10,640, you receive ₹9,290; a ₹1,000 expense in the same period; the report excludes the tax: net revenue ₹8,150, expenses ₹1,000, operating profit ₹7,150',
    async (t) => {
      // A clean workspace so the report holds only this booking and expense.
      const o = await newOwner('Pilot Finance Owner', 'Pilot Finance Check');
      await o.post('/properties/import', inventoryCsv());
      const u = (await o.get('/units')).json.items.find((x) => x.code === 'D-101');
      const ci = day(5);
      const b = await o.post('/bookings', {
        unitId: u.id,
        checkIn: ci,
        checkOut: addDays(ci, 3),
        adults: 2,
        guest: testGuest(),
        channelKey: 'airbnb',
        externalBookingId: 'HMFIN0001',
        financials: {
          roomRevenue: '9000.00',
          cleaningFee: '500.00',
          taxLines: [{ name: 'GST', ratePercent: '12' }],
          otaCommission: '1350.00',
          paymentFees: '0',
        },
      });
      const f = b.json?.financials ?? {};
      t.note(`booking financials: ${JSON.stringify(f)}`);
      t.check(f.taxAmount === '1140.00', `tax ₹${f.taxAmount}, expected ₹1,140 (12% of ₹9,500)`);
      t.check(f.grossAmount === '10640.00', `gross ₹${f.grossAmount}, expected ₹10,640`);
      t.check(f.netAmount === '9290.00', `you receive ₹${f.netAmount}, expected ₹9,290`);
      const e = await o.post('/expenses', {
        propertyId: u.propertyId,
        category: 'utilities',
        amount: '1000.00',
        expenseDate: addDays(ci, 1),
        vendor: 'Pilot test vendor',
      });
      t.check(e.status === 201, `expense ${e.status}`);
      const r = (await o.get(`/reports?from=${ci}&to=${addDays(ci, 2)}`)).json.totals;
      t.note(`report totals: ${JSON.stringify(r)}`);
      t.check(r.earnedRevenue === '9500.00', `earned revenue ₹${r.earnedRevenue}`);
      t.check(r.taxCollected === '1140.00', `tax collected ₹${r.taxCollected}`);
      t.check(r.netRevenue === '8150.00', `net revenue ₹${r.netRevenue}`);
      t.check(r.expenses === '1000.00', `expenses ₹${r.expenses}`);
      t.check(r.operatingProfit === '7150.00', `operating profit ₹${r.operatingProfit}`);
      t.saw(
        `gross ₹${f.grossAmount}, tax ₹${f.taxAmount}, you receive ₹${f.netAmount}; report net ₹${r.netRevenue} − expenses ₹${r.expenses} = profit ₹${r.operatingProfit}`,
      );
      ctx.financeOwner = o;
    },
  );

  await scenario(
    13,
    'Housekeeping task generation',
    'A confirmed booking creates one checkout clean on its check-out date; moving the stay moves the task; cancelling cancels it; a task can be started, completed and inspected',
    async (t) => {
      const u = U('D-102');
      const ci = day(80);
      const b = await owner.post('/bookings', {
        unitId: u.id,
        checkIn: ci,
        checkOut: addDays(ci, 2),
        guest: testGuest(),
      });
      const tasks = async () =>
        (
          await owner.get(
            `/housekeeping/tasks?from=${day(70)}&to=${day(92)}&unitId=${u.id}&status=all&overdue=false`,
          )
        ).json.items.filter((x) => x.bookingId === b.json.id);
      let ts = await tasks();
      t.check(
        ts.length === 1 && ts[0].dueDate === addDays(ci, 2) && ts[0].taskType === 'checkout_clean',
        `after create: ${JSON.stringify(ts.map((x) => [x.taskType, x.dueDate, x.status]))}`,
      );
      await owner.patch(`/bookings/${b.json.id}`, { checkIn: ci, checkOut: addDays(ci, 3) });
      ts = await tasks();
      t.check(
        ts.filter((x) => x.status !== 'cancelled').length === 1 &&
          ts.find((x) => x.status !== 'cancelled')?.dueDate === addDays(ci, 3),
        `after edit: ${JSON.stringify(ts.map((x) => [x.dueDate, x.status]))}`,
      );
      const live = ts.find((x) => x.status !== 'cancelled');
      const steps = [];
      for (const s of ['in_progress', 'completed', 'inspected']) {
        const r = await owner.post(`/housekeeping/tasks/${live.id}/status`, { status: s });
        steps.push(`${s} ${r.status}`);
        t.check(ok(r), `status ${s}: ${r.status} ${errCode(r)}`);
      }
      const b2 = await owner.post('/bookings', {
        unitId: u.id,
        checkIn: addDays(ci, 5),
        checkOut: addDays(ci, 7),
        guest: testGuest(),
      });
      await owner.post(`/bookings/${b2.json.id}/cancel`, { reason: 'Pilot test cancellation' });
      const t2 = (
        await owner.get(
          `/housekeeping/tasks?from=${day(70)}&to=${day(92)}&unitId=${u.id}&status=all&overdue=false`,
        )
      ).json.items.filter((x) => x.bookingId === b2.json.id);
      t.check(
        t2.every((x) => x.status === 'cancelled'),
        `after cancel: ${JSON.stringify(t2.map((x) => x.status))}`,
      );
      t.saw(
        `clean due ${addDays(ci, 2)} created, moved to ${live.dueDate}; ${steps.join(', ')}; cancelled booking's clean: ${t2.map((x) => x.status).join(',')}`,
      );
    },
  );

  await scenario(
    14,
    'Two independent customer tenants',
    'A second customer workspace sees none of the first workspace’s properties, bookings, prices or reports, and cannot open them by id',
    async (t) => {
      const other = await newOwner('Second Customer Owner', 'Second Customer Stays');
      await other.post('/properties/sample');
      const mine = (await owner.get('/bookings?view=all')).json.items;
      const theirs = (await other.get('/bookings?view=all')).json.items;
      const leak = theirs.filter((x) => mine.some((m) => m.id === x.id)).length;
      t.check(leak === 0, `${leak} of the pilot's bookings visible to the other customer`);
      const otherUnits = (await other.get('/units')).json.items;
      t.check(
        !otherUnits.some((x) => x.propertyId === U('D-101').propertyId),
        'pilot units visible',
      );
      const probes = [
        ['booking', await other.get(`/bookings/${mine[0].id}`)],
        ['property', await other.get(`/properties/${U('D-101').propertyId}`)],
        [
          'pricing',
          await other.get(`/pricing/calendar?unitId=${U('D-101').id}&from=${day(0)}&to=${day(7)}`),
        ],
        ['edit booking', await other.patch(`/bookings/${mine[0].id}`, { adults: 2 })],
      ];
      const seen = probes.map(([n, r]) => `${n} ${r.status}`);
      for (const [n, r] of probes)
        t.check(r.status === 404 || r.status === 403, `${n}: ${r.status}`);
      const rep = (await other.get(`/reports?from=${day(0)}&to=${day(90)}`)).json.totals;
      t.note(
        `other customer's report (their own demo data only): ${JSON.stringify({ net: rep.netRevenue, sold: rep.soldNights })}`,
      );
      t.saw(
        `other customer sees ${theirs.length} bookings of their own, 0 of the pilot's; by id: ${seen.join(', ')}`,
      );
    },
  );

  await scenario(
    15,
    'User role restrictions',
    'An invited Operations user can create bookings and run housekeeping but cannot see finance, change prices or manage the team; a Read-only user can view bookings but change nothing',
    async (t) => {
      if (!API_LOG || !existsSync(API_LOG)) {
        t.check(false, 'needs --api-log to read invitation links (development email)');
        return;
      }
      const join = async (role) => {
        const email = `pilot-${role}-${Date.now()}@example.test`;
        const inv = await owner.post('/invitations', { email, role });
        t.check(inv.status === 201, `invite ${role}: ${inv.status} ${errCode(inv)}`);
        let token;
        for (let i = 0; i < 20 && !token; i++) {
          const log = readFileSync(API_LOG, 'utf8');
          const line = log
            .split('\n')
            .reverse()
            .find((l) => l.includes(email) && l.includes('/invite/'));
          token = line?.match(/\/invite\/([A-Za-z0-9_-]+)/)?.[1];
          if (!token) await sleep(250);
        }
        const c = new Client(BASE, role);
        c.email = email;
        await c.post('/auth/sign-up/email', {
          name: `Pilot ${role}`,
          email,
          password: 'pilot-test-password-1',
        });
        const acc = await c.post('/invitations/accept', { token });
        t.check(ok(acc), `accept ${role}: ${acc.status} ${errCode(acc)}`);
        return c;
      };
      const ops = await join('operations');
      const ro = await join('read_only');
      const u = U('D-108');
      const ci = day(85);
      const checks = [
        [
          'operations creates a booking',
          await ops.post('/bookings', {
            unitId: u.id,
            checkIn: ci,
            checkOut: addDays(ci, 1),
            guest: testGuest(),
          }),
          201,
        ],
        [
          'operations lists housekeeping',
          await ops.get(`/housekeeping/tasks?from=${day(0)}&to=${day(30)}`),
          200,
        ],
        ['operations opens reports', await ops.get(`/reports?from=${day(0)}&to=${day(30)}`), 403],
        [
          'operations lists expenses',
          await ops.get(`/expenses?from=${day(-30)}&to=${day(0)}`),
          403,
        ],
        [
          'operations changes a price',
          await ops.post('/pricing/preview', {
            unitId: u.id,
            dates: [day(60)],
            action: { type: 'set_price', price: '9000' },
          }),
          403,
        ],
        [
          'operations invites someone',
          await ops.post('/invitations', { email: 'x@example.test', role: 'admin' }),
          403,
        ],
        ['read-only lists bookings', await ro.get('/bookings'), 200],
        [
          'read-only creates a booking',
          await ro.post('/bookings', {
            unitId: u.id,
            checkIn: addDays(ci, 2),
            checkOut: addDays(ci, 3),
            guest: testGuest(),
          }),
          403,
        ],
        ['read-only edits a unit', await ro.patch(`/units/${u.id}`, { baseRate: '1.00' }), 403],
        [
          'read-only erases a guest',
          await ro.post(`/guests/00000000-0000-4000-8000-000000000000/erase`),
          403,
        ],
      ];
      for (const [n, r, want] of checks)
        t.check(r.status === want, `${n}: ${r.status}, expected ${want}`);
      t.saw(checks.map(([n, r]) => `${n} ${r.status}`).join('; '));
    },
  );

  await scenario(
    16,
    'CSV export and backup restore',
    'Inventory, bookings report and pricing calendar export as CSV with the expected rows; a backup restores into a scratch database with every table’s row count matching',
    async (t) => {
      const inv = await owner.get('/properties/export');
      const invRows = inv.text.trim().split('\n').length - 1;
      t.check(
        inv.status === 200 && invRows === 11,
        `inventory export: ${inv.status}, ${invRows} rows`,
      );
      const re = await owner.get(`/reports/export?report=bookings&from=${day(0)}&to=${day(90)}`);
      const reRows = re.text.trim().split('\n').length - 1;
      t.check(re.status === 200 && reRows > 0, `bookings export: ${re.status}, ${reRows} rows`);
      const pc = await owner.get(
        `/pricing/calendar.csv?unitId=${U('G-201').id}&from=${day(0)}&to=${day(90)}`,
      );
      const pcRows = pc.text.trim().split('\n').length - 1;
      t.check(pc.status === 200 && pcRows === 90, `pricing export: ${pc.status}, ${pcRows} rows`);
      t.note(`inventory CSV header: ${inv.text.split('\n')[0].slice(0, 120)}…`);
      t.note(`bookings CSV header: ${re.text.split('\n')[0]}`);
      const formula = [inv.text, re.text, pc.text].some((s) => /(^|,)[=+@-][A-Za-z(]/m.test(s));
      t.check(!formula, 'exports must neutralise spreadsheet formulas');
      const exports = `inventory ${invRows} rows, bookings ${reRows} rows, pricing ${pcRows} rows`;
      if (!process.env.BACKUP_DATABASE_URL || !process.env.ADMIN_URL) {
        t.check(false, 'backup check needs BACKUP_DATABASE_URL and ADMIN_URL');
        t.saw(exports);
        return;
      }
      const dir = join(OUT, '.backups');
      const env = { ...process.env, BACKUP_DIR: dir, SOURCE_URL: process.env.BACKUP_DATABASE_URL };
      const b = execFileSync(join(ROOT, 'scripts/ops/backup.sh'), { env, encoding: 'utf8' });
      const dump = b.match(/backup written: (\S+)/)?.[1];
      let rc;
      const asUser = process.env.RESTORE_AS_USER;
      if (asUser) {
        // Peer authentication: run as that OS user, on a private copy it can read.
        const tmp = mkdtempSync(join(tmpdir(), 'pilot-restore-'));
        try {
          for (const f of [dump, `${dump}.sha256`]) copyFileSync(f, join(tmp, basename(f)));
          execFileSync('chown', ['-R', asUser, tmp]);
          chmodSync(tmp, 0o700);
          rc = execFileSync(
            'runuser',
            [
              '-u',
              asUser,
              '--',
              join(ROOT, 'scripts/ops/restore-check.sh'),
              join(tmp, basename(dump)),
            ],
            { env, encoding: 'utf8', cwd: tmp },
          );
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
      } else {
        rc = execFileSync(join(ROOT, 'scripts/ops/restore-check.sh'), [dump], {
          env,
          encoding: 'utf8',
        });
      }
      t.note(b.trim());
      t.note(rc.trim().replace(/\n/g, ' | '));
      t.check(
        /restore check passed/.test(rc) && /row counts match/.test(rc),
        'restore check did not pass',
      );
      t.saw(`${exports}; ${rc.match(/row counts[^\n]*/)?.[0] ?? 'no row-count line'}`);
    },
  );

  // ---------------------------------------------------------------- output
  mkdirSync(OUT, { recursive: true });
  const passed = results.filter((r) => r.pass).length;
  const json = {
    label: LABEL,
    base: BASE,
    ranAt: new Date().toISOString(),
    passed,
    total: results.length,
    results,
  };
  writeFileSync(join(OUT, `run-${LABEL}.json`), JSON.stringify(json, null, 2) + '\n');
  const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const md = [
    `# Pilot run ${LABEL}`,
    '',
    `${new Date().toISOString()} against ${BASE}: **${passed} of ${results.length} passed**.`,
    'Generated by `scripts/pilot/run-pilot.mjs`. Evidence lists what the API returned.',
    '',
    '| # | Scenario | Expected | Actual | Result | Evidence |',
    '| - | -------- | -------- | ------ | ------ | -------- |',
    ...results.map(
      (r) =>
        `| ${r.id} | ${cell(r.title)} | ${cell(r.expected)} | ${cell(r.actual || '—')}${r.failures.length ? `<br>**Failed:** ${cell(r.failures.join('; '))}` : ''} | ${r.pass ? 'Pass' : '**Fail**'} | ${cell(r.evidence.join('<br>') || '—')} |`,
    ),
    '',
  ].join('\n');
  writeFileSync(join(OUT, `run-${LABEL}.md`), md);
  console.log(`\n${passed} of ${results.length} passed. Results: ${join(OUT, `run-${LABEL}.md`)}`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
