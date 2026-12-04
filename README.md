# Bloomstone

India-first property management SaaS for short-term rentals: PMS, reservations, central
calendar, channel management, dynamic pricing, market intelligence, finance, housekeeping,
notifications and subscriptions. Piloted with Bloomstone Stays; built multi-tenant from day one.

> **Status: Milestone 0 (foundation).** No business features yet. See
> [Known limitations](docs/KNOWN_LIMITATIONS.md).

## Architecture

Modular monolith ([ADR 0001](docs/adr/0001-modular-monolith.md)):

| Path        | What                                          | Stack                      |
| ----------- | --------------------------------------------- | -------------------------- |
| `apps/api`  | HTTP API; one NestJS module per business area | NestJS 12, TypeScript, Zod |
| `apps/web`  | Staff/owner web app                           | Next.js 16, React 19       |
| `packages/` | Shared code (added when two apps need it)     | TypeScript                 |
| `docs/adr`  | Architecture decision records                 |                            |

Key decisions: PostgreSQL with row-level security for tenant isolation
([ADR 0002](docs/adr/0002-tenancy-and-rls.md)), Drizzle ORM
([ADR 0003](docs/adr/0003-orm-choice.md)), decimal money / UTC instants / UUID keys
([ADR 0004](docs/adr/0004-money-time-ids.md)), adapter-based channel integrations with
iCal as availability-only fallback ([ADR 0005](docs/adr/0005-channel-integrations.md)).

## Setup

Requirements: Node.js 22.12+ (see `.nvmrc`), pnpm 10 (`corepack enable`).
PostgreSQL 16 will be required from Milestone 1.

```bash
pnpm install
cp .env.example .env        # placeholders only; never commit .env
```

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
