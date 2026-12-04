# Known limitations

Kept current with every milestone. Last updated: Milestone 0 (2026-12-04).

## Current state (Milestone 0)

- Foundation only: no database, authentication, tenancy, or business features yet.
- The API exposes only `GET /health`. The web app shows a placeholder page.
- `DATABASE_URL` is validated but not used.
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
