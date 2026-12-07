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
scripts/db/setup-local.sh                 # 4 roles (app, auth, platform, owner) + databases: bloomstone, bloomstone_test
set -a; . ./.env; set +a                  # load env vars into this shell
pnpm --filter @bloomstone/api db:migrate  # apply migrations (owner role)
pnpm --filter @bloomstone/api db:seed     # demo tenant 'bloomstone-demo' + 11 pilot units (idempotent)
```

Using a local PostgreSQL instead of Docker: run the setup script with your superuser
connection, e.g. `ADMIN_URL=postgresql://postgres:<password>@localhost:5432/postgres scripts/db/setup-local.sh`.

**Upgrading a database created before Prompt 4:** run `scripts/db/setup-local.sh` again
(it is idempotent) to create the `bloomstone_auth` role, then `db:migrate`. Migration 0005
fails with `role "bloomstone_auth" does not exist` otherwise.

## 3. Run the apps

In two terminals:

```bash
pnpm dev:api    # http://localhost:3001  (rebuilds and restarts on change; reads ../../.env)
pnpm dev:web    # http://localhost:3000  (redirects to /login, then /dashboard)
```

Open http://localhost:3000/signup, create an account and a workspace. To use the seeded
demo workspace instead, its owner (`SEED_OWNER_EMAIL`, default `owner@example.com`) was
created without a password: use **Forgot password** with that email, open the link from
the API log, choose a password, then sign in.

**Emails in development** (password reset, invitations) are not sent. With
`EMAIL_TRANSPORT=log` they appear in the API log as `DEV EMAIL (not sent)`, including the
link. Invitation links are also shown on the Settings → Team screen. To send real email,
set `EMAIL_TRANSPORT=smtp` and the `SMTP_*` variables, or switch on a workspace sender in
Settings → Email ([EMAIL.md](EMAIL.md)).

The dashboard's **System status** card shows whether the web app can reach the API and the
API can reach the database.

| URL                                | What                                                   |
| ---------------------------------- | ------------------------------------------------------ |
| http://localhost:3000              | Web app (sign-in, onboarding, settings, app shell)     |
| http://localhost:3001/health       | API liveness (no dependencies)                         |
| http://localhost:3001/health/ready | API readiness incl. database (`503` if the DB is down) |
| http://localhost:3001/api/v1/...   | API (browsers use the web app's `/api/v1` proxy)       |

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
- New tenant routes: add `@RequirePermission('<permission>')` (see
  `apps/api/src/auth/permissions.ts`) and use `@TenantAccess()` for the verified workspace.
  Routes without it still require a session; only `@Public()` routes do not.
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

| Symptom                                                      | Fix                                                                                                                  |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `ECONNREFUSED 127.0.0.1:5432`                                | PostgreSQL isn't running: `docker compose up -d`                                                                     |
| `Invalid environment configuration: …`                       | Fix the named variable in `.env` (see `.env.example`)                                                                |
| Dashboard shows API "Unreachable"                            | Start `pnpm dev:api`, or set `API_INTERNAL_URL` for the web app                                                      |
| `[db tests] SKIPPED`                                         | Export `TEST_DATABASE_URL`, `TEST_DATABASE_MIGRATION_URL`, `TEST_DATABASE_AUTH_URL` and `TEST_DATABASE_PLATFORM_URL` |
| `role "bloomstone_auth" does not exist`                      | Re-run `scripts/db/setup-local.sh`, then migrate again                                                               |
| Sign-in says "Too many attempts"                             | Rate limit (5/min per IP); wait a minute, or restart the API locally                                                 |
| `role "bloomstone_platform" does not exist` (migration 0010) | Re-run `scripts/db/setup-local.sh` (or `bootstrap.sql` with `platform_password`), then migrate again                 |
| Billing or Admin answer 503                                  | Set `PLATFORM_DATABASE_URL` in `.env`                                                                                |
| Auth routes answer 503                                       | Set `AUTH_DATABASE_URL` and `AUTH_SECRET` in `.env`                                                                  |
| `next build` fails about `NODE_ENV`                          | `unset NODE_ENV`                                                                                                     |
