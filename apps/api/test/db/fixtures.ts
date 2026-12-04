import { randomUUID } from 'node:crypto';
import { createDatabase, type DatabaseHandle } from '../../src/db/client.js';
import { tenantMemberships, tenants, users } from '../../src/db/schema/index.js';

export interface World {
  owner: DatabaseHandle; // owner role: fixtures and out-of-band verification only
  app: DatabaseHandle; // app role: the code under test
  tenantA: typeof tenants.$inferSelect;
  tenantB: typeof tenants.$inferSelect;
  userA: typeof users.$inferSelect; // member of A only
  userB: typeof users.$inferSelect; // member of B only
  userShared: typeof users.$inferSelect; // member of A and B
  membershipA: typeof tenantMemberships.$inferSelect;
  membershipB: typeof tenantMemberships.$inferSelect;
}

/** Creates two isolated tenants with unique slugs, so runs never collide. */
export async function createWorld(appUrl: string, ownerUrl: string): Promise<World> {
  const owner = createDatabase(ownerUrl, { max: 2 });
  const app = createDatabase(appUrl, { max: 1 }); // max 1: proves context never leaks across reuse
  const run = randomUUID().slice(0, 8);

  const [tenantA, tenantB] = await owner.db
    .insert(tenants)
    .values([
      { name: `Tenant A ${run}`, slug: `test-a-${run}` },
      { name: `Tenant B ${run}`, slug: `test-b-${run}` },
    ])
    .returning();
  const [userA, userB, userShared] = await owner.db
    .insert(users)
    .values([
      { email: `a-${run}@example.test`, displayName: 'User A' },
      { email: `b-${run}@example.test`, displayName: 'User B' },
      { email: `shared-${run}@example.test`, displayName: 'Shared User' },
    ])
    .returning();
  const [membershipA, membershipB] = await owner.db
    .insert(tenantMemberships)
    .values([
      { tenantId: tenantA!.id, userId: userA!.id, role: 'owner' },
      { tenantId: tenantB!.id, userId: userB!.id, role: 'owner' },
      { tenantId: tenantA!.id, userId: userShared!.id, role: 'manager' },
      { tenantId: tenantB!.id, userId: userShared!.id, role: 'read_only' },
    ])
    .returning();

  return {
    owner,
    app,
    tenantA: tenantA!,
    tenantB: tenantB!,
    userA: userA!,
    userB: userB!,
    userShared: userShared!,
    membershipA: membershipA!,
    membershipB: membershipB!,
  };
}

/** Asserts a DB call fails with the given PostgreSQL error (Drizzle wraps it in `cause`). */
export async function expectPgError(
  work: Promise<unknown>,
  expected: { message: RegExp; code?: string },
): Promise<void> {
  let caught: unknown;
  try {
    await work;
  } catch (err) {
    caught = err;
  }
  if (!caught) throw new Error(`Expected a PostgreSQL error matching ${expected.message}`);
  const pgErr = ((caught as { cause?: unknown }).cause ?? caught) as {
    message?: string;
    code?: string;
  };
  if (!expected.message.test(pgErr.message ?? '')) {
    throw new Error(`Expected error matching ${expected.message}, got: ${pgErr.message}`);
  }
  if (expected.code && pgErr.code !== expected.code) {
    throw new Error(`Expected SQLSTATE ${expected.code}, got ${pgErr.code} (${pgErr.message})`);
  }
}

/** SQLSTATE 42501 insufficient_privilege: raised for RLS violations and the audit trigger. */
export const RLS_VIOLATION = { message: /row-level security/i, code: '42501' };
export const APPEND_ONLY = { message: /append-only/, code: '42501' };
