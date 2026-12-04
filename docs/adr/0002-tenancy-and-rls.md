# ADR 0002: Tenancy and row-level security

- Status: Accepted (implementation starts in Milestone 1)
- Date: 2026-12-04

## Context

This is multi-tenant SaaS: one tenant's data must never be visible to another, even when
application code has a bug. Bloomstone Stays is the first tenant, not a special case.

## Decision

Shared database, shared schema, `tenant_id uuid not null` on every tenant-owned table,
with **two independent layers** of enforcement:

1. **Application layer.** The tenant is resolved on the server from the authenticated
   session, never from a client-supplied header or body field. Repositories require a
   tenant context and always filter by it.
2. **Database layer.** PostgreSQL row-level security (`ENABLE` + `FORCE ROW LEVEL SECURITY`)
   on every tenant-owned table, with policies on `tenant_id = current_setting('app.tenant_id')::uuid`.
   Each request runs in a transaction that sets `app.tenant_id` with `SET LOCAL`.
   The application connects as a non-owner role without `BYPASSRLS`; migrations run as a
   separate owner role.

Composite foreign keys `(tenant_id, id)` prevent a row in one tenant from referencing a
row in another. Automated tests must prove cross-tenant reads and writes fail at both layers.

## Consequences

- A missed filter in application code is still blocked by the database.
- Platform-admin and cross-tenant jobs need an explicit, audited path (a separate role).
- Connection pooling must use transaction-scoped settings (`SET LOCAL`), never session-level.
