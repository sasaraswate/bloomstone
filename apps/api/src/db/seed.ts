import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createDatabase } from './client.js';
import { auditLogs, tenantMemberships, tenants, users } from './schema/index.js';

export interface SeedOptions {
  tenantName: string;
  tenantSlug: string;
  ownerEmail: string;
  ownerName: string;
}

/**
 * Idempotent development/pilot seed. Runs as the owner role (a platform operation),
 * because the app role is not allowed to create tenants or users.
 * Properties/units are seeded in the properties milestone.
 */
export async function seed(connectionString: string, opts: SeedOptions) {
  const handle = createDatabase(connectionString, { max: 1 });
  try {
    return await handle.db.transaction(async (tx) => {
      await tx
        .insert(tenants)
        .values({ name: opts.tenantName, slug: opts.tenantSlug, status: 'active' })
        .onConflictDoNothing({ target: tenants.slug });
      const [tenant] = await tx
        .select()
        .from(tenants)
        .where(sql`${tenants.slug} = ${opts.tenantSlug}`);

      await tx
        .insert(users)
        .values({ email: opts.ownerEmail, displayName: opts.ownerName })
        .onConflictDoNothing();
      const [user] = await tx
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = lower(${opts.ownerEmail})`);

      const inserted = await tx
        .insert(tenantMemberships)
        .values({ tenantId: tenant!.id, userId: user!.id, role: 'owner' })
        .onConflictDoNothing()
        .returning();

      if (inserted.length > 0) {
        await tx.insert(auditLogs).values({
          tenantId: tenant!.id,
          actorUserId: null,
          action: 'tenant.seeded',
          entityType: 'tenant',
          entityId: tenant!.id,
          after: { name: tenant!.name, slug: tenant!.slug, ownerUserId: user!.id },
        });
      }
      return { tenant: tenant!, owner: user! };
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
    tenantName: process.env.SEED_TENANT_NAME ?? 'Bloomstone Stays',
    tenantSlug: process.env.SEED_TENANT_SLUG ?? 'bloomstone-stays',
    ownerEmail: process.env.SEED_OWNER_EMAIL ?? 'owner@example.com',
    ownerName: process.env.SEED_OWNER_NAME ?? 'Pilot Owner',
  })
    .then(({ tenant }) => console.warn(`Seeded tenant ${tenant.slug} (${tenant.id}).`))
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}
