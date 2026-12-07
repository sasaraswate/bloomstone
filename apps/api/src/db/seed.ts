import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { createDatabase, type Transaction } from './client.js';
import {
  auditLogs,
  channels,
  plans,
  properties,
  propertyAmenities,
  subscriptions,
  tenantMemberships,
  tenants,
  unitAmenities,
  units,
  users,
} from './schema/index.js';
import { insertDemoBookings } from '../bookings/demo-bookings.js';
import { todayIn } from '../bookings/dates.js';
import { insertDemoExpenses } from '../finance/demo-expenses.js';
import { insertDemoPricing } from '../pricing/demo-pricing.js';
import { createUnitDefaults, ensureAmenityCatalogue } from './inventory-defaults.js';
import { CHANNEL_SEED, PLAN_SEED, PROPERTY_SEED } from './seed-data.js';

export interface SeedOptions {
  tenantName: string;
  tenantSlug: string;
  ownerEmail: string;
  ownerName: string;
}

export interface SeedResult {
  tenant: typeof tenants.$inferSelect;
  owner: typeof users.$inferSelect;
  propertyCount: number;
  unitCount: number;
  bookingCount: number;
  demoBookingsCreated: number;
  demoPricingRulesCreated: number;
  demoExpensesCreated: number;
}

/** Global catalogues (plans, channel registry). Idempotent: inserts missing rows only. */
export async function seedPlatform(tx: Transaction): Promise<void> {
  await tx
    .insert(plans)
    .values([...PLAN_SEED])
    .onConflictDoNothing({ target: plans.code });
  await tx
    .insert(channels)
    .values(CHANNEL_SEED)
    // The catalogue follows the code: re-seeding updates names, status and capabilities.
    .onConflictDoUpdate({
      target: channels.key,
      set: {
        name: sql`excluded.name`,
        kind: sql`excluded.kind`,
        integrationStatus: sql`excluded.integration_status`,
        capabilities: sql`excluded.capabilities`,
        sortOrder: sql`excluded.sort_order`,
        updatedAt: sql`now()`,
      },
    });
}

/**
 * Idempotent demo seed: platform catalogues + one demo tenant with the Bloomstone pilot
 * inventory, owner user, trial subscription, amenities, default rate plans and manual pricing
 * profiles. Runs as the owner role (platform operation). Never overwrites edited rows.
 */
export async function seed(connectionString: string, opts: SeedOptions): Promise<SeedResult> {
  const handle = createDatabase(connectionString, { max: 1 });
  try {
    return await handle.db.transaction(async (tx) => {
      await seedPlatform(tx);

      await tx
        .insert(tenants)
        .values({ name: opts.tenantName, slug: opts.tenantSlug, status: 'trial', isDemo: true })
        .onConflictDoNothing({ target: tenants.slug });
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.slug, opts.tenantSlug));
      const tenantId = tenant!.id;

      await tx
        .insert(users)
        .values({ email: opts.ownerEmail, displayName: opts.ownerName })
        .onConflictDoNothing();
      const [owner] = await tx
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = lower(${opts.ownerEmail})`);

      const newMembership = await tx
        .insert(tenantMemberships)
        .values({ tenantId, userId: owner!.id, role: 'owner' })
        .onConflictDoNothing()
        .returning();

      // The demo workspace trials the largest example plan so every feature can be shown.
      // A super-admin can change it like any other workspace's subscription.
      const [business] = await tx.select().from(plans).where(eq(plans.code, 'business'));
      const [hasSubscription] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(eq(subscriptions.tenantId, tenantId))
        .limit(1);
      if (!hasSubscription) {
        await tx.insert(subscriptions).values({
          tenantId,
          planId: business!.id,
          status: 'trialing',
          trialEndsAt: sql`now() + interval '30 days'`,
          currentPeriodStart: sql`now()`,
          currentPeriodEnd: sql`now() + interval '30 days'`,
        });
      }

      const amenityRows = await ensureAmenityCatalogue(tx, tenantId);
      const amenityId = (key: string) => amenityRows.find((a) => a.key === key)!.id;

      for (const p of PROPERTY_SEED) {
        const {
          units: unitSeeds,
          amenities: amenityKeys,
          unitAmenities: unitKeys,
          ...propertyValues
        } = p;
        await tx
          .insert(properties)
          .values({ ...propertyValues, tenantId, isDemo: true })
          .onConflictDoNothing();
        const [property] = await tx
          .select()
          .from(properties)
          .where(and(eq(properties.tenantId, tenantId), eq(properties.code, p.code)));

        await tx
          .insert(propertyAmenities)
          .values(
            amenityKeys.map((k) => ({
              tenantId,
              propertyId: property!.id,
              amenityId: amenityId(k),
            })),
          )
          .onConflictDoNothing();

        await tx
          .insert(units)
          .values(
            unitSeeds.map((u) => ({ ...u, tenantId, propertyId: property!.id, isDemo: true })),
          )
          .onConflictDoNothing();
        const unitRows = await tx
          .select()
          .from(units)
          .where(
            and(
              eq(units.tenantId, tenantId),
              eq(units.propertyId, property!.id),
              inArray(
                units.code,
                unitSeeds.map((u) => u.code),
              ),
            ),
          );

        await tx
          .insert(unitAmenities)
          .values(
            unitRows.flatMap((u) =>
              unitKeys.map((k) => ({
                tenantId,
                unitId: u.id,
                amenityId: amenityId(k),
              })),
            ),
          )
          .onConflictDoNothing();
        await createUnitDefaults(
          tx,
          tenantId,
          p.currency,
          unitRows.map((u) => u.id),
        );
      }

      // Demo reservations on the sample units (skipped when already present).
      const demo = await insertDemoBookings(tx, tenantId, null);
      // Demo pricing rules and fictional competitor rates (skipped when already present).
      const pricing = await insertDemoPricing(tx, tenantId, todayIn('Asia/Kolkata'));
      // Demo expenses so reports show operating profit (skipped when already present).
      const expensesSeed = await insertDemoExpenses(tx, tenantId, null);

      if (newMembership.length > 0) {
        await tx.insert(auditLogs).values({
          tenantId,
          actorUserId: null,
          action: 'tenant.seeded',
          entityType: 'tenant',
          entityId: tenantId,
          after: { name: tenant!.name, slug: tenant!.slug, demo: true, ownerUserId: owner!.id },
        });
      }

      const [counts] = await tx
        .select({
          propertyCount: sql<number>`(select count(*)::int from properties where tenant_id = ${tenantId})`,
          unitCount: sql<number>`(select count(*)::int from units where tenant_id = ${tenantId})`,
          bookingCount: sql<number>`(select count(*)::int from bookings where tenant_id = ${tenantId})`,
        })
        .from(tenants)
        .where(eq(tenants.id, tenantId));

      return {
        tenant: tenant!,
        owner: owner!,
        propertyCount: counts!.propertyCount,
        unitCount: counts!.unitCount,
        bookingCount: counts!.bookingCount,
        demoBookingsCreated: demo.created.length,
        demoPricingRulesCreated: pricing.rulesCreated,
        demoExpensesCreated: expensesSeed.created,
      };
    });
  } finally {
    await handle.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url) {
    console.error('DATABASE_MIGRATION_URL is required (owner role connection string).');
    process.exit(1);
  }
  seed(url, {
    tenantName: process.env.SEED_TENANT_NAME ?? 'Bloomstone Stays (Demo)',
    tenantSlug: process.env.SEED_TENANT_SLUG ?? 'bloomstone-demo',
    ownerEmail: process.env.SEED_OWNER_EMAIL ?? 'owner@example.com',
    ownerName: process.env.SEED_OWNER_NAME ?? 'Pilot Owner',
  })
    .then((r) =>
      console.warn(
        `Seeded DEMO tenant ${r.tenant.slug} (${r.tenant.id}): ${r.propertyCount} properties, ${r.unitCount} units, ${r.bookingCount} bookings.`,
      ),
    )
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}
