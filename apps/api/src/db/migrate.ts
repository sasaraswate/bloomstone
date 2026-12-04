import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from './client.js';

export const MIGRATIONS_FOLDER = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../drizzle',
);

/** Apply pending migrations. Must use the owner role (DATABASE_MIGRATION_URL). */
export async function runMigrations(connectionString: string): Promise<void> {
  const handle = createDatabase(connectionString, { max: 1 });
  try {
    await migrate(handle.db, { migrationsFolder: MIGRATIONS_FOLDER });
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
  runMigrations(url)
    .then(() => console.warn('Migrations applied.'))
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}
