import { toCsv } from '../common/csv.js';
import {
  DEMO_BOOKING_SEED,
  DEMO_COMPETITORS,
  DEMO_PRICING_RULES,
  PROPERTY_SEED,
} from '../db/seed-data.js';
import { demoCompetitorRate } from './demo-pricing.js';
import {
  addDays,
  calculatePrice,
  daysBetween,
  gapLengths,
  isoWeekday,
  median,
  rupeesToPaise,
  type EngineRule,
} from './engine.js';

const HOLDING = new Set(['confirmed', 'checked_in', 'checked_out']);
const WD = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const paise = (p: bigint) => `${p / 100n}.${(p % 100n).toString().padStart(2, '0')}`;

/**
 * The 90-day sample price calendar (playbook Prompt 9) for one demo unit, computed by the
 * real engine from the demo data only: demo rules, demo bookings for occupancy and gaps, and
 * the fictional demo competitor rates (captured "today"). Nothing here is live market data.
 */
export function sampleCalendar(today: string, unitCode = 'G-101', days = 90): string {
  const property = PROPERTY_SEED.find((p) => p.units.some((u) => u.code === unitCode));
  if (!property) throw new Error(`unknown demo unit ${unitCode}`);
  const unit = property.units.find((u) => u.code === unitCode)!;
  const codes = property.units.map((u) => u.code as string);

  const rules: EngineRule[] = DEMO_PRICING_RULES.map((r) => ({
    id: `demo-${r.key}`,
    name: r.name,
    scope: 'tenant',
    ruleType: r.ruleType,
    priority: r.priority,
    adjustmentType: r.adjustmentType,
    adjustmentValue: r.adjustmentValue,
    conditions: r.conditions,
    startDate: r.relativeDates ? addDays(today, r.relativeDates[0]) : null,
    endDate: r.relativeDates ? addDays(today, r.relativeDates[1]) : null,
    isActive: true,
  }));

  const held = new Map<string, Set<string>>();
  for (const b of DEMO_BOOKING_SEED) {
    if (!codes.includes(b.unitCode) || !HOLDING.has(b.status)) continue;
    for (let n = 0; n < b.nights; n++) {
      const d = addDays(today, b.checkInOffset + n);
      held.set(d, (held.get(d) ?? new Set()).add(b.unitCode));
    }
  }
  const heldHere = new Set([...held].filter(([, s]) => s.has(unitCode)).map(([d]) => d));
  const window = Array.from({ length: days + 60 }, (_, i) => addDays(today, i - 30));
  const gaps = gapLengths(window, heldHere);
  const competitors = DEMO_COMPETITORS.filter((c) => c.city === property.city);

  const header = [
    'date',
    'weekday',
    'recommended',
    'base',
    'min_stay',
    'occupancy_percent',
    'competitor_median',
    'unit_held',
    'explanation',
  ];
  const rows = Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i);
    const occupancy = Math.round(((held.get(date)?.size ?? 0) * 100) / codes.length);
    const rates = competitors.map((c, idx) =>
      rupeesToPaise(demoCompetitorRate(c, idx, date, daysBetween(today, date))),
    );
    const r = calculatePrice({
      date,
      today,
      basePaise: rupeesToPaise(unit.baseRate),
      minPaise: rupeesToPaise(unit.minRate),
      maxPaise: rupeesToPaise(unit.maxRate),
      roundingPaise: 5000n,
      rules,
      occupancyPercent: occupancy,
      unitsLeft: codes.length - (held.get(date)?.size ?? 0),
      competitor: rates.length
        ? { observations: rates.map((pricePaise) => ({ pricePaise, ageDays: 0 })) }
        : null,
      useCompetitorRates: true,
      baseMinStay: 1,
      gapNights: gaps.get(date) ?? null,
    });
    const m = median(rates);
    return [
      date,
      WD[isoWeekday(date)],
      paise(r.pricePaise),
      unit.baseRate,
      r.minStay,
      occupancy,
      m === null ? '' : paise(m),
      heldHere.has(date) ? 'yes' : '',
      r.explanation,
    ];
  });
  return toCsv([header, ...rows]);
}
