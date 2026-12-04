import { runMigrations } from '../../src/db/migrate.js';

export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_MIGRATION_URL;
  if (url) await runMigrations(url);
}
