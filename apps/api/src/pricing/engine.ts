/**
 * Rule-based dynamic pricing engine (playbook Prompt 9). Pure and deterministic: the same
 * input always gives the same price and explanation. Money is integer paise (bigint);
 * percentages are integers scaled by 10,000 (1 % = 10_000), so there is no floating point.
 *
 * Formula and precedence (docs/PRICING.md):
 *   1. Start from the unit's base price.
 *   2. Price rules are grouped into categories (weekday/weekend, season, custom date range,
 *      event, occupancy, lead time, competitor). In each category at most ONE rule applies:
 *      among rules whose conditions match the night, the highest priority wins; ties go to
 *      the most specific scope (unit > property > workspace), then the lowest id. Rules in
 *      one category never stack.
 *   3. If any winning rule is a "set price", the highest-priority one sets the price and all
 *      percentage/amount adjustments are ignored.
 *   4. Otherwise: price = base × (1 + sum of winning percentages) + sum of winning amounts.
 *      Percentages are ADDED, not multiplied (+20 % and −10 % = +10 %).
 *   5. Round to the unit's rounding increment (half up), then clamp to [min, max].
 *   Restrictions (minimum stay, gap nights) are computed separately and never change price.
 */

export const PRICE_CATEGORIES = [
  'weekday_weekend',
  'season',
  'date_range',
  'event',
  'occupancy',
  'lead_time',
  'competitor',
] as const;
export type PriceCategory = (typeof PRICE_CATEGORIES)[number];
export type RuleType = PriceCategory | 'min_stay' | 'gap_night';
export type AdjustmentType = 'percent' | 'fixed' | 'set_price' | 'restriction';
export type Scope = 'tenant' | 'property' | 'unit';

export interface EngineRule {
  id: string;
  name: string;
  scope: Scope;
  ruleType: RuleType;
  priority: number;
  adjustmentType: AdjustmentType;
  /** Percent ("20", "-10.5") or amount in rupees ("500") or a set price ("6500"). */
  adjustmentValue: string | null;
  conditions: Record<string, unknown>;
  /** Optional window (inclusive) in which the rule is active; the night's date is compared. */
  startDate: string | null;
  endDate: string | null;
  isActive: boolean;
}

/**
 * Comparable listings' rates for one night: the latest observation per listing, with its
 * age. Each competitor rule picks the observations it trusts (`maxAgeDays`) and needs
 * `minSamples` of them; the median of those is the market reference (docs/PRICING.md).
 */
export interface CompetitorData {
  observations: { pricePaise: bigint; ageDays: number }[];
}

/** Rates a competitor rule may use for this night: within its max age. */
export function freshRates(rule: EngineRule, comp: CompetitorData | null): bigint[] {
  const maxAge = num(rule.conditions.maxAgeDays) ?? 7;
  return (comp?.observations ?? []).filter((o) => o.ageDays <= maxAge).map((o) => o.pricePaise);
}

export interface PriceInput {
  date: string;
  today: string;
  basePaise: bigint;
  minPaise: bigint;
  maxPaise: bigint;
  roundingPaise: bigint;
  rules: EngineRule[];
  /** Share of the property's units held on this night (0–100), null when unknown. */
  occupancyPercent: number | null;
  unitsLeft: number | null;
  competitor: CompetitorData | null;
  useCompetitorRates: boolean;
  /** Minimum stay from the unit's default rate plan. */
  baseMinStay: number;
  /** Length of the free gap containing this night when it lies between two held stays. */
  gapNights: number | null;
}

export interface Step {
  ruleId: string;
  name: string;
  ruleType: RuleType;
  kind: 'percent' | 'fixed' | 'set_price' | 'competitor';
  /** Human value: "+20%", "−₹500", "₹6,500". */
  label: string;
  /** percent × 10,000 for percent/competitor steps; paise for fixed/set_price. */
  value: bigint;
}

export interface Skipped {
  ruleId: string;
  name: string;
  reason: string;
}

export interface PriceResult {
  date: string;
  pricePaise: bigint;
  /** Before rounding and clamping. */
  rawPaise: bigint;
  bounded: 'min' | 'max' | null;
  steps: Step[];
  skipped: Skipped[];
  appliedRuleIds: string[];
  minStay: number;
  minStaySource: 'default' | 'rule' | 'gap_night';
  explanation: string;
}

const PCT = 10_000n; // 1 %
const HUNDRED_PCT = 1_000_000n;

/** Integer division rounding half away from zero. */
export function divRound(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError('division by zero');
  const neg = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  const q = (a * 2n + b) / (b * 2n);
  return neg ? -q : q;
}

/** Decimal string → integer with `scale` fractional digits (rounded half up). */
export function scaled(value: string, scale: number): bigint {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) throw new TypeError(`not a number: ${value}`);
  const frac = (m[3] ?? '').padEnd(scale + 1, '0');
  let n = BigInt(m[2]! + frac.slice(0, scale));
  if (Number(frac[scale]) >= 5) n += 1n;
  return m[1] ? -n : n;
}

export const rupeesToPaise = (v: string) => scaled(v, 2);

export function formatPaise(p: bigint): string {
  const neg = p < 0n;
  const abs = neg ? -p : p;
  const rupees = abs / 100n;
  const paise = abs % 100n;
  const r = new Intl.NumberFormat('en-IN').format(rupees);
  return `${neg ? '−' : ''}₹${r}${paise ? `.${paise.toString().padStart(2, '0')}` : ''}`;
}

export function formatPct(p: bigint): string {
  const sign = p < 0n ? '−' : '+';
  const abs = p < 0n ? -p : p;
  const whole = abs / PCT;
  const frac = (abs % PCT).toString().padStart(4, '0').replace(/0+$/, '');
  return `${sign}${whole}${frac ? `.${frac}` : ''}%`;
}

export function roundTo(p: bigint, increment: bigint): bigint {
  if (increment <= 1n) return p;
  return divRound(p, increment) * increment;
}

/** ISO weekday of a date (1 = Monday … 7 = Sunday): the night that starts that day. */
export function isoWeekday(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** date + n days, YYYY-MM-DD. */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const SCOPE_RANK: Record<Scope, number> = { unit: 3, property: 2, tenant: 1 };

/** Deterministic precedence: priority desc, scope specificity desc, id asc. */
export function compareRules(a: EngineRule, b: EngineRule): number {
  if (a.priority !== b.priority) return b.priority - a.priority;
  if (SCOPE_RANK[a.scope] !== SCOPE_RANK[b.scope]) return SCOPE_RANK[b.scope] - SCOPE_RANK[a.scope];
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** "MM-DD" range, inclusive, may wrap around the new year (e.g. 12-15 → 01-05). */
function inSeason(date: string, from: string, to: string): boolean {
  const md = date.slice(5);
  return from <= to ? md >= from && md <= to : md >= from || md <= to;
}

/**
 * Does `rule` apply to this night? Returns null when it applies, or the reason it was not
 * used (reasons are shown only for rules that would otherwise apply, e.g. missing data).
 */
function matches(
  rule: EngineRule,
  input: PriceInput,
): { ok: true } | { ok: false; reason: string | null } {
  const { date } = input;
  if (!rule.isActive) return { ok: false, reason: null };
  if (rule.startDate && date < rule.startDate) return { ok: false, reason: null };
  if (rule.endDate && date > rule.endDate) return { ok: false, reason: null };
  const c = rule.conditions;
  switch (rule.ruleType) {
    case 'weekday_weekend': {
      const days = Array.isArray(c.weekdays) ? (c.weekdays as unknown[]).map(Number) : [];
      return days.includes(isoWeekday(date)) ? { ok: true } : { ok: false, reason: null };
    }
    case 'season': {
      const from = typeof c.from === 'string' ? c.from : null;
      const to = typeof c.to === 'string' ? c.to : null;
      if (!from || !to) return { ok: false, reason: 'season dates missing' };
      return inSeason(date, from, to) ? { ok: true } : { ok: false, reason: null };
    }
    case 'date_range':
    case 'event':
      // Both need a window; startDate/endDate were checked above.
      return rule.startDate && rule.endDate ? { ok: true } : { ok: false, reason: 'dates missing' };
    case 'occupancy': {
      const lo = num(c.minPercent) ?? 0;
      const hi = num(c.maxPercent) ?? 100;
      if (input.occupancyPercent === null) return { ok: false, reason: 'no occupancy data' };
      return input.occupancyPercent >= lo && input.occupancyPercent <= hi
        ? { ok: true }
        : { ok: false, reason: null };
    }
    case 'lead_time': {
      const lead = daysBetween(input.today, date);
      const lo = num(c.minDays);
      const hi = num(c.maxDays);
      if ((lo !== null && lead < lo) || (hi !== null && lead > hi))
        return { ok: false, reason: null };
      return { ok: true };
    }
    case 'competitor': {
      if (!input.useCompetitorRates)
        return { ok: false, reason: 'competitor rates are switched off for this unit' };
      const all = input.competitor?.observations ?? [];
      const maxAge = num(c.maxAgeDays) ?? 7;
      const minSamples = num(c.minSamples) ?? 1;
      if (all.length === 0) return { ok: false, reason: 'no competitor rates for this date' };
      const fresh = freshRates(rule, input.competitor);
      if (fresh.length === 0) {
        return { ok: false, reason: `competitor rates older than ${maxAge} days` };
      }
      if (fresh.length < minSamples) {
        return {
          ok: false,
          reason: `${fresh.length} recent competitor rate${fresh.length === 1 ? '' : 's'}; this rule needs ${minSamples}`,
        };
      }
      return { ok: true };
    }
    case 'min_stay':
    case 'gap_night':
      // Restrictions: their own conditions are applied by the caller.
      return { ok: true };
    default:
      return { ok: false, reason: null };
  }
}

/** Pick the winner of one category, recording why others did not apply. */
function winner(rules: EngineRule[], input: PriceInput, skipped: Skipped[]): EngineRule | null {
  let best: EngineRule | null = null;
  for (const r of [...rules].sort(compareRules)) {
    const m = matches(r, input);
    if (!m.ok) {
      if (m.reason) skipped.push({ ruleId: r.id, name: r.name, reason: m.reason });
      continue;
    }
    if (!best) best = r;
    else
      skipped.push({ ruleId: r.id, name: r.name, reason: `lower precedence than "${best.name}"` });
  }
  return best;
}

function competitorPct(rule: EngineRule, start: bigint, median: bigint): bigint {
  const c = rule.conditions;
  const offset = scaled(String(num(c.offsetPercent) ?? 0), 4); // percent × 10,000
  const weight = BigInt(Math.round(Math.min(100, Math.max(0, num(c.weightPercent) ?? 50))));
  const max = rule.adjustmentValue ? scaled(rule.adjustmentValue, 4) : 20n * PCT;
  const target = divRound(median * (HUNDRED_PCT + offset), HUNDRED_PCT);
  // Move `weight`% of the way from the start price to the target.
  let pct = divRound((target - start) * HUNDRED_PCT * weight, start * 100n);
  const cap = max < 0n ? -max : max;
  if (pct > cap) pct = cap;
  if (pct < -cap) pct = -cap;
  return pct;
}

export function calculatePrice(input: PriceInput): PriceResult {
  const skipped: Skipped[] = [];
  const byType = new Map<RuleType, EngineRule[]>();
  for (const r of input.rules) byType.set(r.ruleType, [...(byType.get(r.ruleType) ?? []), r]);

  const winners: EngineRule[] = [];
  for (const cat of PRICE_CATEGORIES) {
    const w = winner(byType.get(cat) ?? [], input, skipped);
    if (w) winners.push(w);
  }

  const steps: Step[] = [];
  const start = input.basePaise;
  let raw: bigint;
  const setPrices = winners
    .filter((w) => w.adjustmentType === 'set_price' && w.adjustmentValue)
    .sort(compareRules);
  if (setPrices.length > 0) {
    const sp = setPrices[0]!;
    raw = rupeesToPaise(sp.adjustmentValue!);
    steps.push({
      ruleId: sp.id,
      name: sp.name,
      ruleType: sp.ruleType,
      kind: 'set_price',
      label: formatPaise(raw),
      value: raw,
    });
    for (const w of winners) {
      if (w !== sp)
        skipped.push({
          ruleId: w.id,
          name: w.name,
          reason: `"${sp.name}" sets the price for this night`,
        });
    }
  } else {
    let pct = 0n;
    let fixed = 0n;
    for (const w of winners) {
      if (w.ruleType === 'competitor') {
        const p = competitorPct(w, start, median(freshRates(w, input.competitor))!);
        pct += p;
        steps.push({
          ruleId: w.id,
          name: w.name,
          ruleType: w.ruleType,
          kind: 'competitor',
          label: formatPct(p),
          value: p,
        });
      } else if (w.adjustmentType === 'percent' && w.adjustmentValue !== null) {
        const p = scaled(w.adjustmentValue, 4);
        pct += p;
        steps.push({
          ruleId: w.id,
          name: w.name,
          ruleType: w.ruleType,
          kind: 'percent',
          label: formatPct(p),
          value: p,
        });
      } else if (w.adjustmentType === 'fixed' && w.adjustmentValue !== null) {
        const f = rupeesToPaise(w.adjustmentValue);
        fixed += f;
        steps.push({
          ruleId: w.id,
          name: w.name,
          ruleType: w.ruleType,
          kind: 'fixed',
          label: `${f < 0n ? '' : '+'}${formatPaise(f)}`,
          value: f,
        });
      }
    }
    raw = divRound(start * (HUNDRED_PCT + pct), HUNDRED_PCT) + fixed;
  }

  const rounded = roundTo(raw, input.roundingPaise);
  let price = rounded;
  let bounded: PriceResult['bounded'] = null;
  if (price < input.minPaise) {
    price = input.minPaise;
    bounded = 'min';
  } else if (price > input.maxPaise) {
    price = input.maxPaise;
    bounded = 'max';
  }

  // ------------------------------------------------ restrictions (never affect price)
  let minStay = Math.max(1, input.baseMinStay);
  let minStaySource: PriceResult['minStaySource'] = 'default';
  const msRule = winner(byType.get('min_stay') ?? [], input, skipped);
  if (msRule) {
    const n = num(msRule.conditions.minNights);
    const days = Array.isArray(msRule.conditions.weekdays)
      ? (msRule.conditions.weekdays as unknown[]).map(Number)
      : null;
    if (n && n >= 1 && (!days || days.length === 0 || days.includes(isoWeekday(input.date)))) {
      minStay = n;
      minStaySource = 'rule';
    }
  }
  const gapRule = winner(byType.get('gap_night') ?? [], input, skipped);
  if (gapRule && input.gapNights !== null) {
    const maxGap = num(gapRule.conditions.maxGapNights) ?? 3;
    if (input.gapNights <= maxGap && input.gapNights < minStay) {
      minStay = input.gapNights;
      minStaySource = 'gap_night';
    }
  }

  const appliedRuleIds = [
    ...steps.map((s) => s.ruleId),
    ...(minStaySource === 'rule' && msRule ? [msRule.id] : []),
    ...(minStaySource === 'gap_night' && gapRule ? [gapRule.id] : []),
  ];

  const parts = [`Base ${formatPaise(start)}`, ...steps.map((s) => `${s.name} ${s.label}`)];
  let explanation = parts.join(' · ');
  if (rounded !== raw) explanation += ` → ${formatPaise(raw)}, rounded to ${formatPaise(rounded)}`;
  else explanation += ` → ${formatPaise(raw)}`;
  if (bounded === 'min')
    explanation += `; raised to the minimum price ${formatPaise(input.minPaise)}`;
  if (bounded === 'max')
    explanation += `; capped at the maximum price ${formatPaise(input.maxPaise)}`;
  if (steps.length === 0)
    explanation = `Base ${formatPaise(start)}: no pricing rule applies to this night`;
  if (minStaySource === 'gap_night')
    explanation += `. Minimum stay lowered to ${minStay} to fill a ${input.gapNights}-night gap`;
  else if (minStaySource === 'rule') explanation += `. Minimum stay ${minStay} nights`;

  return {
    date: input.date,
    pricePaise: price,
    rawPaise: raw,
    bounded,
    steps,
    skipped,
    appliedRuleIds,
    minStay,
    minStaySource,
    explanation,
  };
}

/** Median of paise values (half up between the two middle values). */
export function median(values: bigint[]): bigint | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : divRound(s[mid - 1]! + s[mid]!, 2n);
}

/**
 * Free gaps between held nights: for each free night bounded by held nights on both sides
 * (within `nights`), the gap length. `held` is the set of held dates; `dates` is the window.
 */
export function gapLengths(dates: string[], held: Set<string>): Map<string, number> {
  const out = new Map<string, number>();
  let i = 0;
  while (i < dates.length) {
    if (held.has(dates[i]!)) {
      i++;
      continue;
    }
    let j = i;
    while (j < dates.length && !held.has(dates[j]!)) j++;
    const boundedLeft = i > 0 && held.has(dates[i - 1]!);
    const boundedRight = j < dates.length && held.has(dates[j]!);
    if (boundedLeft && boundedRight) for (let k = i; k < j; k++) out.set(dates[k]!, j - i);
    i = j;
  }
  return out;
}

export interface StoredPrice {
  pricePaise: bigint;
  source: 'base' | 'recommendation' | 'manual_override';
  overridePaise: bigint | null;
  overrideExpiresAt: Date | null;
}

/**
 * The price guests are charged for a night:
 *   1. an active manual override (not expired) always wins;
 *   2. otherwise the stored price (an approved recommendation, or a price set earlier);
 *   3. otherwise the unit's base price.
 * An expired override falls back to the base price.
 */
export function effectivePrice(
  stored: StoredPrice | null,
  basePaise: bigint,
  now: Date,
): {
  pricePaise: bigint;
  source: 'base' | 'recommendation' | 'manual_override';
  overrideActive: boolean;
} {
  if (!stored) return { pricePaise: basePaise, source: 'base', overrideActive: false };
  if (stored.source === 'manual_override' && stored.overridePaise !== null) {
    const active = !stored.overrideExpiresAt || stored.overrideExpiresAt.getTime() > now.getTime();
    if (active)
      return { pricePaise: stored.overridePaise, source: 'manual_override', overrideActive: true };
    return { pricePaise: basePaise, source: 'base', overrideActive: false };
  }
  return { pricePaise: stored.pricePaise, source: stored.source, overrideActive: false };
}
