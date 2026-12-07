/**
 * DB integration tests need a real PostgreSQL prepared by scripts/db/setup-local.sh.
 *   TEST_DATABASE_URL            app role   (subject to RLS)
 *   TEST_DATABASE_MIGRATION_URL  owner role (migrations, fixtures)
 *   TEST_DATABASE_AUTH_URL       auth role  (Better Auth; needed by the auth tests)
 *   TEST_DATABASE_PLATFORM_URL   platform role (billing and super-admin; needed with the auth tests)
 * If unset they are skipped with a warning, unless REQUIRE_DB_TESTS=1 (CI, `pnpm test:db`),
 * in which case missing configuration fails the run.
 */
export const appUrl = process.env.TEST_DATABASE_URL;
export const ownerUrl = process.env.TEST_DATABASE_MIGRATION_URL;
export const authUrl = process.env.TEST_DATABASE_AUTH_URL;
export const platformUrl = process.env.TEST_DATABASE_PLATFORM_URL;
export const dbConfigured = Boolean(appUrl && ownerUrl);
export const authConfigured = Boolean(dbConfigured && authUrl && platformUrl);

if (!dbConfigured) {
  if (process.env.REQUIRE_DB_TESTS === '1') {
    throw new Error(
      'REQUIRE_DB_TESTS=1 but TEST_DATABASE_URL / TEST_DATABASE_MIGRATION_URL are not set',
    );
  }
  console.warn('[db tests] SKIPPED: TEST_DATABASE_URL / TEST_DATABASE_MIGRATION_URL not set');
}

if (dbConfigured && (!authUrl || !platformUrl)) {
  if (process.env.REQUIRE_DB_TESTS === '1') {
    throw new Error(
      'REQUIRE_DB_TESTS=1 but TEST_DATABASE_AUTH_URL / TEST_DATABASE_PLATFORM_URL is not set',
    );
  }
  console.warn('[db tests] auth tests SKIPPED: TEST_DATABASE_AUTH_URL not set');
}
