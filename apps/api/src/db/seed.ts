import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { createDatabase, type Transaction } from './client.js';
import {
  amenities,
  auditLogs,
  channels,
  plans,
  pricingProfiles,
  properties,
  propertyAmenities,
  ratePlans,
  subscriptions,
  tenantMemberships,
  tenants,
  unitAmenities,
  units,
  users,
} from './schema/index.js';
import { AMENITY_SEED, CHANNEL_SEED, PLAN_SEED, PROPERTY_SEED } from './seed-data.js';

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
}

/** Global catalogues (plans, channel registry). Idempotent: inserts missing rows only. */
export async function seedPlatform(tx: Transaction): Promise<void> {
  await tx
    .insert(plans)
    .values([...PLAN_SEED])
    .onConflictDoNothing({ target: plans.code });
  await tx
    .insert(channels)
    .values(CHANNEL_SEED.map((c) => ({ ...c, capabilities: { ...c.capabilities } })))
    .onConflictDoNothing({ target: channels.key });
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

      const [starter] = await tx.select().from(plans).where(eq(plans.code, 'starter'));
      await tx
        .insert(subscriptions)
        .values({
          tenantId,
          planId: starter!.id,
          status: 'trialing',
          trialEndsAt: sql`now() + interval '30 days'`,
        })
        .onConflictDoNothing();

      await tx
        .insert(amenities)
        .values(AMENITY_SEED.map((a) => ({ ...a, tenantId })))
        .onConflictDoNothing();
      const amenityRows = await tx.select().from(amenities).where(eq(amenities.tenantId, tenantId));
      const amenityId = (key: string) => amenityRows.find((a) => a.key === key)!.id;

      for (const p of PROPERTY_SEED) {
        const { units: unitSeeds, amenities: amenityKeys, ...propertyValues } = p;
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
              ['wifi', 'air_conditioning', 'kitchen'].map((k) => ({
                tenantId,
                unitId: u.id,
                amenityId: amenityId(k),
              })),
            ),
          )
          .onConflictDoNothing();
        await tx
          .insert(ratePlans)
          .values(
            unitRows.map((u) => ({
              tenantId,
              unitId: u.id,
              code: 'STANDARD',
              name: 'Standard',
              isDefault: true,
              currency: p.currency,
            })),
          )
          .onConflictDoNothing();
        await tx
          .insert(pricingProfiles)
          .values(
            unitRows.map((u) => ({
              tenantId,
              unitId: u.id,
              currency: p.currency,
              mode: 'manual' as const,
            })),
          )
          .onConflictDoNothing();
      }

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
        })
        .from(tenants)
        .where(eq(tenants.id, tenantId));

      return {
        tenant: tenant!,
        owner: owner!,
        propertyCount: counts!.propertyCount,
        unitCount: counts!.unitCount,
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
        `Seeded DEMO tenant ${r.tenant.slug} (${r.tenant.id}): ${r.propertyCount} properties, ${r.unitCount} units.`,
      ),
    )
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}
