# ADR 0003: ORM and migrations — Drizzle

- Status: Accepted (adopted in Milestone 1)
- Date: 2026-12-04

## Context

We need typed database access, reviewable SQL migrations, exact `numeric` money types,
`timestamptz`, UUIDs, and first-class PostgreSQL row-level security (ADR 0002).

## Options

- **Prisma** — widely used, good tooling; RLS needs workarounds (client extensions and
  transactions per query); migrations are generated SQL but the schema language is Prisma's own.
- **Drizzle** (Apache-2.0) — schema in TypeScript, SQL-like queries, plain SQL migration files,
  easy to run `SET LOCAL` inside a transaction, supports RLS policy definitions.

## Decision

Drizzle ORM + drizzle-kit, using the `pg` driver. Migrations are generated as SQL files,
committed, reviewed, and applied by a dedicated migration command — never automatically on
app start in production. Destructive migrations (drops, type narrowing) require an explicit
note in the PR and a backup step.

## Consequences

- Developers need to be comfortable reading SQL, which is a benefit for a PostgreSQL-centric app.
- Drizzle is pre-1.0; we pin versions and upgrade deliberately.
