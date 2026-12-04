import { and, eq, inArray } from 'drizzle-orm';
import type { Transaction } from './client.js';
import { amenities, pricingProfiles, ratePlans } from './schema/index.js';
import { AMENITY_SEED } from './seed-data.js';

/**
 * Shared by the demo seed and the properties API so both create inventory the same way.
 * Callers run inside a tenant transaction (withTenant) or as the owner role (seed).
 */

/** Make sure the tenant has the default amenity catalogue (missing keys only). */
export async function ensureAmenityCatalogue(tx: Transaction, tenantId: string) {
  await tx
    .insert(amenities)
    .values(AMENITY_SEED.map((a) => ({ ...a, tenantId })))
    .onConflictDoNothing();
  return tx.select().from(amenities).where(eq(amenities.tenantId, tenantId));
}

/** Resolve amenity keys to ids; unknown keys are returned so callers can reject them. */
export async function amenityIdsByKey(tx: Transaction, tenantId: string, keys: readonly string[]) {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return { ids: [] as string[], unknown: [] as string[] };
  const rows = await tx
    .select({ id: amenities.id, key: amenities.key })
    .from(amenities)
    .where(and(eq(amenities.tenantId, tenantId), inArray(amenities.key, unique)));
  const found = new Map(rows.map((r) => [r.key, r.id]));
  return {
    ids: unique.flatMap((k) => (found.has(k) ? [found.get(k)!] : [])),
    unknown: unique.filter((k) => !found.has(k)),
  };
}

/**
 * Every new unit gets a default "Standard" rate plan and a manual pricing profile in the
 * property's currency, so it can be priced and booked straight away. Idempotent.
 */
export async function createUnitDefaults(
  tx: Transaction,
  tenantId: string,
  currency: string,
  unitIds: readonly string[],
) {
  if (unitIds.length === 0) return;
  await tx
    .insert(ratePlans)
    .values(
      unitIds.map((unitId) => ({
        tenantId,
        unitId,
        code: 'STANDARD',
        name: 'Standard',
        isDefault: true,
        currency,
      })),
    )
    .onConflictDoNothing();
  await tx
    .insert(pricingProfiles)
    .values(unitIds.map((unitId) => ({ tenantId, unitId, currency, mode: 'manual' as const })))
    .onConflictDoNothing();
}
