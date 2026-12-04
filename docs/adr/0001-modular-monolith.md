# ADR 0001: Modular monolith

- Status: Accepted
- Date: 2026-12-04

## Context

The product covers PMS, reservations, calendar, channel management, pricing, market
intelligence, finance, housekeeping, notifications and SaaS billing. The team is small,
the budget ceiling is INR 50,000, and the pilot is a single operator (Bloomstone Stays,
11 units). Microservices would multiply hosting, deployment and debugging cost.

## Decision

- One deployable API (`apps/api`, NestJS, TypeScript) and one web app (`apps/web`, Next.js).
- Each business area is a NestJS module with its own folder, services and tables. Modules
  talk through exported service interfaces, not by reaching into each other's tables.
- One PostgreSQL database. Background work (iCal polling, notifications) runs in-process or
  as a second process from the same codebase, using a PostgreSQL-backed job queue (decided
  in a later ADR) before adding Redis or a broker.
- pnpm workspace monorepo; shared code goes into `packages/*` only when two apps need it.

## Consequences

- Cheap to run (one small server + one database) and simple to debug.
- Module boundaries must be policed in code review; a later lint rule can enforce them.
- A module can be extracted into a service later if load or team size requires it.
