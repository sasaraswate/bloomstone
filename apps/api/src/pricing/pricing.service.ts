import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, lt, ne, or, sql } from 'drizzle-orm';
import { todayIn } from '../bookings/dates.js';
import { toCsv } from '../common/csv.js';
import { ApiError } from '../common/errors/api-error.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import {
  competitorProperties,
  competitorRates,
  dailyAvailability,
  dailyPrices,
  pricingLogs,
  pricingProfiles,
  pricingRules,
  properties,
  ratePlans,
  tenants,
  units,
  users,
} from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import { parseCompetitorCsv } from './competitor-csv.js';
import { insertDemoPricing } from './demo-pricing.js';
import {
  addDays,
  calculatePrice,
  daysBetween,
  effectivePrice,
  formatPaise,
  gapLengths,
  isoWeekday,
  median,
  rupeesToPaise,
  type EngineRule,
  type PriceResult,
} from './engine.js';
import {
  cleanConditions,
  createRuleSchema,
  MAX_PRICING_DAYS,
  type ApplyInput,
  type ChangeInput,
  type CreateRuleInput,
  type PricingCalendarQuery,
  type ProfileInput,
  type UpdateRuleInput,
} from './schemas.js';

type Rule = typeof pricingRules.$inferSelect;

/** Paise → "4750.00". */
export function paiseToDecimal(p: bigint): string {
  const neg = p < 0n;
  const s = (neg ? -p : p).toString().padStart(3, '0');
  return `${neg ? '-' : ''}${s.slice(0, -2)}.${s.slice(-2)}`;
}

/** UTC instant of local midnight at the start of `date` in `timeZone`. */
export function zonedMidnight(date: string, timeZone: string): Date {
  const guess = Date.parse(`${date}T00:00:00Z`);
  const offset = (t: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(t));
    const v = (k: string) => Number(parts.find((p) => p.type === k)!.value);
    return Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'), v('second')) - t;
  };
  let t = guess - offset(guess);
  t = guess - offset(t);
  return new Date(t);
}

function pgCode(e: unknown): string | undefined {
  const c = (e as { cause?: { code?: unknown } })?.cause?.code ?? (e as { code?: unknown })?.code;
  return typeof c === 'string' ? c : undefined;
}

function mapDbError(e: unknown): never {
  const code = pgCode(e);
  if (code === '23514') {
    throw new ApiError('VALIDATION_FAILED', 'The values break a business rule', [
      { path: '', message: 'the change conflicts with the unit or availability settings' },
    ]);
  }
  if (code === '23503') {
    throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
      { path: 'unitId', message: 'the property or unit was not found' },
    ]);
  }
  throw e;
}

const invalid = (path: string, message: string) =>
  new ApiError('VALIDATION_FAILED', 'Request validation failed', [{ path, message }]);

interface UnitContext {
  unitId: string;
  code: string;
  name: string;
  status: string;
  propertyId: string;
  propertyName: string;
  city: string;
  timeZone: string;
  currency: string;
  basePaise: bigint;
  minPaise: bigint;
  maxPaise: bigint;
  roundingPaise: bigint;
  mode: 'manual' | 'assisted' | 'automated';
  useCompetitorRates: boolean;
  baseMinStay: number;
  today: string;
}

export interface DayView {
  date: string;
  weekday: number;
  /** The price guests are charged for this night (authoritative). */
  price: string;
  source: 'base' | 'recommendation' | 'manual_override';
  override: { price: string; expiresAt: string | null; reason: string | null } | null;
  overrideExpired: boolean;
  recommended: string;
  bounded: 'min' | 'max' | null;
  explanation: string;
  steps: { ruleId: string; name: string; ruleType: string; label: string }[];
  skipped: { ruleId: string; name: string; reason: string }[];
  appliedRuleIds: string[];
  differs: boolean;
  minStay: number;
  minStaySource: 'manual' | 'rule' | 'gap_night' | 'default';
  occupancyPercent: number | null;
  unitsLeft: number | null;
  unitsTotal: number;
  held: boolean;
  closed: boolean;
  past: boolean;
  competitor: { median: string | null; samples: number; ageDays: number | null } | null;
}

interface DayCalc {
  view: DayView;
  result: PriceResult;
  effectivePaise: bigint;
  storedRow: typeof dailyPrices.$inferSelect | null;
  manualMinStay: number | null;
  snapshot: Record<string, unknown>;
}

interface Computed {
  ctx: UnitContext;
  days: DayCalc[];
  rules: Rule[];
  competitorInfo: {
    listings: number;
    nightsWithRates: number;
    newestCapturedOn: string | null;
  };
}

const toEngineRule = (r: Rule): EngineRule => ({
  id: r.id,
  name: r.name,
  scope: r.scope,
  ruleType: r.ruleType,
  priority: r.priority,
  adjustmentType: r.adjustmentType,
  adjustmentValue: r.adjustmentValue,
  conditions: (r.conditions ?? {}) as Record<string, unknown>,
  startDate: r.startDate,
  endDate: r.endDate,
  isActive: r.isActive,
});

const datesFrom = (from: string, toExclusive: string) => {
  const out: string[] = [];
  for (let d = from; d < toExclusive; d = addDays(d, 1)) out.push(d);
  return out;
};

/**
 * Dynamic pricing (playbook Prompt 9). Recommendations are computed on demand by the
 * deterministic engine (engine.ts) from rules, bookings, imported competitor rates and the
 * unit's base/min/max; prices only change when a person applies a previewed change. Every
 * applied change writes a pricing_logs row with the input snapshot, rule IDs and explanation,
 * plus an audit entry. Nothing is published to any channel: no connector supports
 * authorised rate updates yet, so automated mode is refused.
 */
@Injectable()
export class PricingService {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private run<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.db, actor, (tx) => fn(tx)).catch(mapDbError);
  }

  // ------------------------------------------------------------------ context

  private async context(tx: Transaction, actor: Actor, unitId: string): Promise<UnitContext> {
    const [row] = await tx
      .select({
        unitId: units.id,
        code: units.code,
        name: units.name,
        status: units.status,
        baseRate: units.baseRate,
        minRate: units.minRate,
        maxRate: units.maxRate,
        propertyId: properties.id,
        propertyName: properties.name,
        city: properties.city,
        timeZone: properties.timeZone,
        currency: properties.currency,
        mode: pricingProfiles.mode,
        rounding: pricingProfiles.roundingIncrement,
        useCompetitorRates: pricingProfiles.useCompetitorRates,
      })
      .from(units)
      .innerJoin(
        properties,
        and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
      )
      .leftJoin(
        pricingProfiles,
        and(eq(pricingProfiles.tenantId, units.tenantId), eq(pricingProfiles.unitId, units.id)),
      )
      .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, unitId)));
    if (!row) throw new ApiError('NOT_FOUND', 'Unit not found');
    const [plan] = await tx
      .select({ minStay: ratePlans.minStay })
      .from(ratePlans)
      .where(
        and(
          eq(ratePlans.tenantId, actor.tenantId),
          eq(ratePlans.unitId, unitId),
          eq(ratePlans.isDefault, true),
        ),
      );
    return {
      unitId: row.unitId,
      code: row.code,
      name: row.name,
      status: row.status,
      propertyId: row.propertyId,
      propertyName: row.propertyName,
      city: row.city,
      timeZone: row.timeZone,
      currency: row.currency,
      basePaise: rupeesToPaise(row.baseRate),
      minPaise: rupeesToPaise(row.minRate),
      maxPaise: rupeesToPaise(row.maxRate),
      roundingPaise: rupeesToPaise(row.rounding ?? '50'),
      mode: row.mode ?? 'manual',
      useCompetitorRates: row.useCompetitorRates ?? false,
      baseMinStay: plan?.minStay ?? 1,
      today: todayIn(row.timeZone),
    };
  }

  private rulesFor(tx: Transaction, actor: Actor, ctx: UnitContext) {
    return tx
      .select()
      .from(pricingRules)
      .where(
        and(
          eq(pricingRules.tenantId, actor.tenantId),
          or(
            eq(pricingRules.scope, 'tenant'),
            and(eq(pricingRules.scope, 'property'), eq(pricingRules.propertyId, ctx.propertyId)),
            and(eq(pricingRules.scope, 'unit'), eq(pricingRules.unitId, ctx.unitId)),
          ),
        ),
      )
      .orderBy(asc(pricingRules.createdAt));
  }

  /** Recommendation and current price for every night in [from, to). */
  private async compute(
    tx: Transaction,
    actor: Actor,
    unitId: string,
    from: string,
    to: string,
  ): Promise<Computed> {
    const ctx = await this.context(tx, actor, unitId);
    const dates = datesFrom(from, to);
    const rules = await this.rulesFor(tx, actor, ctx);
    const engineRules = rules.map(toEngineRule);

    // Occupancy: nights held (bookings and blocks) across the property's sellable units.
    const propertyUnits = (
      await tx
        .select({ id: units.id })
        .from(units)
        .where(
          and(
            eq(units.tenantId, actor.tenantId),
            eq(units.propertyId, ctx.propertyId),
            ne(units.status, 'archived'),
          ),
        )
    ).map((u) => u.id);
    const unitsTotal = Math.max(propertyUnits.length, 1);
    const gapFrom = addDays(from, -30);
    const gapTo = addDays(to, 30);
    const claimRows = (
      await tx.execute(sql`
        select unit_id::text as unit_id,
               greatest(lower(nights), ${gapFrom}::date)::text as lo,
               least(upper(nights), ${gapTo}::date)::text as hi
          from inventory_claims
         where tenant_id = ${actor.tenantId}
           and unit_id in (${sql.join(
             (propertyUnits.length ? propertyUnits : [ctx.unitId]).map((u) => sql`${u}::uuid`),
             sql`, `,
           )})
           and nights && daterange(${gapFrom}::date, ${gapTo}::date)`)
    ).rows as { unit_id: string; lo: string; hi: string }[];
    const heldCount = new Map<string, number>();
    const heldHere = new Set<string>();
    for (const c of claimRows) {
      for (let d = c.lo; d < c.hi; d = addDays(d, 1)) {
        heldCount.set(d, (heldCount.get(d) ?? 0) + 1);
        if (c.unit_id === ctx.unitId) heldHere.add(d);
      }
    }
    const gaps = gapLengths(datesFrom(gapFrom, gapTo), heldHere);

    // Imported competitor rates for listings in the same city (latest observation each).
    const compRows = (
      await tx.execute(sql`
        select distinct on (r.competitor_property_id, r.stay_date)
               r.stay_date::text as stay_date, r.nightly_rate::text as rate, r.captured_at
          from competitor_rates r
          join competitor_properties p
            on p.tenant_id = r.tenant_id and p.id = r.competitor_property_id
         where r.tenant_id = ${actor.tenantId}
           and p.is_active
           and lower(p.city) = lower(${ctx.city})
           and r.currency = ${ctx.currency}
           and r.stay_date >= ${from}::date and r.stay_date < ${to}::date
         order by r.competitor_property_id, r.stay_date, r.captured_at desc`)
    ).rows as { stay_date: string; rate: string; captured_at: string | Date }[];
    const compByDate = new Map<string, { rates: bigint[]; newest: string }>();
    let newestOverall: string | null = null;
    for (const r of compRows) {
      const captured = todayIn(ctx.timeZone, new Date(r.captured_at));
      const e = compByDate.get(r.stay_date) ?? { rates: [], newest: captured };
      e.rates.push(rupeesToPaise(r.rate));
      if (captured > e.newest) e.newest = captured;
      compByDate.set(r.stay_date, e);
      if (!newestOverall || captured > newestOverall) newestOverall = captured;
    }
    const [listings] = (
      await tx.execute(sql`
        select count(*)::int as n from competitor_properties
         where tenant_id = ${actor.tenantId} and is_active and lower(city) = lower(${ctx.city})`)
    ).rows as { n: number }[];

    const stored = new Map(
      (
        await tx
          .select()
          .from(dailyPrices)
          .where(
            and(
              eq(dailyPrices.tenantId, actor.tenantId),
              eq(dailyPrices.unitId, unitId),
              gte(dailyPrices.date, from),
              lt(dailyPrices.date, to),
            ),
          )
      ).map((r) => [r.date, r]),
    );
    const availability = new Map(
      (
        await tx
          .select()
          .from(dailyAvailability)
          .where(
            and(
              eq(dailyAvailability.tenantId, actor.tenantId),
              eq(dailyAvailability.unitId, unitId),
              gte(dailyAvailability.date, from),
              lt(dailyAvailability.date, to),
            ),
          )
      ).map((r) => [r.date, r]),
    );

    const now = new Date();
    const ruleSnapshot = rules.map((r) => ({
      id: r.id,
      name: r.name,
      scope: r.scope,
      ruleType: r.ruleType,
      priority: r.priority,
      adjustmentType: r.adjustmentType,
      adjustmentValue: r.adjustmentValue,
      conditions: r.conditions,
      startDate: r.startDate,
      endDate: r.endDate,
      isActive: r.isActive,
    }));

    const days = dates.map((date): DayCalc => {
      const held = heldCount.get(date) ?? 0;
      const knownOccupancy = propertyUnits.length > 0;
      const occupancyPercent = knownOccupancy ? Math.round((held * 100) / unitsTotal) : null;
      const unitsLeft = knownOccupancy ? Math.max(unitsTotal - held, 0) : null;
      const comp = compByDate.get(date);
      const competitor = comp
        ? {
            medianPaise: median(comp.rates),
            samples: comp.rates.length,
            ageDays: daysBetween(comp.newest, ctx.today),
          }
        : null;
      const input = {
        date,
        today: ctx.today,
        basePaise: ctx.basePaise,
        minPaise: ctx.minPaise,
        maxPaise: ctx.maxPaise,
        roundingPaise: ctx.roundingPaise,
        rules: engineRules,
        occupancyPercent,
        unitsLeft,
        competitor,
        useCompetitorRates: ctx.useCompetitorRates,
        baseMinStay: ctx.baseMinStay,
        gapNights: gaps.get(date) ?? null,
      };
      const result = calculatePrice(input);
      const row = stored.get(date) ?? null;
      const eff = effectivePrice(
        row
          ? {
              pricePaise: rupeesToPaise(row.price),
              source: row.source,
              overridePaise: row.overridePrice ? rupeesToPaise(row.overridePrice) : null,
              overrideExpiresAt: row.overrideExpiresAt,
            }
          : null,
        ctx.basePaise,
        now,
      );
      const avail = availability.get(date);
      const manualMinStay = avail?.minStay ?? null;
      const overrideExpired = row?.source === 'manual_override' && !eff.overrideActive;
      const view: DayView = {
        date,
        weekday: isoWeekday(date),
        price: paiseToDecimal(eff.pricePaise),
        source: eff.source,
        override:
          eff.overrideActive && row
            ? {
                price: row.overridePrice!,
                expiresAt: row.overrideExpiresAt?.toISOString() ?? null,
                reason: row.overrideReason,
              }
            : null,
        overrideExpired,
        recommended: paiseToDecimal(result.pricePaise),
        bounded: result.bounded,
        explanation: result.explanation,
        steps: result.steps.map((s) => ({
          ruleId: s.ruleId,
          name: s.name,
          ruleType: s.ruleType,
          label: s.label,
        })),
        skipped: result.skipped,
        appliedRuleIds: result.appliedRuleIds,
        differs: eff.pricePaise !== result.pricePaise,
        minStay: manualMinStay ?? result.minStay,
        minStaySource: manualMinStay !== null ? 'manual' : result.minStaySource,
        occupancyPercent,
        unitsLeft,
        unitsTotal,
        held: heldHere.has(date),
        closed: avail ? !avail.isOpen : false,
        past: date < ctx.today,
        competitor: competitor
          ? {
              median:
                competitor.medianPaise === null ? null : paiseToDecimal(competitor.medianPaise),
              samples: competitor.samples,
              ageDays: competitor.ageDays,
            }
          : null,
      };
      const snapshot = {
        date,
        today: ctx.today,
        leadDays: daysBetween(ctx.today, date),
        mode: ctx.mode,
        currency: ctx.currency,
        base: paiseToDecimal(ctx.basePaise),
        min: paiseToDecimal(ctx.minPaise),
        max: paiseToDecimal(ctx.maxPaise),
        rounding: paiseToDecimal(ctx.roundingPaise),
        occupancyPercent,
        unitsLeft,
        unitsTotal,
        gapNights: input.gapNights,
        useCompetitorRates: ctx.useCompetitorRates,
        competitor: view.competitor,
        baseMinStay: ctx.baseMinStay,
        manualMinStay,
        recommended: view.recommended,
        rawPaise: result.rawPaise.toString(),
        bounded: result.bounded,
        rules: ruleSnapshot,
      };
      return {
        view,
        result,
        effectivePaise: eff.pricePaise,
        storedRow: row,
        manualMinStay,
        snapshot,
      };
    });

    return {
      ctx,
      days,
      rules,
      competitorInfo: {
        listings: listings?.n ?? 0,
        nightsWithRates: compByDate.size,
        newestCapturedOn: newestOverall,
      },
    };
  }

  private unitInfo(ctx: UnitContext) {
    return {
      id: ctx.unitId,
      code: ctx.code,
      name: ctx.name,
      status: ctx.status,
      propertyId: ctx.propertyId,
      propertyName: ctx.propertyName,
      city: ctx.city,
      timeZone: ctx.timeZone,
      currency: ctx.currency,
      baseRate: paiseToDecimal(ctx.basePaise),
      minRate: paiseToDecimal(ctx.minPaise),
      maxRate: paiseToDecimal(ctx.maxPaise),
      baseMinStay: ctx.baseMinStay,
      profile: {
        mode: ctx.mode,
        roundingIncrement: paiseToDecimal(ctx.roundingPaise),
        useCompetitorRates: ctx.useCompetitorRates,
      },
    };
  }

  // ------------------------------------------------------------------ reads

  units(actor: Actor) {
    return this.run(actor, async (tx) => {
      const rows = await tx
        .select({
          id: units.id,
          code: units.code,
          name: units.name,
          status: units.status,
          baseRate: units.baseRate,
          minRate: units.minRate,
          maxRate: units.maxRate,
          propertyId: properties.id,
          propertyName: properties.name,
          city: properties.city,
          currency: properties.currency,
          mode: pricingProfiles.mode,
          useCompetitorRates: pricingProfiles.useCompetitorRates,
        })
        .from(units)
        .innerJoin(
          properties,
          and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
        )
        .leftJoin(
          pricingProfiles,
          and(eq(pricingProfiles.tenantId, units.tenantId), eq(pricingProfiles.unitId, units.id)),
        )
        .where(
          and(
            eq(units.tenantId, actor.tenantId),
            ne(units.status, 'archived'),
            eq(properties.status, 'active'),
          ),
        )
        .orderBy(asc(properties.name), asc(units.code))
        .limit(500);
      const [t] = await tx
        .select({ tz: tenants.defaultTimeZone })
        .from(tenants)
        .where(eq(tenants.id, actor.tenantId));
      return {
        today: todayIn(t?.tz ?? 'Asia/Kolkata'),
        items: rows.map((r) => ({ ...r, mode: r.mode ?? 'manual' })),
        /** No channel connector can publish rates yet (see docs/PRICING.md). */
        rateConnectors: [] as string[],
      };
    });
  }

  calendar(actor: Actor, q: PricingCalendarQuery) {
    return this.run(actor, async (tx) => {
      const c = await this.compute(tx, actor, q.unitId, q.from, q.to);
      const future = c.days.filter((d) => !d.view.past);
      const prices = future.map((d) => d.effectivePaise);
      const recs = future.map((d) => d.result.pricePaise);
      const avg = (xs: bigint[]) =>
        xs.length ? paiseToDecimal(xs.reduce((a, b) => a + b, 0n) / BigInt(xs.length)) : null;
      const fresh =
        c.competitorInfo.newestCapturedOn !== null &&
        daysBetween(c.competitorInfo.newestCapturedOn, c.ctx.today) <= 7;
      return {
        unit: this.unitInfo(c.ctx),
        today: c.ctx.today,
        from: q.from,
        to: q.to,
        days: c.days.map((d) => d.view),
        rules: c.rules.map((r) => ({ id: r.id, name: r.name, ruleType: r.ruleType })),
        summary: {
          nights: future.length,
          averagePrice: avg(prices),
          averageRecommended: avg(recs),
          nightsDiffering: future.filter((d) => d.view.differs).length,
          overrides: future.filter((d) => d.view.override).length,
        },
        dataSources: {
          /** True only when a live, authorised market data provider is connected (none yet). */
          liveMarketData: false,
          competitor: {
            kind: 'manual' as const,
            listings: c.competitorInfo.listings,
            nightsWithRates: c.competitorInfo.nightsWithRates,
            newestCapturedOn: c.competitorInfo.newestCapturedOn,
            fresh,
          },
        },
      };
    });
  }

  async calendarCsv(actor: Actor, q: PricingCalendarQuery) {
    const data = await this.calendar(actor, q);
    const header = [
      'date',
      'weekday',
      'price',
      'price_source',
      'recommended',
      'min_stay',
      'min_stay_source',
      'occupancy_percent',
      'competitor_median',
      'explanation',
    ];
    const WD = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const rows = data.days.map((d) => [
      d.date,
      WD[d.weekday],
      d.price,
      d.source,
      d.recommended,
      d.minStay,
      d.minStaySource,
      d.occupancyPercent ?? '',
      d.competitor?.median ?? '',
      d.explanation,
    ]);
    return { unit: data.unit, csv: toCsv([header, ...rows]) };
  }

  quote(actor: Actor, q: { unitId: string; checkIn: string; checkOut: string }) {
    return this.run(actor, async (tx) => {
      const c = await this.compute(tx, actor, q.unitId, q.checkIn, q.checkOut);
      const total = c.days.reduce((a, d) => a + d.effectivePaise, 0n);
      const first = c.days[0]!.view;
      const nights = c.days.length;
      const warnings: string[] = [];
      if (nights < first.minStay) {
        warnings.push(`Minimum stay from ${first.date} is ${first.minStay} nights`);
      }
      const closed = c.days.filter((d) => d.view.closed).map((d) => d.view.date);
      if (closed.length) warnings.push(`Closed for sale: ${closed.join(', ')}`);
      return {
        unitId: q.unitId,
        currency: c.ctx.currency,
        nights: c.days.map((d) => ({
          date: d.view.date,
          price: d.view.price,
          source: d.view.source,
        })),
        total: paiseToDecimal(total),
        averageNightly: paiseToDecimal(total / BigInt(nights)),
        minStay: first.minStay,
        warnings,
      };
    });
  }

  history(actor: Actor, q: { unitId: string; date: string }) {
    return this.run(actor, async (tx) => {
      await this.context(tx, actor, q.unitId);
      const rows = await tx
        .select({
          id: pricingLogs.id,
          action: pricingLogs.action,
          previousPrice: pricingLogs.previousPrice,
          resultPrice: pricingLogs.resultPrice,
          appliedRuleIds: pricingLogs.appliedRuleIds,
          explanation: pricingLogs.explanation,
          inputSnapshot: pricingLogs.inputSnapshot,
          createdAt: pricingLogs.createdAt,
          actorName: users.displayName,
        })
        .from(pricingLogs)
        .leftJoin(users, eq(users.id, pricingLogs.actorUserId))
        .where(
          and(
            eq(pricingLogs.tenantId, actor.tenantId),
            eq(pricingLogs.unitId, q.unitId),
            eq(pricingLogs.date, q.date),
          ),
        )
        .orderBy(desc(pricingLogs.createdAt))
        .limit(50);
      return { items: rows };
    });
  }

  // ------------------------------------------------------------------ profile

  updateProfile(actor: Actor, unitId: string, input: ProfileInput) {
    if (input.mode === 'automated') {
      throw new ApiError(
        'CONFLICT',
        'Automated pricing needs a connected channel that accepts authorised rate updates. None is connected, so use assisted mode and approve recommendations.',
        [{ path: 'mode', message: 'no rate-update connector is connected' }],
      );
    }
    return this.run(actor, async (tx) => {
      const ctx = await this.context(tx, actor, unitId);
      const before = {
        mode: ctx.mode,
        roundingIncrement: paiseToDecimal(ctx.roundingPaise),
        useCompetitorRates: ctx.useCompetitorRates,
      };
      const after = {
        mode: input.mode ?? before.mode,
        roundingIncrement:
          input.roundingIncrement !== undefined
            ? paiseToDecimal(rupeesToPaise(input.roundingIncrement))
            : before.roundingIncrement,
        useCompetitorRates: input.useCompetitorRates ?? before.useCompetitorRates,
      };
      await tx
        .insert(pricingProfiles)
        .values({ tenantId: actor.tenantId, unitId, currency: ctx.currency, ...after })
        .onConflictDoUpdate({
          target: [pricingProfiles.tenantId, pricingProfiles.unitId],
          set: after,
        });
      await recordAudit(tx, actor, {
        action: 'pricing.profile_updated',
        entityType: 'unit',
        entityId: unitId,
        before,
        after,
      });
      return { unitId, profile: after };
    });
  }

  // ------------------------------------------------------------------ preview & apply

  private async plan(tx: Transaction, actor: Actor, input: ChangeInput) {
    const dates = input.dates;
    const from = dates[0]!;
    const to = addDays(dates[dates.length - 1]!, 1);
    if (daysBetween(from, to) > MAX_PRICING_DAYS) {
      throw invalid('dates', `select nights within ${MAX_PRICING_DAYS} days`);
    }
    const c = await this.compute(tx, actor, input.unitId, from, to);
    const { ctx } = c;
    const a = input.action;
    if (a.type === 'approve' && ctx.mode !== 'assisted') {
      throw new ApiError(
        'CONFLICT',
        ctx.mode === 'manual'
          ? 'This unit is in manual mode: switch it to assisted to approve recommendations'
          : 'Approve recommendations in assisted mode',
      );
    }
    let overridePaise: bigint | null = null;
    let expiresAt: Date | null = null;
    if (a.type === 'set_price') {
      overridePaise = rupeesToPaise(a.price);
      if (overridePaise < ctx.minPaise || overridePaise > ctx.maxPaise) {
        throw invalid(
          'action.price',
          `must be between the unit's minimum ${formatPaise(ctx.minPaise)} and maximum ${formatPaise(ctx.maxPaise)}`,
        );
      }
      if (a.expiresAfter) {
        if (a.expiresAfter < ctx.today)
          throw invalid('action.expiresAfter', 'must not be in the past');
        expiresAt = zonedMidnight(addDays(a.expiresAfter, 1), ctx.timeZone);
      }
    }
    const wanted = new Set(dates);
    const rows = c.days
      .filter((d) => wanted.has(d.view.date))
      .map((d) => {
        const v = d.view;
        const before = { price: v.price, source: v.source, minStay: v.minStay };
        let after = { ...before };
        let status: 'change' | 'unchanged' | 'skipped' = 'change';
        let note: string | null = null;
        if (v.past) {
          status = 'skipped';
          note = 'night has passed';
        } else if (a.type === 'set_price') {
          after = { ...before, price: paiseToDecimal(overridePaise!), source: 'manual_override' };
          if (
            v.override &&
            v.override.price === after.price &&
            sameExpiry(v.override.expiresAt, expiresAt)
          ) {
            status = 'unchanged';
          }
        } else if (a.type === 'clear_override') {
          if (!d.storedRow || d.storedRow.source !== 'manual_override') {
            status = 'unchanged';
            note = 'no manual override';
          } else {
            after = { ...before, price: paiseToDecimal(ctx.basePaise), source: 'base' };
          }
        } else if (a.type === 'approve') {
          if (v.override) {
            status = 'skipped';
            note = 'manual override kept';
          } else {
            after = { ...before, price: v.recommended, source: 'recommendation' };
            if (v.source === 'recommendation' && v.price === v.recommended) status = 'unchanged';
          }
        } else {
          const next = a.minNights ?? (d.manualMinStay === null ? v.minStay : d.result.minStay);
          after = { ...before, minStay: next };
          if (a.minNights === null ? d.manualMinStay === null : d.manualMinStay === a.minNights) {
            status = 'unchanged';
          }
        }
        return { date: v.date, before, after, status, note, calc: d };
      });
    return { c, rows, expiresAt };
  }

  preview(actor: Actor, input: ChangeInput) {
    return this.run(actor, async (tx) => {
      const { c, rows } = await this.plan(tx, actor, input);
      return {
        unit: this.unitInfo(c.ctx),
        action: input.action,
        rows: rows.map(({ calc: _calc, ...r }) => ({
          ...r,
          explanation: _calc.view.explanation,
        })),
        changes: rows.filter((r) => r.status === 'change').length,
        expected: rows
          .filter((r) => r.status === 'change')
          .map((r) => ({ date: r.date, price: r.after.price, minStay: r.after.minStay })),
      };
    });
  }

  apply(actor: Actor, input: ApplyInput) {
    return this.run(actor, async (tx) => {
      // Serialise changes to one unit's prices.
      await tx
        .select({ id: pricingProfiles.id })
        .from(pricingProfiles)
        .where(
          and(
            eq(pricingProfiles.tenantId, actor.tenantId),
            eq(pricingProfiles.unitId, input.unitId),
          ),
        )
        .for('update');
      const { c, rows, expiresAt } = await this.plan(tx, actor, input);
      const changes = rows.filter((r) => r.status === 'change');
      const got = changes.map((r) => `${r.date}|${r.after.price}|${r.after.minStay}`).join(',');
      const want = [...input.expected]
        .sort((x, y) => (x.date < y.date ? -1 : 1))
        .map((e) => `${e.date}|${paiseToDecimal(rupeesToPaise(e.price))}|${e.minStay}`)
        .join(',');
      if (got !== want) {
        throw new ApiError(
          'CONFLICT',
          'Prices or bookings changed since the preview. Preview the change again before applying.',
        );
      }
      const a = input.action;
      const { ctx } = c;
      for (const r of changes) {
        const d = r.calc;
        if (a.type === 'min_stay') {
          await tx
            .insert(dailyAvailability)
            .values({
              tenantId: actor.tenantId,
              unitId: ctx.unitId,
              date: r.date,
              minStay: a.minNights,
            })
            .onConflictDoUpdate({
              target: [
                dailyAvailability.tenantId,
                dailyAvailability.unitId,
                dailyAvailability.date,
              ],
              set: { minStay: a.minNights },
            });
          continue;
        }
        if (d.view.overrideExpired && d.storedRow) {
          await tx.insert(pricingLogs).values({
            tenantId: actor.tenantId,
            unitId: ctx.unitId,
            date: r.date,
            action: 'override_expired',
            currency: ctx.currency,
            previousPrice: d.storedRow.overridePrice,
            resultPrice: paiseToDecimal(ctx.basePaise),
            inputSnapshot: { expiredAt: d.storedRow.overrideExpiresAt?.toISOString() ?? null },
            explanation: `Override ${formatPaise(rupeesToPaise(d.storedRow.overridePrice!))} expired → base ${formatPaise(ctx.basePaise)}`,
            actorUserId: null,
          });
        }
        const recommended = d.view.recommended;
        const values =
          a.type === 'set_price'
            ? {
                price: r.after.price,
                source: 'manual_override' as const,
                recommendedPrice: recommended,
                overridePrice: r.after.price,
                overrideExpiresAt: expiresAt,
                overrideReason: a.reason ?? null,
              }
            : a.type === 'approve'
              ? {
                  price: recommended,
                  source: 'recommendation' as const,
                  recommendedPrice: recommended,
                  overridePrice: null,
                  overrideExpiresAt: null,
                  overrideReason: null,
                }
              : {
                  price: paiseToDecimal(ctx.basePaise),
                  source: 'base' as const,
                  recommendedPrice: recommended,
                  overridePrice: null,
                  overrideExpiresAt: null,
                  overrideReason: null,
                };
        await tx
          .insert(dailyPrices)
          .values({
            tenantId: actor.tenantId,
            unitId: ctx.unitId,
            date: r.date,
            currency: ctx.currency,
            updatedByUserId: actor.actorUserId,
            ...values,
          })
          .onConflictDoUpdate({
            target: [dailyPrices.tenantId, dailyPrices.unitId, dailyPrices.date],
            set: { ...values, updatedByUserId: actor.actorUserId },
          });
        const until = a.type === 'set_price' && a.expiresAfter ? ` until ${a.expiresAfter}` : '';
        const why = a.type === 'set_price' && a.reason ? ` (${a.reason})` : '';
        const explanation =
          a.type === 'approve'
            ? d.view.explanation
            : a.type === 'set_price'
              ? `Manual override ${formatPaise(rupeesToPaise(r.after.price))}${until}${why}; recommendation was ${formatPaise(d.result.pricePaise)}`
              : `Manual override removed → base ${formatPaise(ctx.basePaise)}`;
        await tx.insert(pricingLogs).values({
          tenantId: actor.tenantId,
          unitId: ctx.unitId,
          date: r.date,
          action: a.type === 'approve' ? 'approved' : 'overridden',
          currency: ctx.currency,
          previousPrice: r.before.price,
          resultPrice: r.after.price,
          appliedRuleIds: a.type === 'approve' ? d.result.appliedRuleIds : [],
          inputSnapshot: { ...d.snapshot, action: a },
          explanation,
          actorUserId: actor.actorUserId,
        });
      }
      if (changes.length) {
        await recordAudit(tx, actor, {
          action: `pricing.${a.type}`,
          entityType: 'unit',
          entityId: ctx.unitId,
          after: {
            nights: changes.length,
            from: changes[0]!.date,
            to: changes[changes.length - 1]!.date,
            action: a,
          },
        });
      }
      return {
        applied: changes.length,
        skipped: rows.filter((r) => r.status === 'skipped').length,
        unchanged: rows.filter((r) => r.status === 'unchanged').length,
      };
    });
  }

  // ------------------------------------------------------------------ rules

  listRules(actor: Actor) {
    return this.run(actor, async (tx) => {
      const rows = await tx
        .select({
          rule: pricingRules,
          propertyName: properties.name,
          unitCode: units.code,
        })
        .from(pricingRules)
        .leftJoin(
          properties,
          and(
            eq(properties.tenantId, pricingRules.tenantId),
            eq(properties.id, pricingRules.propertyId),
          ),
        )
        .leftJoin(
          units,
          and(eq(units.tenantId, pricingRules.tenantId), eq(units.id, pricingRules.unitId)),
        )
        .where(eq(pricingRules.tenantId, actor.tenantId))
        .orderBy(asc(pricingRules.ruleType), desc(pricingRules.priority), asc(pricingRules.name))
        .limit(500);
      return {
        items: rows.map((r) => ({
          ...r.rule,
          adjustmentValue:
            r.rule.adjustmentValue === null ? null : trimDecimal(r.rule.adjustmentValue),
          propertyName: r.propertyName,
          unitCode: r.unitCode,
        })),
      };
    });
  }

  private async normalise(tx: Transaction, actor: Actor, r: CreateRuleInput) {
    let propertyId: string | null = null;
    let unitId: string | null = null;
    if (r.scope === 'property') {
      const [p] = await tx
        .select({ id: properties.id })
        .from(properties)
        .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.id, r.propertyId!)));
      if (!p) throw invalid('propertyId', 'property not found');
      propertyId = p.id;
    }
    if (r.scope === 'unit') {
      const [u] = await tx
        .select({ id: units.id })
        .from(units)
        .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, r.unitId!)));
      if (!u) throw invalid('unitId', 'unit not found');
      unitId = u.id;
    }
    const restriction = r.adjustmentType === 'restriction';
    return {
      name: r.name,
      scope: r.scope,
      propertyId,
      unitId,
      ruleType: r.ruleType,
      priority: r.priority,
      adjustmentType: r.adjustmentType,
      adjustmentValue: restriction ? null : (r.adjustmentValue ?? null),
      conditions: cleanConditions(r.ruleType, r.conditions),
      startDate: r.startDate ?? null,
      endDate: r.endDate ?? null,
      isActive: r.isActive,
    };
  }

  createRule(actor: Actor, input: CreateRuleInput) {
    return this.run(actor, async (tx) => {
      const values = await this.normalise(tx, actor, input);
      const [rule] = await tx
        .insert(pricingRules)
        .values({ tenantId: actor.tenantId, ...values })
        .returning();
      await recordAudit(tx, actor, {
        action: 'pricing.rule_created',
        entityType: 'pricing_rule',
        entityId: rule!.id,
        after: rule,
      });
      return rule!;
    });
  }

  updateRule(actor: Actor, id: string, input: UpdateRuleInput) {
    return this.run(actor, async (tx) => {
      const [before] = await tx
        .select()
        .from(pricingRules)
        .where(and(eq(pricingRules.tenantId, actor.tenantId), eq(pricingRules.id, id)))
        .for('update');
      if (!before) throw new ApiError('NOT_FOUND', 'Rule not found');
      const merged = createRuleSchema.safeParse({
        name: before.name,
        scope: before.scope,
        propertyId: before.propertyId,
        unitId: before.unitId,
        ruleType: before.ruleType,
        priority: before.priority,
        adjustmentType: before.adjustmentType,
        adjustmentValue:
          before.adjustmentValue === null ? null : trimDecimal(before.adjustmentValue),
        conditions: before.conditions,
        startDate: before.startDate,
        endDate: before.endDate,
        isActive: before.isActive,
        ...stripUndefined(input),
      });
      if (!merged.success) {
        throw new ApiError(
          'VALIDATION_FAILED',
          'Request validation failed',
          merged.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        );
      }
      const values = await this.normalise(tx, actor, merged.data);
      const [after] = await tx
        .update(pricingRules)
        .set(values)
        .where(and(eq(pricingRules.tenantId, actor.tenantId), eq(pricingRules.id, id)))
        .returning();
      await recordAudit(tx, actor, {
        action: 'pricing.rule_updated',
        entityType: 'pricing_rule',
        entityId: id,
        before,
        after,
      });
      return after!;
    });
  }

  deleteRule(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const [before] = await tx
        .delete(pricingRules)
        .where(and(eq(pricingRules.tenantId, actor.tenantId), eq(pricingRules.id, id)))
        .returning();
      if (!before) throw new ApiError('NOT_FOUND', 'Rule not found');
      await recordAudit(tx, actor, {
        action: 'pricing.rule_deleted',
        entityType: 'pricing_rule',
        entityId: id,
        before,
      });
      return { deleted: true, id };
    });
  }

  // ------------------------------------------------------------------ demo & competitor data

  loadSample(actor: Actor) {
    return this.run(actor, async (tx) => {
      const [t] = await tx
        .select({ tz: tenants.defaultTimeZone })
        .from(tenants)
        .where(eq(tenants.id, actor.tenantId));
      const r = await insertDemoPricing(tx, actor.tenantId, todayIn(t?.tz ?? 'Asia/Kolkata'));
      await recordAudit(tx, actor, {
        action: 'pricing.sample_loaded',
        entityType: 'tenant',
        entityId: actor.tenantId,
        after: r,
      });
      return r;
    });
  }

  importCompetitorRates(actor: Actor, text: string) {
    return this.run(actor, async (tx) => {
      const [t] = await tx
        .select({ tz: tenants.defaultTimeZone })
        .from(tenants)
        .where(eq(tenants.id, actor.tenantId));
      const parsed = parseCompetitorCsv(text, todayIn(t?.tz ?? 'Asia/Kolkata'));
      if (!parsed.ok) return { ok: false as const, issues: parsed.issues };
      const existing = await tx
        .select({
          id: competitorProperties.id,
          name: competitorProperties.name,
          city: competitorProperties.city,
        })
        .from(competitorProperties)
        .where(eq(competitorProperties.tenantId, actor.tenantId));
      const key = (name: string, city: string | null) =>
        `${name.trim().toLowerCase()}|${(city ?? '').trim().toLowerCase()}`;
      const ids = new Map(existing.map((e) => [key(e.name, e.city), e.id]));
      let competitorsCreated = 0;
      for (const r of parsed.rows) {
        const k = key(r.name, r.city);
        if (ids.has(k)) continue;
        const [row] = await tx
          .insert(competitorProperties)
          .values({ tenantId: actor.tenantId, name: r.name, city: r.city })
          .returning({ id: competitorProperties.id });
        ids.set(k, row!.id);
        competitorsCreated++;
      }
      const batch = randomUUID();
      let ratesCreated = 0;
      for (let i = 0; i < parsed.rows.length; i += 500) {
        const chunk = parsed.rows.slice(i, i + 500).map((r) => ({
          tenantId: actor.tenantId,
          competitorPropertyId: ids.get(key(r.name, r.city))!,
          stayDate: r.stayDate,
          nightlyRate: r.nightlyRate,
          currency: r.currency,
          minStay: r.minStay,
          capturedAt: new Date(`${r.capturedOn}T00:00:00Z`),
          source: 'csv',
          importBatchId: batch,
        }));
        const inserted = await tx
          .insert(competitorRates)
          .values(chunk)
          .onConflictDoNothing()
          .returning({ id: competitorRates.id });
        ratesCreated += inserted.length;
      }
      const summary = {
        rows: parsed.rows.length,
        competitorsCreated,
        ratesCreated,
        duplicates: parsed.rows.length - ratesCreated,
      };
      await recordAudit(tx, actor, {
        action: 'pricing.competitor_rates_imported',
        entityType: 'tenant',
        entityId: actor.tenantId,
        after: { ...summary, batch },
      });
      return { ok: true as const, ...summary };
    });
  }

  competitorSummary(actor: Actor) {
    return this.run(actor, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select p.id, p.name, p.city, p.is_active as "isActive",
                 count(r.id)::int as rates,
                 min(r.stay_date)::text as "firstNight",
                 max(r.stay_date)::text as "lastNight",
                 max(r.captured_at) as "newestCapturedAt",
                 coalesce(array_agg(distinct r.source) filter (where r.source is not null), '{}') as sources
            from competitor_properties p
            left join competitor_rates r on r.tenant_id = p.tenant_id and r.competitor_property_id = p.id
           where p.tenant_id = ${actor.tenantId}
           group by p.id
           order by p.city, p.name
           limit 200`)
      ).rows;
      return { items: rows, liveMarketData: false };
    });
  }
}

function sameExpiry(a: string | null, b: Date | null) {
  return (a === null && b === null) || (a !== null && b !== null && Date.parse(a) === b.getTime());
}

/** "20.0000" → "20", "-12.5000" → "-12.5" (rules store numeric(12,4)). */
export function trimDecimal(v: string): string {
  return v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
