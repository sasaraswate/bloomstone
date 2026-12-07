# ADR 0005: Channel integrations and iCal

- Status: Accepted
- Date: 2026-12-04

## Context

OTA (Airbnb, Booking.com, MakeMyTrip/Goibibo, Agoda, etc.) API access requires each
provider's approval or a certified channel-manager partnership. We do not have it yet.

## Decision

- A channel **adapter interface** with explicit capability flags (availability, rates,
  reservations, messaging, content). Each adapter declares only what it actually supports.
- **iCal adapter first**: imports/exports blocked dates only. iCal carries no rates, guest
  details, payments or reliable booking identifiers, and is polled (sync lag of minutes to
  hours, so double bookings remain possible). The UI must say so.
- **Manual adapter**: staff enter OTA bookings by hand as a safe fallback.
- API-based adapters are added only after the provider grants access, and an adapter is
  marked "verified" only after tests with authorised sandbox or production credentials.
- No scraping, no unofficial or reverse-engineered APIs, no bypassing access controls.
- Channel credentials are stored encrypted at rest, never in source code or logs.

## Consequences

- The pilot is usable on day one with iCal + manual entry; richer sync arrives per provider.

## Addendum (2026-12-07, Prompt 11): connector framework

Implemented as described in [CHANNELS.md](../CHANNELS.md):

- The **adapter registry** in code is the single source of truth for channels and their
  capabilities. The `channels` seed and the UI capability matrix are generated from it, and
  a contract test keeps flags and methods in step.
- OTA adapters (Airbnb, Booking.com, Agoda, MakeMyTrip, Expedia) are **placeholders**: no
  capabilities, no methods, and a README listing the official documentation and the approvals
  needed. No endpoint, authentication scheme or payload is written down until we have the
  provider's own specification.
- `credential_ref` now points to encrypted rows in `channel_credentials` (AES-256-GCM, one
  per field). Adapters may declare API keys and access tokens only, never passwords.
- The sync queue lives in PostgreSQL (`sync_jobs`, claimed with `SKIP LOCKED` and a lease),
  not a separate broker, which keeps hosting at a single database. Jobs have idempotency
  keys, retries with exponential backoff and per-run logs.
- Webhooks are verified against the raw body with a per-connection HMAC secret, and
  deduplicated per connection and event id before any work is queued.
- A deterministic **mock connector** exercises the whole pipeline in development and tests.
  It cannot be enabled in production.
