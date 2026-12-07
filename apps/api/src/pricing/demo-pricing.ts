import { and, eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../db/client.js';
import {
  competitorProperties,
  competitorRates,
  pricingProfiles,
  pricingRules,
  units,
} from '../db/schema/index.js';
import { DEMO_COMPETITORS, DEMO_PRICING_RULES } from '../db/seed-data.js';
import { addDays, isoWeekday } from './engine.js';

/** Days of demo competitor rates loaded from today. */
export const DEMO_RATE_DAYS = 120;

function inSeason(date: string, from: string, to: string) {
  const md = date.slice(5);
  return from <= to ? md >= from && md <= to : md >= from || md <= to;
}

/**
 * Example competitor rate for a night: base, weekend uplift, the same seasons as the demo
 * rules and a small deterministic wobble so the median is not flat. Illustrative only.
 */
export function demoCompetitorRate(
  c: { baseRate: number; weekendUplift: number },
  index: number,
  date: string,
  dayIndex: number,
): string {
  let pct = 100;
  const wd = isoWeekday(date);
  if (wd === 5 || wd === 6) pct += c.weekendUplift;
  if (inSeason(date, '12-15', '01-05')) pct += 30;
  if (inSeason(date, '06-15', '09-15')) pct -= 20;
  pct += (((dayIndex * 7 + index * 13) % 5) - 2) * 2;
  const rupees = Math.round((c.baseRate * pct) / 100 / 50) * 50;
  return `${rupees}.00`;
}

/**
 * Demo pricing setup: the sample rules, fictional competitor listings with example rates,
 * and the demo units switched to assisted mode with competitor rates on. Idempotent: rules
 * and competitors already present by name are left as they are (even if edited since).
 * Everything inserted is ordinary, editable workspace data. Works inside a tenant
 * transaction (API) and as the owner role (seed script).
 */
export async function insertDemoPricing(tx: Transaction, tenantId: string, today: string) {
  const existingRules = new Set(
    (
      await tx
        .select({ name: pricingRules.name })
        .from(pricingRules)
        .where(eq(pricingRules.tenantId, tenantId))
    ).map((r) => r.name),
  );
  const newRules = DEMO_PRICING_RULES.filter((r) => !existingRules.has(r.name)).map((r) => ({
    tenantId,
    name: r.name,
    scope: 'tenant' as const,
    ruleType: r.ruleType,
    priority: r.priority,
    adjustmentType: r.adjustmentType,
    adjustmentValue: r.adjustmentValue,
    conditions: r.conditions,
    startDate: r.relativeDates ? addDays(today, r.relativeDates[0]) : null,
    endDate: r.relativeDates ? addDays(today, r.relativeDates[1]) : null,
  }));
  if (newRules.length) await tx.insert(pricingRules).values(newRules);

  let competitorsCreated = 0;
  let ratesCreated = 0;
  for (const [index, c] of DEMO_COMPETITORS.entries()) {
    let [row] = await tx
      .select({ id: competitorProperties.id })
      .from(competitorProperties)
      .where(
        and(
          eq(competitorProperties.tenantId, tenantId),
          eq(competitorProperties.name, c.name),
          eq(competitorProperties.city, c.city),
        ),
      );
    if (!row) {
      [row] = await tx
        .insert(competitorProperties)
        .values({
          tenantId,
          name: c.name,
          city: c.city,
          locality: c.locality,
          propertyType: c.propertyType,
          bedrooms: c.bedrooms,
          notes: 'DEMO DATA. Fictional listing with example rates; not real market data.',
        })
        .returning({ id: competitorProperties.id });
      competitorsCreated++;
    }
    const capturedAt = new Date(`${addDays(today, -c.capturedDaysAgo)}T10:00:00+05:30`);
    const values = Array.from({ length: DEMO_RATE_DAYS }, (_, d) => {
      const stayDate = addDays(today, d);
      return {
        tenantId,
        competitorPropertyId: row!.id,
        stayDate,
        nightlyRate: demoCompetitorRate(c, index, stayDate, d),
        currency: 'INR',
        capturedAt,
        source: 'Demo data (fictional)',
      };
    });
    const inserted = await tx
      .insert(competitorRates)
      .values(values)
      .onConflictDoNothing()
      .returning({ id: competitorRates.id });
    ratesCreated += inserted.length;
  }

  const demoUnits = (
    await tx
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.tenantId, tenantId), eq(units.isDemo, true)))
  ).map((u) => u.id);
  let profilesUpdated = 0;
  if (demoUnits.length) {
    const updated = await tx
      .update(pricingProfiles)
      .set({ mode: 'assisted', useCompetitorRates: true })
      .where(
        and(
          eq(pricingProfiles.tenantId, tenantId),
          inArray(pricingProfiles.unitId, demoUnits),
          eq(pricingProfiles.mode, 'manual'),
        ),
      )
      .returning({ id: pricingProfiles.id });
    profilesUpdated = updated.length;
  }
  return {
    rulesCreated: newRules.length,
    rulesSkipped: DEMO_PRICING_RULES.length - newRules.length,
    competitorsCreated,
    ratesCreated,
    profilesUpdated,
  };
}
