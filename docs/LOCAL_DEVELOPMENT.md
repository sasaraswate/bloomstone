# Local development

Everything runs on your machine with free, open-source tools. No external accounts or
paid services are needed.

## 1. Prerequisites

| Tool        | Version                               | Check                                        |
| ----------- | ------------------------------------- | -------------------------------------------- |
| Node.js     | 22.12+ (see `.nvmrc`)                 | `node -v`                                    |
| pnpm        | 10 (`corepack enable`)                | `pnpm -v`                                    |
| PostgreSQL  | 16, via Docker **or** a local install | `docker compose version` or `psql --version` |
| psql client | any recent                            | `psql --version`                             |

## 2. First-time setup

```bash
pnpm install
cp .env.example .env                      # local-only values; never commit .env
docker compose up -d                      # PostgreSQL 16 on localhost:5432 (skip if installed locally)
scripts/db/setup-local.sh                 # roles + databases: bloomstone, bloomstone_test
set -a; . ./.env; set +a                  # load env vars into this shell
pnpm --filter @bloomstone/api db:migrate  # apply migrations (owner role)
pnpm --filter @bloomstone/api db:seed     # demo tenant 'bloomstone-demo' + 11 pilot units (idempotent)
```

Using a local PostgreSQL instead of Docker: run the setup script with your superuser
connection, e.g. `ADMIN_URL=postgresql://postgres:<password>@localhost:5432/postgres scripts/db/setup-local.sh`.

## 3. Run the apps

In two terminals:

```bash
pnpm dev:api    # http://localhost:3001  (rebuilds and restarts on change; reads ../../.env)
pnpm dev:web    # http://localhost:3000  (redirects to /dashboard)
```

The dashboard's **System status** card shows whether the web app can reach the API and the
API can reach the database.

| URL                                | What                                                   |
| ---------------------------------- | ------------------------------------------------------ |
| http://localhost:3000              | Web app (app shell, placeholder pages)                 |
| http://localhost:3001/health       | API liveness (no dependencies)                         |
| http://localhost:3001/health/ready | API readiness incl. database (`503` if the DB is down) |
| http://localhost:3001/api/v1/...   | Business API routes (none yet)                         |

## 4. Checks (same as CI)

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test                                  # DB tests skip with a warning unless TEST_DATABASE_* are set
pnpm --filter @bloomstone/api test:db      # DB tests only; fails if the test DB is not configured
pnpm build
pnpm check                                 # all of the above in order
```

`next build` refuses `NODE_ENV=development`; don't export `NODE_ENV` in your shell.

## 5. Database workflow

Schema, policies and enforced rules are described in [DATABASE.md](DATABASE.md).

- Schema: `apps/api/src/db/schema/`. After changes: `pnpm --filter @bloomstone/api db:generate`,
  review and commit the SQL in `apps/api/drizzle/`.
- Security SQL (RLS policies, triggers): `pnpm --filter @bloomstone/api exec drizzle-kit generate --custom --name <name>`.
- Every tenant-owned table needs `tenant_id`, RLS enabled and policies **in the same migration**;
  a test fails otherwise.
- Tenant data is only accessed through `withTenant()` (ADR 0002).
- Reset local data (destructive, local only): `docker compose down -v`, then repeat step 2.

## 6. API conventions

- **Errors** always look like
  `{"error":{"code":"VALIDATION_FAILED","message":"…","details":[…],"requestId":"…"}}`.
  Codes are listed in `apps/api/src/common/errors/api-error.ts`. Throw `ApiError` for expected
  failures; anything else becomes `500 INTERNAL_ERROR` with no internals exposed.
- **Validation**: `@Body(new ZodValidationPipe(schema))`.
- **Logs**: JSON via pino, one line per request with `req.id`; the same id is returned in the
  `X-Request-Id` header and error bodies. Authorization headers, cookies, tokens, passwords and
  query strings are never logged.

## 7. Troubleshooting

| Symptom                                | Fix                                                                   |
| -------------------------------------- | --------------------------------------------------------------------- |
| `ECONNREFUSED 127.0.0.1:5432`          | PostgreSQL isn't running: `docker compose up -d`                      |
| `Invalid environment configuration: …` | Fix the named variable in `.env` (see `.env.example`)                 |
| Dashboard shows API "Unreachable"      | Start `pnpm dev:api`, or set `API_INTERNAL_URL` for the web app       |
| `[db tests] SKIPPED`                   | Export `TEST_DATABASE_URL` and `TEST_DATABASE_MIGRATION_URL` (step 2) |
| `next build` fails about `NODE_ENV`    | `unset NODE_ENV`                                                      |
