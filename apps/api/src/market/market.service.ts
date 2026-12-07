import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import { todayIn } from '../bookings/dates.js';
import { ApiError } from '../common/errors/api-error.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import {
  competitorProperties,
  competitorRates,
  properties,
  tenants,
  units,
} from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import { addDays, daysBetween, median, rupeesToPaise } from '../pricing/engine.js';
import { paiseToDecimal, PricingService, STALE_DAYS } from '../pricing/pricing.service.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import { parseCompetitorCsv, type CompetitorRow } from './competitor-csv.js';
import { MARKET_PROVIDERS } from './providers/provider.js';
import type {
  ComparisonQuery,
  CreateCompetitorInput,
  ManualRatesInput,
  UpdateCompetitorInput,
} from './schemas.js';

class DryRunDone extends Error {
  constructor(readonly result: unknown) {
    super('dry run');
  }
}

const key = (name: string, city: string | null) =>
  `${name.trim().toLowerCase()}|${(city ?? '').trim().toLowerCase()}`;

/**
 * Market intelligence (playbook Prompt 10): competitor listings entered by the workspace,
 * their rates (typed in or imported by CSV, each with capture time and source), and
 * per-date comparisons. No data is fetched from OTA websites and no live market-data
 * provider is connected (see providers/provider.ts for the contract an authorised one would
 * implement). Nothing here estimates occupancy or ADR.
 */
@Injectable()
export class MarketService {
  constructor(
    @Inject(DATABASE) private readonly handle: DatabaseHandle | null,
    private readonly pricing: PricingService,
  ) {}

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private run<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.db, actor, (tx) => fn(tx));
  }

  private async workspaceClock(tx: Transaction, actor: Actor) {
    const [t] = await tx
      .select({ tz: tenants.defaultTimeZone })
      .from(tenants)
      .where(eq(tenants.id, actor.tenantId));
    const timeZone = t?.tz ?? 'Asia/Kolkata';
    return { timeZone, today: todayIn(timeZone) };
  }

  // ------------------------------------------------------------------ competitors

  listCompetitors(actor: Actor, q: { city?: string; status: 'active' | 'inactive' | 'all' }) {
    return this.run(actor, async (tx) => {
      const { timeZone, today } = await this.workspaceClock(tx, actor);
      const conds: SQL[] = [sql`p.tenant_id = ${actor.tenantId}`];
      if (q.status !== 'all') conds.push(sql`p.is_active = ${q.status === 'active'}`);
      if (q.city) conds.push(sql`lower(p.city) = lower(${q.city})`);
      const rows = (
        await tx.execute(sql`
          select p.id, p.name, p.public_url as "publicUrl", p.city, p.locality,
                 p.latitude::text as latitude, p.longitude::text as longitude,
                 p.property_type as "propertyType", p.bedrooms, p.notes,
                 p.is_active as "isActive", p.created_at as "createdAt",
                 count(r.id)::int as rates,
                 count(r.id) filter (where r.stay_date >= ${today}::date)::int as "upcomingRates",
                 min(r.stay_date)::text as "firstNight",
                 max(r.stay_date)::text as "lastNight",
                 max(r.captured_at) as "lastCapturedAt",
                 coalesce(array_agg(distinct r.source) filter (where r.source is not null), '{}') as sources
            from competitor_properties p
            left join competitor_rates r
              on r.tenant_id = p.tenant_id and r.competitor_property_id = p.id
           where ${sql.join(conds, sql` and `)}
           group by p.id
           order by p.city, p.name
           limit 500`)
      ).rows as {
        id: string;
        lastCapturedAt: string | Date | null;
        [k: string]: unknown;
      }[];
      const cities = (
        await tx.execute(sql`
          select distinct city from properties
           where tenant_id = ${actor.tenantId} and status = 'active' order by city`)
      ).rows as { city: string }[];
      return {
        today,
        staleAfterDays: STALE_DAYS,
        propertyCities: cities.map((c) => c.city),
        items: rows.map((r) => {
          const last = r.lastCapturedAt ? new Date(r.lastCapturedAt) : null;
          const ageDays = last ? daysBetween(todayIn(timeZone, last), today) : null;
          return {
            ...r,
            lastCapturedAt: last?.toISOString() ?? null,
            lastCapturedAgeDays: ageDays,
            stale: ageDays === null || ageDays > STALE_DAYS,
          };
        }),
      };
    });
  }

  private async findCompetitor(tx: Transaction, actor: Actor, id: string) {
    const [row] = await tx
      .select()
      .from(competitorProperties)
      .where(
        and(eq(competitorProperties.tenantId, actor.tenantId), eq(competitorProperties.id, id)),
      );
    if (!row) throw new ApiError('NOT_FOUND', 'Competitor not found');
    return row;
  }

  private async assertUniqueName(
    tx: Transaction,
    actor: Actor,
    name: string,
    city: string,
    exceptId?: string,
  ) {
    const rows = await tx
      .select({ id: competitorProperties.id })
      .from(competitorProperties)
      .where(
        and(
          eq(competitorProperties.tenantId, actor.tenantId),
          sql`lower(${competitorProperties.name}) = lower(${name})`,
          sql`lower(${competitorProperties.city}) = lower(${city})`,
        ),
      );
    if (rows.some((r) => r.id !== exceptId)) {
      throw new ApiError('CONFLICT', 'A competitor with this name already exists in this city', [
        { path: 'name', message: 'already used in this city' },
      ]);
    }
  }

  getCompetitor(actor: Actor, id: string, q: { from?: string; to?: string }) {
    return this.run(actor, async (tx) => {
      const { timeZone, today } = await this.workspaceClock(tx, actor);
      const competitor = await this.findCompetitor(tx, actor, id);
      const from = q.from ?? addDays(today, -30);
      const to = q.to ?? addDays(today, 365);
      const rates = await tx
        .select({
          id: competitorRates.id,
          stayDate: competitorRates.stayDate,
          nightlyRate: competitorRates.nightlyRate,
          currency: competitorRates.currency,
          minStay: competitorRates.minStay,
          capturedAt: competitorRates.capturedAt,
          source: competitorRates.source,
          importBatchId: competitorRates.importBatchId,
        })
        .from(competitorRates)
        .where(
          and(
            eq(competitorRates.tenantId, actor.tenantId),
            eq(competitorRates.competitorPropertyId, id),
            gte(competitorRates.stayDate, from),
            lte(competitorRates.stayDate, to),
          ),
        )
        .orderBy(asc(competitorRates.stayDate), desc(competitorRates.capturedAt))
        .limit(1000);
      const latestFor = new Set<string>();
      return {
        competitor,
        from,
        to,
        staleAfterDays: STALE_DAYS,
        rates: rates.map((r) => {
          const ageDays = daysBetween(todayIn(timeZone, r.capturedAt), today);
          const latest = !latestFor.has(r.stayDate);
          latestFor.add(r.stayDate);
          return { ...r, ageDays, stale: ageDays > STALE_DAYS, latest };
        }),
      };
    });
  }

  createCompetitor(actor: Actor, input: CreateCompetitorInput) {
    return this.run(actor, async (tx) => {
      await this.assertUniqueName(tx, actor, input.name, input.city);
      const [row] = await tx
        .insert(competitorProperties)
        .values({
          tenantId: actor.tenantId,
          name: input.name,
          publicUrl: input.publicUrl ?? null,
          city: input.city,
          locality: input.locality ?? null,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          propertyType: input.propertyType ?? null,
          bedrooms: input.bedrooms ?? null,
          notes: input.notes ?? null,
          isActive: input.isActive ?? true,
        })
        .returning();
      await recordAudit(tx, actor, {
        action: 'market.competitor_created',
        entityType: 'competitor_property',
        entityId: row!.id,
        after: row,
      });
      return row!;
    });
  }

  updateCompetitor(actor: Actor, id: string, input: UpdateCompetitorInput) {
    return this.run(actor, async (tx) => {
      const before = await this.findCompetitor(tx, actor, id);
      const merged = {
        latitude: input.latitude !== undefined ? input.latitude : before.latitude,
        longitude: input.longitude !== undefined ? input.longitude : before.longitude,
      };
      if ((merged.latitude == null) !== (merged.longitude == null)) {
        throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
          { path: 'longitude', message: 'enter both latitude and longitude, or neither' },
        ]);
      }
      if (input.name !== undefined || input.city !== undefined) {
        await this.assertUniqueName(
          tx,
          actor,
          input.name ?? before.name,
          input.city ?? before.city ?? '',
          id,
        );
      }
      const set = Object.fromEntries(
        Object.entries(input).filter(([, v]) => v !== undefined),
      ) as Partial<typeof competitorProperties.$inferInsert>;
      const [after] = await tx
        .update(competitorProperties)
        .set(set)
        .where(
          and(eq(competitorProperties.tenantId, actor.tenantId), eq(competitorProperties.id, id)),
        )
        .returning();
      await recordAudit(tx, actor, {
        action: 'market.competitor_updated',
        entityType: 'competitor_property',
        entityId: id,
        before,
        after,
      });
      return after!;
    });
  }

  addRates(actor: Actor, id: string, input: ManualRatesInput) {
    return this.run(actor, async (tx) => {
      await this.findCompetitor(tx, actor, id);
      const capturedAt = input.capturedAt ? new Date(input.capturedAt) : new Date();
      if (capturedAt.getTime() > Date.now() + 5 * 60_000) {
        throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
          { path: 'capturedAt', message: 'cannot be in the future' },
        ]);
      }
      const nights: string[] = [];
      for (let d = input.from; d <= (input.to ?? input.from); d = addDays(d, 1)) nights.push(d);
      const inserted = await tx
        .insert(competitorRates)
        .values(
          nights.map((stayDate) => ({
            tenantId: actor.tenantId,
            competitorPropertyId: id,
            stayDate,
            nightlyRate: input.nightlyRate,
            currency: input.currency,
            minStay: input.minStay ?? null,
            capturedAt,
            source: input.source,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: competitorRates.id });
      await recordAudit(tx, actor, {
        action: 'market.rates_added',
        entityType: 'competitor_property',
        entityId: id,
        after: { nights: nights.length, created: inserted.length, ...input },
      });
      return { created: inserted.length, duplicates: nights.length - inserted.length };
    });
  }

  // ------------------------------------------------------------------ CSV import

  /**
   * Validate, then (unless dryRun) save. A dry run performs the same writes in a transaction
   * that is rolled back, so the preview's counts are exactly what the import will do.
   */
  async importRates(actor: Actor, text: string, dryRun: boolean) {
    try {
      return await this.run(actor, async (tx) => {
        const clock = await this.workspaceClock(tx, actor);
        const parsed = parseCompetitorCsv(text, clock);
        if (!parsed.ok) return { ok: false as const, dryRun, issues: parsed.issues };
        const result = await this.writeRows(tx, actor, parsed.rows, clock.today);
        const out = {
          ok: true as const,
          dryRun,
          ...result,
          ignoredColumns: parsed.ignoredColumns,
        };
        if (dryRun) throw new DryRunDone(out);
        await recordAudit(tx, actor, {
          action: 'market.rates_imported',
          entityType: 'tenant',
          entityId: actor.tenantId,
          after: {
            batch: result.batch,
            rows: result.rows,
            ratesCreated: result.ratesCreated,
            competitorsCreated: result.newCompetitors.length,
          },
        });
        return out;
      });
    } catch (e) {
      if (e instanceof DryRunDone) return e.result as never;
      throw e;
    }
  }

  private async writeRows(tx: Transaction, actor: Actor, rows: CompetitorRow[], today: string) {
    const existing = await tx
      .select({
        id: competitorProperties.id,
        name: competitorProperties.name,
        city: competitorProperties.city,
        isActive: competitorProperties.isActive,
      })
      .from(competitorProperties)
      .where(eq(competitorProperties.tenantId, actor.tenantId));
    const ids = new Map(existing.map((e) => [key(e.name, e.city), e]));
    const newCompetitors: { name: string; city: string }[] = [];
    for (const r of rows) {
      const k = key(r.name, r.city);
      if (ids.has(k)) continue;
      const [row] = await tx
        .insert(competitorProperties)
        .values({
          tenantId: actor.tenantId,
          name: r.name,
          city: r.city,
          locality: r.locality,
          propertyType: r.propertyType,
          bedrooms: r.bedrooms,
          publicUrl: r.publicUrl,
        })
        .returning({ id: competitorProperties.id });
      ids.set(k, { id: row!.id, name: r.name, city: r.city, isActive: true });
      newCompetitors.push({ name: r.name, city: r.city });
    }
    const batch = randomUUID();
    let ratesCreated = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const inserted = await tx
        .insert(competitorRates)
        .values(
          rows.slice(i, i + 500).map((r) => ({
            tenantId: actor.tenantId,
            competitorPropertyId: ids.get(key(r.name, r.city))!.id,
            stayDate: r.stayDate,
            nightlyRate: r.nightlyRate,
            currency: r.currency,
            minStay: r.minStay,
            capturedAt: r.capturedAt,
            source: r.source,
            importBatchId: batch,
          })),
        )
        .onConflictDoNothing()
        .returning({ id: competitorRates.id });
      ratesCreated += inserted.length;
    }

    // Warnings: things that make rows unusable for comparisons or pricing.
    const props = await tx
      .select({ city: properties.city, currency: properties.currency })
      .from(properties)
      .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.status, 'active')));
    const cityCurrencies = new Map<string, Set<string>>();
    for (const p of props) {
      const c = p.city.toLowerCase();
      cityCurrencies.set(c, (cityCurrencies.get(c) ?? new Set()).add(p.currency));
    }
    const warnings: string[] = [];
    const noProperty = [...new Set(rows.map((r) => r.city))].filter(
      (c) => !cityCurrencies.has(c.toLowerCase()),
    );
    if (noProperty.length) {
      warnings.push(
        `No property of yours is in ${noProperty.join(', ')}: those rates will not appear in comparisons or pricing.`,
      );
    }
    const otherCurrency = rows.filter((r) => {
      const set = cityCurrencies.get(r.city.toLowerCase());
      return set && !set.has(r.currency);
    }).length;
    if (otherCurrency) {
      warnings.push(
        `${otherCurrency} row${otherCurrency === 1 ? ' is' : 's are'} in a currency different from your properties in that city and will be left out of comparisons and pricing (no conversion is made).`,
      );
    }
    const stale = rows.filter(
      (r) => daysBetween(r.capturedAt.toISOString().slice(0, 10), today) > STALE_DAYS,
    ).length;
    if (stale) {
      warnings.push(
        `${stale} row${stale === 1 ? ' was' : 's were'} captured more than ${STALE_DAYS} days ago: they will be marked stale, and competitor pricing rules ignore stale rates.`,
      );
    }
    const inactive = [...new Set(rows.map((r) => key(r.name, r.city)))].filter(
      (k) => ids.get(k)?.isActive === false,
    ).length;
    if (inactive) {
      warnings.push(
        `${inactive} listing${inactive === 1 ? ' is' : 's are'} switched off: their rates are stored but not used until switched on.`,
      );
    }
    const pastStays = rows.filter((r) => r.stayDate < today).length;
    if (pastStays)
      warnings.push(
        `${pastStays} row${pastStays === 1 ? ' is' : 's are'} for past nights (kept as history).`,
      );

    return {
      batch,
      rows: rows.length,
      ratesCreated,
      duplicates: rows.length - ratesCreated,
      newCompetitors,
      warnings,
      sample: rows.slice(0, 20).map((r) => ({
        row: r.row,
        name: r.name,
        city: r.city,
        stayDate: r.stayDate,
        nightlyRate: r.nightlyRate,
        currency: r.currency,
        minStay: r.minStay,
        capturedAt: r.capturedAt.toISOString(),
        source: r.source,
      })),
    };
  }

  // ------------------------------------------------------------------ comparison

  async comparison(actor: Actor, q: ComparisonQuery) {
    // Your prices come from the pricing service (its own transaction), before ours.
    const yours = q.unitId
      ? await this.pricing.calendar(actor, { unitId: q.unitId, from: q.from, to: q.to })
      : null;
    return this.run(actor, async (tx) => {
      const [property] = await tx
        .select({
          id: properties.id,
          name: properties.name,
          city: properties.city,
          currency: properties.currency,
          timeZone: properties.timeZone,
        })
        .from(properties)
        .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.id, q.propertyId)));
      if (!property) throw new ApiError('NOT_FOUND', 'Property not found');
      if (q.unitId) {
        const [u] = await tx
          .select({ id: units.id })
          .from(units)
          .where(
            and(
              eq(units.tenantId, actor.tenantId),
              eq(units.id, q.unitId),
              eq(units.propertyId, property.id),
            ),
          );
        if (!u) throw new ApiError('NOT_FOUND', 'Unit not found in this property');
      }
      const today = todayIn(property.timeZone);
      const comps = await tx
        .select({
          id: competitorProperties.id,
          name: competitorProperties.name,
          locality: competitorProperties.locality,
          propertyType: competitorProperties.propertyType,
          bedrooms: competitorProperties.bedrooms,
          publicUrl: competitorProperties.publicUrl,
        })
        .from(competitorProperties)
        .where(
          and(
            eq(competitorProperties.tenantId, actor.tenantId),
            eq(competitorProperties.isActive, true),
            sql`lower(${competitorProperties.city}) = lower(${property.city})`,
            ...(q.bedrooms !== undefined ? [eq(competitorProperties.bedrooms, q.bedrooms)] : []),
          ),
        )
        .orderBy(asc(competitorProperties.name));
      const compIds = comps.map((c) => c.id);
      const obs = compIds.length
        ? ((
            await tx.execute(sql`
              select distinct on (r.competitor_property_id, r.stay_date)
                     r.competitor_property_id::text as cid, r.stay_date::text as date,
                     r.nightly_rate::text as rate, r.currency, r.min_stay as "minStay",
                     r.captured_at as "capturedAt", r.source
                from competitor_rates r
               where r.tenant_id = ${actor.tenantId}
                 and r.competitor_property_id in (${sql.join(
                   compIds.map((i) => sql`${i}::uuid`),
                   sql`, `,
                 )})
                 and r.stay_date >= ${q.from}::date and r.stay_date < ${q.to}::date
               order by r.competitor_property_id, r.stay_date, r.captured_at desc`)
          ).rows as {
            cid: string;
            date: string;
            rate: string;
            currency: string;
            minStay: number | null;
            capturedAt: string | Date;
            source: string;
          }[])
        : [];

      const yourDay = new Map(yours?.days.map((d) => [d.date, d]) ?? []);

      let otherCurrency = 0;
      let lastCaptured: Date | null = null;
      const cells = new Map<string, Map<string, unknown>>();
      const byDate = new Map<string, { paise: bigint; stale: boolean }[]>();
      for (const o of obs) {
        if (o.currency !== property.currency) {
          otherCurrency++;
          continue;
        }
        const captured = new Date(o.capturedAt);
        if (!lastCaptured || captured > lastCaptured) lastCaptured = captured;
        const ageDays = daysBetween(todayIn(property.timeZone, captured), today);
        const stale = ageDays > STALE_DAYS;
        const row = cells.get(o.date) ?? new Map();
        row.set(o.cid, {
          rate: o.rate,
          minStay: o.minStay,
          capturedAt: captured.toISOString(),
          ageDays,
          stale,
          source: o.source,
        });
        cells.set(o.date, row);
        byDate.set(o.date, [
          ...(byDate.get(o.date) ?? []),
          { paise: rupeesToPaise(o.rate), stale },
        ]);
      }

      const days: unknown[] = [];
      for (let d = q.from; d < q.to; d = addDays(d, 1)) {
        const list = byDate.get(d) ?? [];
        const values = list.map((x) => x.paise).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const fresh = list.filter((x) => !x.stale).map((x) => x.paise);
        const yd = yourDay.get(d);
        days.push({
          date: d,
          count: values.length,
          staleCount: list.length - fresh.length,
          low: values.length ? paiseToDecimal(values[0]!) : null,
          median: values.length ? paiseToDecimal(median(values)!) : null,
          high: values.length ? paiseToDecimal(values.at(-1)!) : null,
          freshMedian: fresh.length ? paiseToDecimal(median(fresh)!) : null,
          yourPrice: yd?.price ?? null,
          yourRecommended: yd?.recommended ?? null,
          rates: Object.fromEntries(cells.get(d) ?? []),
        });
      }
      const lastAge = lastCaptured
        ? daysBetween(todayIn(property.timeZone, lastCaptured), today)
        : null;
      return {
        property,
        unit: yours ? { id: yours.unit.id, code: yours.unit.code, name: yours.unit.name } : null,
        from: q.from,
        to: q.to,
        today,
        staleAfterDays: STALE_DAYS,
        currency: property.currency,
        competitors: comps,
        days,
        summary: {
          competitors: comps.length,
          observations: obs.length - otherCurrency,
          otherCurrencyExcluded: otherCurrency,
          lastCapturedAt: (lastCaptured as Date | null)?.toISOString() ?? null,
          lastCapturedAgeDays: lastAge,
          stale: lastAge === null || lastAge > STALE_DAYS,
        },
        /** Never true until an authorised provider adapter is connected. */
        liveMarketData: false,
      };
    });
  }

  providers() {
    return {
      providers: MARKET_PROVIDERS.map((p) => ({
        key: p.key,
        name: p.name,
        documentationUrl: p.documentationUrl,
        metrics: p.metrics,
      })),
      connected: [] as string[],
      liveMarketData: false,
    };
  }
}
