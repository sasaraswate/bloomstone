import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../../src/bookings/dates.js';
import { seedPlatform } from '../../src/db/seed.js';
import { isoWeekday } from '../../src/pricing/engine.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';

/**
 * Prompt 9 acceptance (API): price calendar, rules, previewed changes, manual overrides,
 * restrictions, competitor CSV, audit trail and permissions. No channel is contacted.
 */
const today = todayIn('Asia/Kolkata');
const day = (n: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** First offset ≥ start whose night falls on ISO weekday `wd`. */
const nextWeekday = (wd: number, start = 7) => {
  let n = start;
  while (isoWeekday(day(n)) !== wd) n++;
  return n;
};

interface Day {
  date: string;
  price: string;
  source: string;
  recommended: string;
  explanation: string;
  minStay: number;
  minStaySource: string;
  occupancyPercent: number | null;
  override: { price: string } | null;
  overrideExpired: boolean;
  appliedRuleIds: string[];
  steps: { name: string; label: string }[];
  competitor: { median: string | null; samples: number } | null;
}

describe.skipIf(!authConfigured)('dynamic pricing API', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;
  const unit: string[] = [];
  const P = '/api/v1/pricing';

  beforeAll(async () => {
    h = await createHarness();
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Pricing Stays');
    const res = await owner.post('/api/v1/properties', {
      name: 'Palm Court',
      city: 'Goa',
      units: ['P1', 'P2', 'P3', 'P4'].map((code) => ({
        code,
        name: `Flat ${code}`,
        unitType: '1bhk',
        bedrooms: 1,
        bathrooms: 1,
        maxGuests: 3,
        baseRate: '4000',
        minRate: '3000',
        maxRate: '9000',
      })),
    });
    expect(res.status).toBe(201);
    unit.push(...res.body.units.map((u: { id: string }) => u.id));
  });
  afterAll(async () => h?.close());

  const calendar = async (unitId: string, from: number, to: number) => {
    const r = await owner.get(`${P}/calendar?unitId=${unitId}&from=${day(from)}&to=${day(to)}`);
    expect(r.status).toBe(200);
    return r.body as {
      days: Day[];
      unit: { profile: { mode: string } };
      dataSources: { liveMarketData: boolean; competitor: { listings: number } };
    };
  };
  const dayOf = async (unitId: string, n: number) => (await calendar(unitId, n, n + 1)).days[0]!;
  const rule = (body: Record<string, unknown>) =>
    owner.post(`${P}/rules`, { scope: 'tenant', adjustmentType: 'percent', ...body });
  const preview = (unitId: string, dates: string[], action: object) =>
    owner.post(`${P}/preview`, { unitId, dates, action });
  const previewAndApply = async (unitId: string, dates: string[], action: object) => {
    const p = await preview(unitId, dates, action);
    expect(p.status).toBe(200);
    const a = await owner.post(`${P}/apply`, { unitId, dates, action, expected: p.body.expected });
    expect(a.status).toBe(200);
    return { preview: p.body, apply: a.body };
  };

  it('starts in manual mode at the base price and claims no live market data', async () => {
    const c = await calendar(unit[0]!, 0, 90);
    expect(c.days).toHaveLength(90);
    expect(c.unit.profile.mode).toBe('manual');
    expect(c.dataSources.liveMarketData).toBe(false);
    expect(c.dataSources.competitor.listings).toBe(0);
    expect(c.days.every((d) => d.price === '4000.00' && d.recommended === '4000.00')).toBe(true);
    expect(c.days[5]!.explanation).toBe('Base ₹4,000: no pricing rule applies to this night');
  });

  it('validates rules', async () => {
    const r1 = await rule({
      name: 'Bad weekend',
      ruleType: 'weekday_weekend',
      adjustmentValue: '20',
      conditions: {},
    });
    expect(r1.status).toBe(400);
    const r2 = await rule({
      name: 'Bad',
      ruleType: 'min_stay',
      adjustmentValue: '20',
      conditions: { minNights: 2 },
    });
    expect(r2.status).toBe(400);
    const r3 = await rule({
      name: 'Event without dates',
      ruleType: 'event',
      adjustmentValue: '10',
    });
    expect(r3.status).toBe(400);
    const r4 = await rule({
      name: 'Too much',
      ruleType: 'weekday_weekend',
      adjustmentValue: '900',
      conditions: { weekdays: [5] },
    });
    expect(r4.status).toBe(400);
  });

  let weekendRule = '';
  it('recommends weekend and occupancy uplifts additively, with an explanation', async () => {
    const w = await rule({
      name: 'Weekend',
      ruleType: 'weekday_weekend',
      adjustmentValue: '20',
      conditions: { weekdays: [5, 6] },
    });
    expect(w.status).toBe(201);
    weekendRule = w.body.id;
    const occ = await rule({
      name: 'Busy',
      ruleType: 'occupancy',
      adjustmentValue: '15',
      conditions: { minPercent: 70, maxPercent: 100 },
    });
    expect(occ.status).toBe(201);

    const fri = nextWeekday(5);
    const mon = nextWeekday(1);
    expect((await dayOf(unit[0]!, fri)).recommended).toBe('4800.00');
    expect((await dayOf(unit[0]!, mon)).recommended).toBe('4000.00');

    // Three of four units booked on Friday → 75 % occupancy → +15 % on the fourth.
    for (const u of unit.slice(1)) {
      const b = await owner.post('/api/v1/bookings', {
        unitId: u,
        checkIn: day(fri),
        checkOut: day(fri + 1),
        adults: 2,
        guest: { fullName: 'Pricing Guest' },
      });
      expect(b.status).toBe(201);
    }
    const d = await dayOf(unit[0]!, fri);
    expect(d.occupancyPercent).toBe(75);
    expect(d.recommended).toBe('5400.00');
    expect(d.explanation).toBe('Base ₹4,000 · Weekend +20% · Busy +15% → ₹5,400');
    // Manual mode: the stored price stays authoritative.
    expect(d.price).toBe('4000.00');
  });

  it('refuses automated mode (no rate-update connector) and approval in manual mode', async () => {
    const auto = await owner.patch(`${P}/profiles/${unit[0]}`, { mode: 'automated' });
    expect(auto.status).toBe(409);
    const p = await preview(unit[0]!, [day(nextWeekday(5))], { type: 'approve' });
    expect(p.status).toBe(409);
    const ok = await owner.patch(`${P}/profiles/${unit[0]}`, { mode: 'assisted' });
    expect(ok.status).toBe(200);
    expect(ok.body.profile.mode).toBe('assisted');
  });

  it('previews then applies approvals, logging the snapshot, rules and explanation', async () => {
    const fri = nextWeekday(5);
    const dates = [day(fri), day(fri + 1), day(fri + 2)];
    const { preview: p, apply } = await previewAndApply(unit[0]!, dates, { type: 'approve' });
    expect(p.rows.map((r: { after: { price: string } }) => r.after.price)).toEqual([
      '5400.00',
      '4800.00',
      '4000.00',
    ]);
    expect(apply.applied).toBe(3);
    const d = await dayOf(unit[0]!, fri);
    expect(d.price).toBe('5400.00');
    expect(d.source).toBe('recommendation');
    const hist = await owner.get(`${P}/history?unitId=${unit[0]}&date=${day(fri)}`);
    expect(hist.status).toBe(200);
    const log = hist.body.items[0];
    expect(log.action).toBe('approved');
    expect(log.previousPrice).toBe('4000.00');
    expect(log.resultPrice).toBe('5400.00');
    expect(log.appliedRuleIds).toContain(weekendRule);
    expect(log.explanation).toContain('Weekend +20%');
    expect(log.inputSnapshot.occupancyPercent).toBe(75);
    expect(log.inputSnapshot.rules.length).toBeGreaterThanOrEqual(2);
    const audit = await h.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_logs where tenant_id = ${tenantId} and action = 'pricing.approve'`,
    );
    expect(audit.rows[0]!.n).toBe(1);
  });

  it('refuses to apply when the result no longer matches the preview', async () => {
    const fri = nextWeekday(5, 21);
    const dates = [day(fri)];
    const p = await preview(unit[0]!, dates, { type: 'approve' });
    expect(p.body.expected[0].price).toBe('4800.00');
    await owner.patch(`${P}/rules/${weekendRule}`, { adjustmentValue: '25' });
    const a = await owner.post(`${P}/apply`, {
      unitId: unit[0],
      dates,
      action: { type: 'approve' },
      expected: p.body.expected,
    });
    expect(a.status).toBe(409);
    expect((await dayOf(unit[0]!, fri)).price).toBe('4000.00');
    await owner.patch(`${P}/rules/${weekendRule}`, { adjustmentValue: '20' });
  });

  it('keeps manual overrides within min/max, until removed or expired', async () => {
    const n = nextWeekday(2);
    const tooHigh = await preview(unit[0]!, [day(n)], { type: 'set_price', price: '9500' });
    expect(tooHigh.status).toBe(400);
    await previewAndApply(unit[0]!, [day(n), day(n + 1)], {
      type: 'set_price',
      price: '6200',
      reason: 'Wedding group',
    });
    let d = await dayOf(unit[0]!, n);
    expect(d.price).toBe('6200.00');
    expect(d.source).toBe('manual_override');
    expect(d.override?.price).toBe('6200.00');

    // Approving recommendations leaves the override alone.
    const p = await preview(unit[0]!, [day(n)], { type: 'approve' });
    expect(p.body.rows[0].status).toBe('skipped');
    expect(p.body.rows[0].note).toBe('manual override kept');

    // Removing it returns the night to base.
    await previewAndApply(unit[0]!, [day(n)], { type: 'clear_override' });
    d = await dayOf(unit[0]!, n);
    expect(d.price).toBe('4000.00');
    expect(d.source).toBe('base');

    // An expired override no longer applies (falls back to base).
    await h.owner.db.execute(
      sql`update daily_prices set override_expires_at = now() - interval '1 minute'
          where tenant_id = ${tenantId} and unit_id = ${unit[0]} and date = ${day(n + 1)}`,
    );
    d = await dayOf(unit[0]!, n + 1);
    expect(d.price).toBe('4000.00');
    expect(d.overrideExpired).toBe(true);
    const hist = await owner.get(`${P}/history?unitId=${unit[0]}&date=${day(n)}`);
    expect(hist.body.items.map((i: { action: string }) => i.action)).toEqual([
      'overridden',
      'overridden',
    ]);
    expect(hist.body.items[1].explanation).toContain('Wedding group');
  });

  it('applies min-stay and gap-night restrictions separately from price', async () => {
    const r = await rule({
      name: 'Weekend 2 nights',
      ruleType: 'min_stay',
      adjustmentType: 'restriction',
      conditions: { minNights: 2, weekdays: [5, 6] },
    });
    expect(r.status).toBe(201);
    const fri = nextWeekday(5, 35);
    let d = await dayOf(unit[1]!, fri);
    expect(d.minStay).toBe(2);
    expect(d.minStaySource).toBe('rule');
    expect(d.recommended).toBe('4800.00');

    await previewAndApply(unit[1]!, [day(fri)], { type: 'min_stay', minNights: 3 });
    d = await dayOf(unit[1]!, fri);
    expect(d.minStay).toBe(3);
    expect(d.minStaySource).toBe('manual');
    const q = await owner.get(
      `${P}/quote?unitId=${unit[1]}&checkIn=${day(fri)}&checkOut=${day(fri + 1)}`,
    );
    expect(q.status).toBe(200);
    expect(q.body.total).toBe('4000.00');
    expect(q.body.warnings[0]).toContain('Minimum stay');
  });

  it('imports competitor rates by CSV and uses them only when enabled and fresh', async () => {
    const bad = await owner.postCsv(
      `${P}/competitor-rates`,
      'competitor_name,city,stay_date,nightly_rate\nX,Goa,2027-02-30,abc\n',
    );
    expect(bad.status).toBe(200);
    expect(bad.body.ok).toBe(false);
    expect(bad.body.issues.map((i: { column: string }) => i.column)).toEqual([
      'stay_date',
      'nightly_rate',
    ]);

    const n = nextWeekday(3, 42);
    const csv = [
      'competitor_name,city,stay_date,nightly_rate,captured_on',
      `Sea Shell,Goa,${day(n)},5000,${today}`,
      `Blue Door,Goa,${day(n)},"5,400",${today}`,
      `Hill Top,Pune,${day(n)},9000,${today}`,
    ].join('\n');
    const ok = await owner.postCsv(`${P}/competitor-rates`, csv);
    expect(ok.body).toMatchObject({ ok: true, rows: 3, competitorsCreated: 3, ratesCreated: 3 });
    const again = await owner.postCsv(`${P}/competitor-rates`, csv);
    expect(again.body).toMatchObject({ ok: true, ratesCreated: 0, duplicates: 3 });

    const comp = await rule({
      name: 'Market',
      ruleType: 'competitor',
      adjustmentValue: '15',
      conditions: { weightPercent: 50 },
    });
    expect(comp.status).toBe(201);
    let d = await dayOf(unit[2]!, n);
    expect(d.competitor).toMatchObject({ median: '5200.00', samples: 2 });
    expect(d.recommended).toBe('4000.00'); // competitor rates are off for this unit
    await owner.patch(`${P}/profiles/${unit[2]}`, { useCompetitorRates: true });
    d = await dayOf(unit[2]!, n);
    // Halfway to the ₹5,200 median = +15 % (also the cap) → ₹4,600.
    expect(d.recommended).toBe('4600.00');
    expect(d.steps.map((s) => s.name)).toContain('Market');

    const summary = await owner.get(`${P}/competitor-rates/summary`);
    expect(summary.body.liveMarketData).toBe(false);
    expect(summary.body.items).toHaveLength(3);
  });

  it('exports the price calendar as CSV', async () => {
    const r = await owner.get(`${P}/calendar.csv?unitId=${unit[0]}&from=${day(0)}&to=${day(90)}`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    const lines = r.text.trim().split('\r\n');
    expect(lines).toHaveLength(91);
    expect(lines[0]).toContain('date,weekday,price,price_source,recommended');
  });

  it('loads the demo pricing data once', async () => {
    const first = await owner.post(`${P}/sample`);
    expect(first.status).toBe(201);
    expect(first.body.rulesCreated).toBeGreaterThan(5);
    const second = await owner.post(`${P}/sample`);
    expect(second.body.rulesCreated).toBe(0);
    const rules = await owner.get(`${P}/rules`);
    expect(
      rules.body.items.find((r: { name: string }) => r.name.startsWith('Local festival')),
    ).toBeTruthy();
  });

  it('lets operations staff read prices but not change them, and isolates tenants', async () => {
    const staff = await memberWithRole(h, owner, 'operations');
    const read = await staff.get(`${P}/calendar?unitId=${unit[0]}&from=${day(0)}&to=${day(7)}`);
    expect(read.status).toBe(200);
    expect((await staff.post(`${P}/rules`, { name: 'x' })).status).toBe(403);
    expect(
      (
        await staff.post(`${P}/preview`, {
          unitId: unit[0],
          dates: [day(1)],
          action: { type: 'approve' },
        })
      ).status,
    ).toBe(403);
    expect((await staff.patch(`${P}/profiles/${unit[0]}`, { mode: 'manual' })).status).toBe(403);

    const other = await new Client(h).signUp();
    await other.createWorkspace('Other Stays');
    const r = await other.get(`${P}/calendar?unitId=${unit[0]}&from=${day(0)}&to=${day(7)}`);
    expect(r.status).toBe(404);
    expect((await other.get(`${P}/rules`)).body.items).toHaveLength(0);
  });
});
