import { describe, expect, it } from 'vitest';
import {
  calculatePrice,
  compareRules,
  effectivePrice,
  formatPaise,
  gapLengths,
  median,
  roundTo,
  type EngineRule,
  type PriceInput,
} from '../../src/pricing/engine.js';

/** Fixed dates so tests never depend on the clock. 2027-03-05 is a Friday. */
const TODAY = '2027-03-01'; // Monday
const rupees = (n: number) => BigInt(n) * 100n;
let seq = 0;
const rule = (r: Partial<EngineRule> & Pick<EngineRule, 'ruleType'>): EngineRule => ({
  id: `00000000-0000-0000-0000-${String(++seq).padStart(12, '0')}`,
  name: r.ruleType,
  scope: 'tenant',
  priority: 100,
  adjustmentType: 'percent',
  adjustmentValue: '0',
  conditions: {},
  startDate: null,
  endDate: null,
  isActive: true,
  ...r,
});
const input = (over: Partial<PriceInput> = {}): PriceInput => ({
  date: '2027-03-03',
  today: TODAY,
  basePaise: rupees(4000),
  minPaise: rupees(2500),
  maxPaise: rupees(8000),
  roundingPaise: rupees(50),
  rules: [],
  occupancyPercent: 40,
  unitsLeft: 6,
  competitor: null,
  useCompetitorRates: false,
  baseMinStay: 1,
  gapNights: null,
  ...over,
});
const price = (i: Partial<PriceInput>) => calculatePrice(input(i)).pricePaise / 100n;

const weekend = rule({
  ruleType: 'weekday_weekend',
  name: 'Weekend',
  adjustmentValue: '20',
  conditions: { weekdays: [5, 6] },
});

describe('pricing engine', () => {
  it('missing data: no rules → base price, explained', () => {
    const r = calculatePrice(input());
    expect(r.pricePaise).toBe(rupees(4000));
    expect(r.steps).toEqual([]);
    expect(r.explanation).toBe('Base ₹4,000: no pricing rule applies to this night');
  });

  it('weekends: Friday and Saturday nights only', () => {
    expect(price({ date: '2027-03-04', rules: [weekend] })).toBe(4000n); // Thursday
    expect(price({ date: '2027-03-05', rules: [weekend] })).toBe(4800n); // Friday
    expect(price({ date: '2027-03-06', rules: [weekend] })).toBe(4800n); // Saturday
    expect(price({ date: '2027-03-07', rules: [weekend] })).toBe(4000n); // Sunday
  });

  it('occupancy bands: the matching band applies; missing occupancy skips the rule', () => {
    const bands = [
      rule({
        ruleType: 'occupancy',
        name: 'Low demand',
        adjustmentValue: '-10',
        conditions: { minPercent: 0, maxPercent: 39 },
      }),
      rule({
        ruleType: 'occupancy',
        name: 'Normal',
        adjustmentValue: '0',
        conditions: { minPercent: 40, maxPercent: 69 },
      }),
      rule({
        ruleType: 'occupancy',
        name: 'High demand',
        adjustmentValue: '15',
        conditions: { minPercent: 70, maxPercent: 100 },
      }),
    ];
    expect(price({ rules: bands, occupancyPercent: 20 })).toBe(3600n);
    expect(price({ rules: bands, occupancyPercent: 55 })).toBe(4000n);
    expect(price({ rules: bands, occupancyPercent: 70 })).toBe(4600n);
    expect(price({ rules: bands, occupancyPercent: 100 })).toBe(4600n);
    const r = calculatePrice(input({ rules: bands, occupancyPercent: null }));
    expect(r.pricePaise).toBe(rupees(4000));
    expect(r.skipped.map((s) => s.reason)).toEqual([
      'no occupancy data',
      'no occupancy data',
      'no occupancy data',
    ]);
  });

  it('lead time: last-minute and early-bird windows by days before arrival', () => {
    const rules = [
      rule({
        ruleType: 'lead_time',
        name: 'Last minute',
        adjustmentValue: '-15',
        conditions: { maxDays: 3 },
      }),
      rule({
        ruleType: 'lead_time',
        name: 'Early bird',
        adjustmentValue: '5',
        conditions: { minDays: 60 },
      }),
    ];
    expect(price({ date: '2027-03-01', rules })).toBe(3400n); // today
    expect(price({ date: '2027-03-04', rules })).toBe(3400n); // 3 days ahead
    expect(price({ date: '2027-03-05', rules })).toBe(4000n); // 4 days ahead
    expect(price({ date: '2027-04-30', rules })).toBe(4200n); // 60 days ahead
  });

  it('events and custom ranges apply only inside their dates; season wraps the new year', () => {
    const diwali = rule({
      ruleType: 'event',
      name: 'Local festival',
      adjustmentValue: '30',
      startDate: '2027-03-10',
      endDate: '2027-03-12',
    });
    expect(price({ date: '2027-03-09', rules: [diwali] })).toBe(4000n);
    expect(price({ date: '2027-03-10', rules: [diwali] })).toBe(5200n);
    expect(price({ date: '2027-03-12', rules: [diwali] })).toBe(5200n);
    expect(price({ date: '2027-03-13', rules: [diwali] })).toBe(4000n);
    const peak = rule({
      ruleType: 'season',
      name: 'Peak',
      adjustmentValue: '25',
      conditions: { from: '12-15', to: '01-05' },
    });
    expect(price({ date: '2027-12-31', today: '2027-12-01', rules: [peak] })).toBe(5000n);
    expect(price({ date: '2028-01-05', today: '2027-12-01', rules: [peak] })).toBe(5000n);
    expect(price({ date: '2028-01-06', today: '2027-12-01', rules: [peak] })).toBe(4000n);
  });

  it('categories add percentages (no compounding) and fixed amounts', () => {
    const lastMinute = rule({
      ruleType: 'lead_time',
      name: 'Last minute',
      adjustmentValue: '-10',
      conditions: { maxDays: 7 },
    });
    const cleaning = rule({
      ruleType: 'event',
      name: 'Fair',
      adjustmentType: 'fixed',
      adjustmentValue: '350',
      startDate: '2027-03-05',
      endDate: '2027-03-05',
    });
    const r = calculatePrice(input({ date: '2027-03-05', rules: [weekend, lastMinute, cleaning] }));
    // 4000 × (1 + 0.20 − 0.10) + 350 = 4750
    expect(r.pricePaise).toBe(rupees(4750));
    // Steps follow the fixed category order: weekday/weekend, season, date range, event, …
    expect(r.explanation).toBe(
      'Base ₹4,000 · Weekend +20% · Fair +₹350 · Last minute −10% → ₹4,750',
    );
    expect(r.appliedRuleIds).toEqual([weekend.id, cleaning.id, lastMinute.id]);
  });

  it('only one rule per category: priority, then scope, then id', () => {
    const tenantWide = rule({
      ruleType: 'weekday_weekend',
      name: 'Workspace weekend',
      adjustmentValue: '10',
      conditions: { weekdays: [5] },
    });
    const unitLevel = rule({
      ruleType: 'weekday_weekend',
      scope: 'unit',
      name: 'Unit weekend',
      adjustmentValue: '30',
      conditions: { weekdays: [5] },
    });
    const urgent = rule({
      ruleType: 'weekday_weekend',
      priority: 200,
      name: 'Priority weekend',
      adjustmentValue: '5',
      conditions: { weekdays: [5] },
    });
    const fri = '2027-03-05';
    expect(price({ date: fri, rules: [tenantWide, unitLevel] })).toBe(5200n); // unit beats workspace
    const r = calculatePrice(input({ date: fri, rules: [tenantWide, unitLevel, urgent] }));
    expect(r.pricePaise).toBe(rupees(4200)); // priority 200 wins; nothing stacks
    expect(r.skipped.map((s) => s.name)).toEqual(['Unit weekend', 'Workspace weekend']);
    expect([unitLevel, urgent, tenantWide].sort(compareRules).map((x) => x.name)).toEqual([
      'Priority weekend',
      'Unit weekend',
      'Workspace weekend',
    ]);
  });

  it('a set price wins over all percentage adjustments', () => {
    const nye = rule({
      ruleType: 'event',
      name: 'New Year',
      adjustmentType: 'set_price',
      adjustmentValue: '7500',
      startDate: '2027-03-05',
      endDate: '2027-03-05',
    });
    const r = calculatePrice(input({ date: '2027-03-05', rules: [weekend, nye] }));
    expect(r.pricePaise).toBe(rupees(7500));
    expect(r.skipped).toEqual([
      { ruleId: weekend.id, name: 'Weekend', reason: '"New Year" sets the price for this night' },
    ]);
  });

  it('min/max bounds: recommendations are clamped and the explanation says so', () => {
    const surge = rule({
      ruleType: 'event',
      name: 'Surge',
      adjustmentValue: '150',
      startDate: '2027-03-03',
      endDate: '2027-03-03',
    });
    const slump = rule({
      ruleType: 'event',
      name: 'Slump',
      adjustmentValue: '-70',
      startDate: '2027-03-03',
      endDate: '2027-03-03',
    });
    const hi = calculatePrice(input({ rules: [surge] }));
    expect(hi).toMatchObject({ pricePaise: rupees(8000), bounded: 'max', rawPaise: rupees(10000) });
    expect(hi.explanation).toMatch(/capped at the maximum price ₹8,000$/);
    const lo = calculatePrice(input({ rules: [slump] }));
    expect(lo).toMatchObject({ pricePaise: rupees(2500), bounded: 'min' });
    expect(
      price({
        rules: [
          rule({
            ruleType: 'event',
            adjustmentValue: '-200',
            startDate: '2027-03-03',
            endDate: '2027-03-03',
          }),
        ],
      }),
    ).toBe(2500n);
    expect(
      price({
        rules: [
          rule({
            ruleType: 'event',
            adjustmentType: 'set_price',
            adjustmentValue: '99999',
            startDate: '2027-03-03',
            endDate: '2027-03-03',
          }),
        ],
      }),
    ).toBe(8000n);
  });

  it('rounds half up to the increment before clamping', () => {
    const odd = rule({
      ruleType: 'weekday_weekend',
      adjustmentValue: '3.3',
      conditions: { weekdays: [3] },
    });
    const r = calculatePrice(input({ rules: [odd] })); // 4132 → 4150
    expect(r.rawPaise).toBe(rupees(4132));
    expect(r.pricePaise).toBe(rupees(4150));
    expect(roundTo(rupees(4125), rupees(50))).toBe(rupees(4150));
    expect(roundTo(rupees(4124), rupees(50))).toBe(rupees(4100));
  });

  it('competitor rates: pulled part-way towards the market, capped, skipped when missing or stale', () => {
    const comp = rule({
      ruleType: 'competitor',
      name: 'Market',
      adjustmentValue: '20',
      conditions: { weightPercent: 50, offsetPercent: 0, maxAgeDays: 7 },
    });
    const obs = (rupeeList: number[], ageDays = 2) => ({
      observations: rupeeList.map((r) => ({ pricePaise: rupees(r), ageDays })),
    });
    const fresh = obs([4800, 5000, 5600]);
    // median 5000; half-way from 4000 = +12.5% → 4500
    expect(price({ rules: [comp], competitor: fresh, useCompetitorRates: true })).toBe(4500n);
    // far above market: capped at +20%
    expect(price({ rules: [comp], competitor: obs([9000]), useCompetitorRates: true })).toBe(4800n);
    const off = calculatePrice(
      input({ rules: [comp], competitor: fresh, useCompetitorRates: false }),
    );
    expect(off.skipped[0]!.reason).toMatch(/switched off/);
    const stale = calculatePrice(
      input({ rules: [comp], competitor: obs([5000], 30), useCompetitorRates: true }),
    );
    expect(stale.pricePaise).toBe(rupees(4000));
    expect(stale.skipped[0]!.reason).toBe('competitor rates older than 7 days');
    const none = calculatePrice(
      input({ rules: [comp], competitor: null, useCompetitorRates: true }),
    );
    expect(none.skipped[0]!.reason).toBe('no competitor rates for this date');
  });

  it('competitor rates: stale observations are left out of the median; minimum listings', () => {
    const comp = rule({
      ruleType: 'competitor',
      name: 'Market',
      adjustmentValue: '20',
      conditions: { weightPercent: 100, maxAgeDays: 7, minSamples: 2 },
    });
    const mixed = {
      observations: [
        { pricePaise: rupees(4400), ageDays: 1 },
        { pricePaise: rupees(4600), ageDays: 3 },
        { pricePaise: rupees(9000), ageDays: 20 }, // stale: ignored
      ],
    };
    // fresh median 4500 → +12.5% at full weight
    expect(price({ rules: [comp], competitor: mixed, useCompetitorRates: true })).toBe(4500n);
    const one = calculatePrice(
      input({
        rules: [comp],
        competitor: { observations: mixed.observations.slice(1) },
        useCompetitorRates: true,
      }),
    );
    expect(one.pricePaise).toBe(rupees(4000));
    expect(one.skipped[0]!.reason).toBe('1 recent competitor rate; this rule needs 2');
  });

  it('restrictions: minimum stay and gap nights never change the price', () => {
    const ms = rule({
      ruleType: 'min_stay',
      adjustmentType: 'restriction',
      adjustmentValue: null,
      conditions: { minNights: 3, weekdays: [5, 6] },
    });
    const gap = rule({
      ruleType: 'gap_night',
      adjustmentType: 'restriction',
      adjustmentValue: null,
      conditions: { maxGapNights: 2 },
    });
    expect(calculatePrice(input({ date: '2027-03-05', rules: [ms] }))).toMatchObject({
      minStay: 3,
      minStaySource: 'rule',
      pricePaise: rupees(4000),
    });
    expect(calculatePrice(input({ date: '2027-03-04', rules: [ms] }))).toMatchObject({
      minStay: 1,
      minStaySource: 'default',
    });
    const filled = calculatePrice(input({ date: '2027-03-05', rules: [ms, gap], gapNights: 2 }));
    expect(filled).toMatchObject({ minStay: 2, minStaySource: 'gap_night' });
    expect(filled.explanation).toMatch(/Minimum stay lowered to 2 to fill a 2-night gap/);
    expect(
      calculatePrice(input({ date: '2027-03-05', rules: [ms, gap], gapNights: 4 })).minStay,
    ).toBe(3);
    expect(calculatePrice(input({ baseMinStay: 2 })).minStay).toBe(2);
  });

  it('inactive rules and rules outside their window are ignored', () => {
    expect(price({ date: '2027-03-05', rules: [{ ...weekend, isActive: false }] })).toBe(4000n);
    expect(price({ date: '2027-03-05', rules: [{ ...weekend, startDate: '2027-04-01' }] })).toBe(
      4000n,
    );
  });

  it('is deterministic regardless of rule order', () => {
    const rules = [
      weekend,
      rule({ ruleType: 'lead_time', adjustmentValue: '-5', conditions: { maxDays: 10 } }),
      rule({
        ruleType: 'occupancy',
        adjustmentValue: '8',
        conditions: { minPercent: 30, maxPercent: 60 },
      }),
    ];
    const a = calculatePrice(input({ date: '2027-03-06', rules }));
    const b = calculatePrice(input({ date: '2027-03-06', rules: [...rules].reverse() }));
    expect(b).toEqual(a);
  });
});

describe('manual overrides and helpers', () => {
  const now = new Date('2027-03-01T10:00:00Z');
  it('an active override wins; an expired one falls back to the base price', () => {
    const stored = {
      pricePaise: rupees(6000),
      source: 'manual_override' as const,
      overridePaise: rupees(6000),
      overrideExpiresAt: new Date('2027-03-02T00:00:00Z'),
    };
    expect(effectivePrice(stored, rupees(4000), now)).toEqual({
      pricePaise: rupees(6000),
      source: 'manual_override',
      overrideActive: true,
    });
    expect(
      effectivePrice({ ...stored, overrideExpiresAt: null }, rupees(4000), now).overrideActive,
    ).toBe(true);
    expect(effectivePrice(stored, rupees(4000), new Date('2027-03-02T00:00:01Z'))).toEqual({
      pricePaise: rupees(4000),
      source: 'base',
      overrideActive: false,
    });
    expect(
      effectivePrice(
        {
          pricePaise: rupees(4500),
          source: 'recommendation',
          overridePaise: null,
          overrideExpiresAt: null,
        },
        rupees(4000),
        now,
      ).pricePaise,
    ).toBe(rupees(4500));
    expect(effectivePrice(null, rupees(4000), now)).toEqual({
      pricePaise: rupees(4000),
      source: 'base',
      overrideActive: false,
    });
  });

  it('median, gaps and formatting', () => {
    expect(median([])).toBeNull();
    expect(median([rupees(3), rupees(1), rupees(2)])).toBe(rupees(2));
    expect(median([100n, 201n])).toBe(151n);
    const dates = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'];
    expect([...gapLengths(dates, new Set(['d1', 'd4', 'd5']))]).toEqual([
      ['d2', 2],
      ['d3', 2],
    ]);
    expect(gapLengths(dates, new Set(['d3'])).size).toBe(0); // open-ended gaps are not "gaps"
    expect(formatPaise(123456789n)).toBe('₹12,34,567.89');
  });
});
