# Known limitations

Kept current with every milestone. Last updated: playbook Prompt 3 (2026-12-04).

## Current state (playbook Prompt 3)

- The full data model exists (44 tables, see [DATABASE.md](DATABASE.md)) with row-level
  security on every tenant table, but **no API routes or screens use it yet**. No
  authentication yet, so nothing resolves a tenant from a real session. The API connects to
  the database (readiness check only). The web app has the full navigation shell; every section except the
  dashboard status card is a labelled placeholder.
- No authentication: anyone who can reach the web app sees the shell. Do not deploy publicly
  before Prompt 4.
- Security headers (CSP, HSTS) are planned at the reverse proxy (Caddy) in Prompt 14; the API
  only removes `X-Powered-By` today. No rate limiting yet (Prompt 4).
- No end-to-end test suite yet; the app shell was checked with ad-hoc Playwright scripts
  (desktop 1280 px, mobile 360 px). A committed Playwright suite arrives in Prompt 14.
- The pilot's 11 units exist only as **demo seed data** (`Bloomstone Stays (Demo)`,
  `is_demo = true`) with placeholder rates. Real names, addresses and rates are entered by
  the owner once property screens exist (Prompt 5).
- Plan prices are empty (`NULL`) until pricing is decided (Prompt 13).
- OTA channels (Airbnb, Booking.com, Agoda, MakeMyTrip, Expedia) are listed as
  `awaiting_partner_approval` with every capability off. Only `direct`, `manual`, `ical`
  (calendar-only) and a dev-only `mock` channel are usable.
- Double-booking prevention is enforced by a database exclusion constraint and tested for
  sequential operations; concurrent-request tests come in Prompt 7. iCal (`external`) blocks
  are recorded but do not reserve nights, so an iCal conflict is detectable, not prevented.
- Retention/purge jobs for logs and guest-data anonymisation are designed
  ([DATABASE.md §5](DATABASE.md#5-deletion-soft-deletion-and-retention)) but not implemented.
- Migration `0002` renames membership roles (staff/housekeeper → operations,
  accountant/viewer → read_only). Harmless now (only seed data existed); noted for anyone
  with an older local database.
- Creating users and tenants is only possible through the owner role (seed script);
  sign-up/invite flows arrive with authentication.
- Audit rows can never be deleted, and tenants with audit rows cannot be deleted
  (`ON DELETE RESTRICT`). A data-retention / erasure process (India DPDP Act 2023) must be
  designed before production use with real guest data; no real guest data is stored yet.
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
