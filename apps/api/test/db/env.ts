/**
 * DB integration tests need a real PostgreSQL prepared by scripts/db/setup-local.sh.
 *   TEST_DATABASE_URL            app role   (subject to RLS)
 *   TEST_DATABASE_MIGRATION_URL  owner role (migrations, fixtures)
 * If unset they are skipped with a warning, unless REQUIRE_DB_TESTS=1 (CI, `pnpm test:db`),
 * in which case missing configuration fails the run.
 */
export const appUrl = process.env.TEST_DATABASE_URL;
export const ownerUrl = process.env.TEST_DATABASE_MIGRATION_URL;
export const dbConfigured = Boolean(appUrl && ownerUrl);

if (!dbConfigured) {
  if (process.env.REQUIRE_DB_TESTS === '1') {
    throw new Error(
      'REQUIRE_DB_TESTS=1 but TEST_DATABASE_URL / TEST_DATABASE_MIGRATION_URL are not set',
    );
  }
  console.warn('[db tests] SKIPPED: TEST_DATABASE_URL / TEST_DATABASE_MIGRATION_URL not set');
}
