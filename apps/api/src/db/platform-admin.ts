import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { createDatabase } from './client.js';
import { platformAdmins, users } from './schema/index.js';

/**
 * Super-admin management (docs/BILLING.md). Deliberately command-line only, run by whoever
 * operates the servers with the owner-role connection; the API can never make someone a
 * super-admin.
 *
 *   pnpm --filter @bloomstone/api platform:admin list
 *   pnpm --filter @bloomstone/api platform:admin grant someone@example.com "Founder"
 *   pnpm --filter @bloomstone/api platform:admin revoke someone@example.com
 *
 * The person must already have signed up.
 */
export async function platformAdmin(
  url: string,
  command: string,
  email?: string,
  note?: string,
): Promise<string[]> {
  const handle = createDatabase(url, { max: 1 });
  try {
    const db = handle.db;
    if (command === 'list') {
      const rows = await db
        .select({ email: users.email, note: platformAdmins.note, since: platformAdmins.createdAt })
        .from(platformAdmins)
        .innerJoin(users, eq(users.id, platformAdmins.userId));
      return rows.map(
        (r) => `${r.email}${r.note ? ` (${r.note})` : ''} since ${r.since.toISOString()}`,
      );
    }
    if (!email || !['grant', 'revoke'].includes(command)) {
      throw new Error('Usage: platform:admin list | grant <email> [note] | revoke <email>');
    }
    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = lower(${email})`);
    if (!user) throw new Error(`No user with email ${email}. They must sign up first.`);
    if (command === 'grant') {
      await db
        .insert(platformAdmins)
        .values({ userId: user.id, note: note ?? null })
        .onConflictDoNothing();
      return [`${email} is a super-admin.`];
    }
    await db.delete(platformAdmins).where(eq(platformAdmins.userId, user.id));
    return [`${email} is no longer a super-admin.`];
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
  const [command = 'list', email, note] = process.argv.slice(2);
  platformAdmin(url, command, email, note)
    .then((lines) => console.warn(lines.length ? lines.join('\n') : 'No super-admins.'))
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
