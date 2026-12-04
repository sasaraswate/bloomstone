# ADR 0002: Tenancy and row-level security

- Status: Accepted; implemented in Milestone 1
- Date: 2026-12-04 (revised in Milestone 1: owner role is not forced through RLS)

## Context

This is multi-tenant SaaS: one tenant's data must never be visible to another, even when
application code has a bug. Bloomstone Stays is the first tenant, not a special case.

## Decision

Shared database, shared schema, `tenant_id uuid not null` on every tenant-owned table,
with **two independent layers** of enforcement:

1. **Application layer.** The tenant is resolved on the server from the authenticated
   session (auth milestone), never from a client-supplied header or body field. All
   tenant data access goes through `withTenant(db, ctx, fn)` (`apps/api/src/db/tenant-context.ts`),
   which validates the id and opens a transaction scoped to that tenant.
2. **Database layer.** PostgreSQL row-level security is enabled on every table.
   `withTenant` sets `app.tenant_id` with `set_config(..., is_local => true)`, so it lasts
   only for that transaction and cannot leak through the connection pool. Policies compare
   against `app_current_tenant_id()`; when the setting is missing or empty it returns NULL
   and nothing matches.

### Database roles (created by `scripts/db/bootstrap.sql`, not by migrations)

| Role               | Used for                                                            | RLS                               |
| ------------------ | ------------------------------------------------------------------- | --------------------------------- |
| `bloomstone_app`   | Every API request (`DATABASE_URL`)                                  | Enforced: not owner, no BYPASSRLS |
| `bloomstone_owner` | Migrations, seeding, platform operations (`DATABASE_MIGRATION_URL`) | Not applied (table owner)         |

We deliberately do **not** use `FORCE ROW LEVEL SECURITY`: the owner role is the explicit,
audited platform path (creating tenants, sign-up, cross-tenant jobs). This also works on
managed PostgreSQL providers that do not grant `BYPASSRLS`. The owner role's credentials
must never be available to the request-serving process.

### Policies (migration `0001_tenant_rls_and_audit.sql`)

- `tenants`: app may SELECT/UPDATE only its own row; no INSERT/DELETE policy, so both are denied.
- `tenant_memberships` and future tenant-owned tables: ALL operations limited to the
  current tenant in both `USING` and `WITH CHECK` (blocks reads, writes, and moving a row
  into another tenant).
- `users` (global): app may SELECT only users with a membership in the current tenant;
  creating/editing users is a platform operation.
- `audit_logs`: SELECT and INSERT within the current tenant; UPDATE/DELETE/TRUNCATE are
  rejected by trigger for every role.

### Policies (migration `0003_rls_inventory_append_only.sql`, playbook Prompt 3)

- 35 module tables: the standard `FOR ALL` tenant policy above.
- `subscriptions`, `invoices`, `inventory_claims`: SELECT-only for the app role (billing is
  written by the platform; claims only by `SECURITY DEFINER` triggers).
- `plans`, `channels` (global catalogues, no `tenant_id`): SELECT for everyone, no writes.
- `booking_events`, `pricing_logs`: append-only triggers, like `audit_logs`.
- Details and the full list: [DATABASE.md](../DATABASE.md).

Child tables use composite foreign keys `(tenant_id, parent_id)` referencing a
`(tenant_id, id)` unique key on the parent, so a row cannot point at another tenant's row.

## Verification

`apps/api/test/db/tenant-isolation.test.ts` and `audit.test.ts` run against real PostgreSQL
as the app role. Disabling RLS on a single table makes 9 tests fail (checked manually in
Milestone 1). A test also asserts that every public table has RLS enabled, so a new table
without policies fails CI. Since Prompt 3, `all-tables-isolation.test.ts` discovers every
table with a `tenant_id` column and checks cross-tenant read, update, delete and move on
each one; disabling RLS on a single table fails 4 of its tests.

## Consequences

- A missed filter in application code is still blocked by the database.
- Every new tenant-owned table must ship with policies in the same migration.
- Connection pooling must use transaction-scoped settings; session-level `SET` is forbidden.
- PgBouncer, if added, must run in transaction mode, which is compatible with `set_config(..., true)`.
