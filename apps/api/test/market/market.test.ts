import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../../src/bookings/dates.js';
import { seedPlatform } from '../../src/db/seed.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';

/**
 * Prompt 10 acceptance (API): competitor listings, manual and CSV rates with preview,
 * per-date comparison with stale marking, the provider contract and permissions. Nothing
 * is fetched from the internet.
 */
const today = todayIn('Asia/Kolkata');
const day = (n: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!authConfigured)('market intelligence API', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;
  let propertyId: string;
  let unitId: string;
  const M = '/api/v1/market';

  beforeAll(async () => {
    h = await createHarness();
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Market Stays');
    const res = await owner.post('/api/v1/properties', {
      name: 'Bay View',
      city: 'Goa',
      units: [
        {
          code: 'B1',
          name: 'Flat B1',
          unitType: '1bhk',
          bedrooms: 1,
          bathrooms: 1,
          maxGuests: 3,
          baseRate: '4000',
          minRate: '3000',
          maxRate: '9000',
        },
      ],
    });
    expect(res.status).toBe(201);
    propertyId = res.body.id;
    unitId = res.body.units[0].id;
  });
  afterAll(async () => h?.close());

  let seaShell = '';
  it('adds competitor listings with validation and unique names per city', async () => {
    const badUrl = await owner.post(`${M}/competitors`, {
      name: 'Bad',
      city: 'Goa',
      publicUrl: 'javascript:alert(1)',
    });
    expect(badUrl.status).toBe(400);
    expect(badUrl.body.error.details[0].path).toBe('publicUrl');
    const halfLocation = await owner.post(`${M}/competitors`, {
      name: 'Bad',
      city: 'Goa',
      latitude: '15.5',
    });
    expect(halfLocation.status).toBe(400);
    expect(halfLocation.body.error.details[0].path).toBe('longitude');

    const ok = await owner.post(`${M}/competitors`, {
      name: 'Sea Shell',
      city: 'Goa',
      locality: 'Candolim',
      propertyType: 'homestay',
      bedrooms: 1,
      publicUrl: 'https://example.com/sea-shell',
      latitude: '15.5175',
      longitude: '73.7626',
      notes: 'Comparable 1BHK near the beach',
    });
    expect(ok.status).toBe(201);
    seaShell = ok.body.id;
    const dup = await owner.post(`${M}/competitors`, { name: 'sea shell', city: 'GOA' });
    expect(dup.status).toBe(409);
  });

  it('records manual rates for a night or a range, with source and capture time', async () => {
    const future = await owner.post(`${M}/competitors/${seaShell}/rates`, {
      from: day(10),
      nightlyRate: '5000',
      source: 'Phoned the host',
      capturedAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(future.status).toBe(400);
    const noSource = await owner.post(`${M}/competitors/${seaShell}/rates`, {
      from: day(10),
      nightlyRate: '5000',
      source: '',
    });
    expect(noSource.status).toBe(400);
    const notAmount = await owner.post(`${M}/competitors/${seaShell}/rates`, {
      from: day(10),
      nightlyRate: 'abc',
      source: 'Phoned the host',
    });
    expect(notAmount.status).toBe(400);
    expect(notAmount.body.error.details).toEqual([
      { path: 'nightlyRate', message: 'enter an amount, e.g. 4500' },
    ]);
    const r = await owner.post(`${M}/competitors/${seaShell}/rates`, {
      from: day(10),
      to: day(12),
      nightlyRate: '5000',
      minStay: 2,
      source: 'Phoned the host',
    });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ created: 3, duplicates: 0 });
  });

  const csv = () =>
    [
      'competitor_name,city,stay_date,nightly_rate,currency,captured_at,source,bedrooms',
      `Sea Shell,Goa,${day(10)},5600,INR,${today},Checked listing page by hand,1`,
      `Blue Door,Goa,${day(10)},4400,INR,${today},Checked listing page by hand,1`,
      `Old Fort,Goa,${day(10)},9000,INR,${day(-20)},Old spreadsheet,2`,
      `Dollar Inn,Goa,${day(10)},80,USD,${today},Travel agent quote,1`,
      `Hill Top,Pune,${day(10)},3000,INR,${today},Checked listing page by hand,1`,
    ].join('\n');

  it('previews a CSV import without saving anything', async () => {
    const before = await owner.get(`${M}/competitors?status=all`);
    const p = await owner.postCsv(`${M}/rates/import?dryRun=true`, csv());
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({
      ok: true,
      dryRun: true,
      rows: 5,
      ratesCreated: 5,
      duplicates: 0,
    });
    expect(p.body.newCompetitors.map((c: { name: string }) => c.name)).toEqual([
      'Blue Door',
      'Old Fort',
      'Dollar Inn',
      'Hill Top',
    ]);
    const w = p.body.warnings.join(' ');
    expect(w).toContain('No property of yours is in Pune');
    expect(w).toContain('1 row is in a currency different');
    expect(w).toContain('1 row was captured more than 7 days ago');
    expect(p.body.sample[0]).toMatchObject({
      name: 'Sea Shell',
      source: 'Checked listing page by hand',
    });
    const after = await owner.get(`${M}/competitors?status=all`);
    expect(after.body.items).toHaveLength(before.body.items.length);
  });

  it('shows validation errors for the whole file', async () => {
    const r = await owner.postCsv(
      `${M}/rates/import?dryRun=true`,
      'competitor_name,city,stay_date,nightly_rate,currency\nA,Goa,2027-13-01,10,RUPEE\n',
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.ok).toBe(false);
    expect(r.body.issues.map((i: { column: string }) => i.column)).toEqual([
      'stay_date',
      'currency',
    ]);
  });

  it('imports the CSV with provenance; re-importing is a no-op', async () => {
    const r = await owner.postCsv(`${M}/rates/import`, csv());
    expect(r.body).toMatchObject({ ok: true, dryRun: false, ratesCreated: 5 });
    const again = await owner.postCsv(`${M}/rates/import`, csv());
    expect(again.body).toMatchObject({ ok: true, ratesCreated: 0, duplicates: 5 });
    const rows = await h.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from competitor_rates
          where tenant_id = ${tenantId} and import_batch_id is not null
            and source = 'Checked listing page by hand'`,
    );
    expect(rows.rows[0]!.n).toBe(3);
    const audit = await h.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_logs where tenant_id = ${tenantId} and action = 'market.rates_imported'`,
    );
    expect(audit.rows[0]!.n).toBe(2);
  });

  it('lists competitors with last capture time and stale marking', async () => {
    const r = await owner.get(`${M}/competitors`);
    const byName = Object.fromEntries(
      r.body.items.map((c: { name: string }) => [c.name, c]),
    ) as Record<string, { stale: boolean; lastCapturedAt: string; rates: number }>;
    expect(byName['Sea Shell']!.stale).toBe(false);
    expect(byName['Sea Shell']!.rates).toBe(4);
    expect(byName['Old Fort']!.stale).toBe(true);
    expect(byName['Old Fort']!.lastCapturedAt).toBeTruthy();
    expect(r.body.propertyCities).toEqual(['Goa']);

    const detail = await owner.get(`${M}/competitors/${seaShell}`);
    const night = detail.body.rates.filter((x: { stayDate: string }) => x.stayDate === day(10));
    expect(
      night.map((x: { nightlyRate: string; latest: boolean }) => [x.nightlyRate, x.latest]),
    ).toEqual([
      ['5000.00', true], // typed in just now: newer than the CSV row captured at midnight
      ['5600.00', false],
    ]);
  });

  it('compares by date: low, median, high, stale count, your price; other currencies excluded', async () => {
    const r = await owner.get(
      `${M}/comparison?propertyId=${propertyId}&unitId=${unitId}&from=${day(9)}&to=${day(13)}`,
    );
    expect(r.status).toBe(200);
    expect(r.body.liveMarketData).toBe(false);
    expect(r.body.summary).toMatchObject({
      competitors: 4,
      otherCurrencyExcluded: 1,
      stale: false,
    });
    const d10 = r.body.days.find((d: { date: string }) => d.date === day(10));
    // Latest per listing: Sea Shell 5000 (manual, newest), Blue Door 4400, Old Fort 9000 (stale).
    expect(d10).toMatchObject({
      count: 3,
      staleCount: 1,
      low: '4400.00',
      median: '5000.00',
      high: '9000.00',
      freshMedian: '4700.00',
      yourPrice: '4000.00',
    });
    expect(d10.rates[seaShell]).toMatchObject({
      rate: '5000.00',
      stale: false,
      source: 'Phoned the host',
    });
    const d11 = r.body.days.find((d: { date: string }) => d.date === day(11));
    expect(d11).toMatchObject({ count: 1, median: '5000.00' });
    const d9 = r.body.days.find((d: { date: string }) => d.date === day(9));
    expect(d9).toMatchObject({ count: 0, median: null });

    const twoBed = await owner.get(
      `${M}/comparison?propertyId=${propertyId}&from=${day(9)}&to=${day(13)}&bedrooms=2`,
    );
    expect(twoBed.body.summary.competitors).toBe(1);
  });

  it('uses only fresh rates in pricing, and leaves switched-off listings out', async () => {
    const rule = await owner.post('/api/v1/pricing/rules', {
      name: 'Market',
      scope: 'tenant',
      ruleType: 'competitor',
      adjustmentType: 'percent',
      adjustmentValue: '20',
      conditions: { weightPercent: 100, minSamples: 2 },
    });
    expect(rule.status).toBe(201);
    await owner.patch(`/api/v1/pricing/profiles/${unitId}`, { useCompetitorRates: true });
    const cal = (n: number) =>
      owner
        .get(`/api/v1/pricing/calendar?unitId=${unitId}&from=${day(n)}&to=${day(n + 1)}`)
        .then((x) => x.body.days[0]);
    // Fresh median of 5000 and 4400 = 4700 → +17.5 % at full weight (stale ₹9,000 ignored).
    expect((await cal(10)).recommended).toBe('4700.00');
    // Only one listing on day 11: the rule needs two.
    expect((await cal(11)).skipped[0].reason).toBe('1 recent competitor rate; this rule needs 2');

    const blue = (await owner.get(`${M}/competitors`)).body.items.find(
      (c: { name: string }) => c.name === 'Blue Door',
    );
    expect((await owner.patch(`${M}/competitors/${blue.id}`, { isActive: false })).status).toBe(
      200,
    );
    expect((await cal(10)).recommended).toBe('4000.00');
    const cmp = await owner.get(
      `${M}/comparison?propertyId=${propertyId}&from=${day(10)}&to=${day(11)}`,
    );
    expect(cmp.body.days[0].count).toBe(2);
  });

  it('exposes the provider contract with nothing connected', async () => {
    const r = await owner.get(`${M}/providers`);
    expect(r.body).toEqual({ providers: [], connected: [], liveMarketData: false });
    const t = await owner.get(`${M}/rates/template`);
    expect(t.text).toContain(
      'competitor_name,city,stay_date,nightly_rate,currency,min_stay,captured_at,source',
    );
  });

  it('lets operations staff read but not write, and isolates tenants', async () => {
    const ops = await memberWithRole(h, owner, 'operations');
    expect((await ops.get(`${M}/competitors`)).status).toBe(200);
    expect((await ops.post(`${M}/competitors`, { name: 'X', city: 'Goa' })).status).toBe(403);
    expect((await ops.postCsv(`${M}/rates/import`, csv())).status).toBe(403);

    const other = await new Client(h).signUp();
    await other.createWorkspace('Other Market');
    expect((await other.get(`${M}/competitors/${seaShell}`)).status).toBe(404);
    expect(
      (await other.get(`${M}/comparison?propertyId=${propertyId}&from=${day(0)}&to=${day(5)}`))
        .status,
    ).toBe(404);
    expect((await other.get(`${M}/competitors?status=all`)).body.items).toHaveLength(0);
  });
});
