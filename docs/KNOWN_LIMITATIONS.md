# Known limitations

Kept current with every milestone. Last updated: Milestone 1 (2026-12-04).

## Current state (Milestone 1)

- Database layer only: tenants, users, memberships and an append-only audit log, with
  PostgreSQL row-level security. No authentication yet, so nothing resolves a tenant from
  a real session and the API does not yet connect to the database (it still serves only
  `GET /health`). The web app shows a placeholder page.
- No properties/units yet; the pilot's 11 units are seeded in the properties milestone.
- Creating users and tenants is only possible through the owner role (seed script);
  sign-up/invite flows arrive with authentication.
- Audit rows can never be deleted, and tenants with audit rows cannot be deleted
  (`ON DELETE RESTRICT`). A data-retention / erasure process (India DPDP Act 2023) must be
  designed before production use with real guest data; guest data is not stored yet.
- DB integration tests are skipped (with a warning) when `TEST_DATABASE_*` variables are
  absent; CI sets `REQUIRE_DB_TESTS=1` so they can never be silently skipped there.
- No deployment target or hosting has been chosen or paid for.

## By design (will remain true)

- **iCal is availability-only.** It cannot sync rates, guest details, payments or
  messages, and is polled, so there is always a sync delay and a double-booking risk.
- **No OTA API integration is live** until the provider approves access and the adapter
  is tested with authorised credentials (see ADR 0005).

## Third-party licences

All direct dependencies are MIT or Apache-2.0. Transitive dependencies pulled in by Next.js
include `@img/sharp-libvips-*` (LGPL-3.0, dynamically linked, unmodified), `lightningcss`
(MPL-2.0, unmodified) and `caniuse-lite` (CC-BY-4.0 data). These permit commercial SaaS use
as long as we do not modify and redistribute them. Re-check with `pnpm licenses list`
whenever dependencies change.
