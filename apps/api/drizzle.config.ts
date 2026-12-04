import { defineConfig } from 'drizzle-kit';

// `drizzle-kit generate` only reads the schema; it does not connect to a database.
// Migrations are applied with `pnpm db:migrate` (src/db/migrate.ts) using the owner role.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
