# Bloomstone

India-first property management SaaS for short-term rentals: PMS, reservations, central
calendar, channel management, dynamic pricing, market intelligence, finance, housekeeping,
notifications and subscriptions. Piloted with Bloomstone Stays; built multi-tenant from day one.

> **Status: all 17 playbook prompts complete ([handover](docs/HANDOVER.md)); Prompt 16 (commercial beta plan, [launch docs](docs/launch/LAUNCH_PLAN.md); pilot 16 of 16, [report](docs/BLOOMSTONE_PILOT_REPORT.md)).** Sign-up, workspaces, team and
> roles, property/unit management, email over SMTP, manual bookings with lifecycle,
> payments and history, a central calendar with blocks and concurrency-tested
> double-booking prevention, iCal calendar sync (dates only) with other sites,
> rule-based pricing recommendations with previewed approvals, overrides and price history,
> competitor rates (manual or CSV, previewed) compared with your prices, and a channel
> connector framework (capability matrix, sync queue with retries, signed webhooks, listing
> mapping) tested with a mock connector, reports (revenue, occupancy, ADR, RevPAR, channel
> mix, profit, CSV) with expenses, housekeeping tasks created from bookings, and SaaS plans
> with trials, limits enforced in the database, a read-only mode after lapse, a super-admin
> console and Razorpay in test mode only (no real charges; prices not set).
> Prompt 14 added a security review ([findings](docs/SECURITY.md)), guest erasure, security
> headers, a browser test suite, a load test, backup and restore checks, and Docker deployment
> files. Prompt 15 ran the pilot and fixed what it found: existing-booking CSV import, and
> bookings over nights another site's calendar shows as taken now need confirmation. Prompt 16 added in-app
> feedback, privacy-safe product analytics with beta metrics, and the launch plan, help centre and
> legal drafts (not yet reviewed by a lawyer). Nothing is deployed yet; real billing is off.
> No OTA is connected and no live market data source is connected. See [Known limitations](docs/KNOWN_LIMITATIONS.md).

## Documentation

| Document                                                           | Purpose                                                                                                        |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| [docs/PRD.md](docs/PRD.md)                                         | Product requirements: personas, scope, requirement IDs, risks, acceptance criteria                             |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                       | System diagram, technology choices, monthly costs (INR), data flows                                            |
| [docs/DATABASE.md](docs/DATABASE.md)                               | Data model, ER diagram, tenant isolation, enforced rules, retention                                            |
| [docs/PROPERTIES.md](docs/PROPERTIES.md)                           | Property/unit rules, API, CSV import format, test results                                                      |
| [docs/HANDOVER.md](docs/HANDOVER.md)                               | **Start here in a new session**: verified state, open risks, next steps                                        |
| [docs/launch/LAUNCH_PLAN.md](docs/launch/LAUNCH_PLAN.md)           | Commercial beta: positioning, feature status, plans, pricing, onboarding, help, legal drafts, metrics, backlog |
| [docs/BLOOMSTONE_PILOT_REPORT.md](docs/BLOOMSTONE_PILOT_REPORT.md) | Pilot results, defects, open issues, go/no-go                                                                  |
| [docs/BOOKINGS.md](docs/BOOKINGS.md)                               | Reservations: lifecycle, money rules, double-booking prevention, API                                           |
| [docs/CALENDAR.md](docs/CALENDAR.md)                               | Calendar, date semantics, availability and double-booking prevention                                           |
| [docs/ICAL.md](docs/ICAL.md)                                       | iCal calendar sync: import, export, security, limits                                                           |
| [docs/CHANNELS.md](docs/CHANNELS.md)                               | Channel connectors: capability matrix, sync queue, webhooks, OTA requirements                                  |
| [docs/PRICING.md](docs/PRICING.md)                                 | Dynamic pricing: modes, formula, rule precedence, overrides, API                                               |
| [docs/MARKET.md](docs/MARKET.md)                                   | Competitor rates: CSV format, staleness, comparison, provider contract                                         |
| [docs/REPORTS.md](docs/REPORTS.md)                                 | Reports and expenses: every formula, worked example, CSV exports                                               |
| [docs/HOUSEKEEPING.md](docs/HOUSEKEEPING.md)                       | Checkout cleans from bookings, task flow, maintenance requests                                                 |
| [docs/BILLING.md](docs/BILLING.md)                                 | Plans, limits, trial and read-only mode, Razorpay test-mode setup, super-admin                                 |
| [docs/EMAIL.md](docs/EMAIL.md)                                     | Sending email over SMTP (Gmail and others), setup, security, test status                                       |
| [docs/SECURITY.md](docs/SECURITY.md)                               | Security and privacy review: findings by severity, guest erasure                                               |
| [docs/TESTING.md](docs/TESTING.md)                                 | Test suites, how to run them, latest results and load test                                                     |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)                           | Staging and production setup, environment checklist, releases, rollback                                        |
| [docs/OPERATIONS.md](docs/OPERATIONS.md)                           | Backups, restore checks, monitoring, background jobs, capacity                                                 |
| [docs/adr/](docs/adr/README.md)                                    | Architecture decision records                                                                                  |
| [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md)             | What does not work yet, and what never will by design                                                          |

## Build progress (Claude Build Prompt Playbook)

| Prompt | Milestone                              | Status                                                                                 |
| ------ | -------------------------------------- | -------------------------------------------------------------------------------------- |
| 0      | Project rules                          | Done                                                                                   |
| 1      | Product requirements and architecture  | Done, pending founder review                                                           |
| 2      | Repository and app skeleton            | Done                                                                                   |
| 3      | Database schema and tenant isolation   | Done: 44 tables, RLS on all tenant tables, double-booking constraint, pilot demo seed  |
| 4      | Authentication, roles and onboarding   | Done: Better Auth, 5 roles, invitations, workspace switcher, rate limits               |
| 5      | Property and unit management           | Done: CRUD/archive, guided setup, CSV import/export, photos (placeholders), counts     |
| 6      | Reservations                           | Done: manual bookings, lifecycle, money in paise, payments, demo bookings              |
| 7      | Calendar and double-booking prevention | Done: month/week/day calendar, blocks, availability API, concurrency-tested            |
| 8      | iCal sync                              | Done: import/export feeds, scheduled sync, conflicts, dates only                       |
| 9      | Dynamic pricing                        | Done: deterministic rules engine, heatmap, previewed approvals, overrides, history     |
| 10     | Market intelligence                    | Done: competitor listings, manual/CSV rates with preview, comparison, stale marking    |
| 11     | Channel adapter framework              | Done: registry, capability matrix, queue with retries, signed webhooks, mock connector |
| 12     | Finance, reporting and housekeeping    | Done: expenses, reports that reconcile to bookings, CSV, checkout cleans, maintenance  |
| 13–16  | Plans and billing → commercial beta    | Not started                                                                            |

## Architecture

Modular monolith ([ADR 0001](docs/adr/0001-modular-monolith.md)):

| Path        | What                                          | Stack                                     |
| ----------- | --------------------------------------------- | ----------------------------------------- |
| `apps/api`  | HTTP API; one NestJS module per business area | NestJS 12, TypeScript, Zod, Drizzle, pino |
| `apps/web`  | Staff/owner web app                           | Next.js 16, React 19                      |
| `packages/` | Shared code (added when two apps need it)     | TypeScript                                |
| `docs/adr`  | Architecture decision records                 |                                           |

Key decisions: PostgreSQL with row-level security for tenant isolation
([ADR 0002](docs/adr/0002-tenancy-and-rls.md)), Drizzle ORM
([ADR 0003](docs/adr/0003-orm-choice.md)), decimal money / UTC instants / UUID keys
([ADR 0004](docs/adr/0004-money-time-ids.md)), adapter-based channel integrations with
iCal as availability-only fallback ([ADR 0005](docs/adr/0005-channel-integrations.md)).

## Setup

Requirements: Node.js 22.12+ (see `.nvmrc`), pnpm 10 (`corepack enable`), PostgreSQL 16
(local install or `docker compose up -d`), and the `psql` client.

```bash
pnpm install
cp .env.example .env                      # local-only values; never commit .env
docker compose up -d                      # or use your own PostgreSQL 16
scripts/db/setup-local.sh                 # creates roles + bloomstone and bloomstone_test DBs
set -a; . ./.env; set +a                  # load env vars into this shell
pnpm --filter @bloomstone/api db:migrate  # apply migrations (owner role)
pnpm --filter @bloomstone/api db:seed     # Bloomstone Stays tenant + owner user (idempotent)
pnpm --filter @bloomstone/api test:db     # tenant-isolation and audit tests against PostgreSQL
```

### Database workflow

- Schema lives in `apps/api/src/db/schema/`. After changing it, run
  `pnpm --filter @bloomstone/api db:generate` and commit the generated SQL in `apps/api/drizzle/`.
- Security-sensitive SQL (RLS policies, triggers) is written by hand as a custom migration
  (`pnpm --filter @bloomstone/api exec drizzle-kit generate --custom --name <name>`).
- Every new tenant-owned table needs `tenant_id`, RLS enabled and policies in the same
  migration; a test fails CI otherwise.
- All tenant data access goes through `withTenant()`; see [ADR 0002](docs/adr/0002-tenancy-and-rls.md).
- Migrations never run automatically on app start. Destructive changes must be called out in the PR.

## Commands

| Command             | What it does                          |
| ------------------- | ------------------------------------- |
| `pnpm lint`         | ESLint across the repo                |
| `pnpm format:check` | Prettier check (`pnpm format` to fix) |
| `pnpm typecheck`    | TypeScript in every app               |
| `pnpm test`         | Vitest in every app                   |
| `pnpm build`        | Production builds                     |
| `pnpm check`        | All of the above, as CI runs it       |

Run locally:

```bash
pnpm --filter @bloomstone/api build && pnpm --filter @bloomstone/api start   # http://localhost:3001/health
pnpm --filter @bloomstone/web dev                                            # http://localhost:3000
```

## Costs

Milestone 0 uses only free, open-source software (MIT / Apache-2.0 licensed) and GitHub
Actions' free tier for CI. No paid service is added without a written cost estimate and
explicit approval.

## Rules of the road

- Tenant isolation is enforced on the server and in the database, never by the client.
- No secrets in source control. No OTA scraping or unofficial APIs.
- Every critical business rule has a test. Destructive migrations are called out and reviewed.
