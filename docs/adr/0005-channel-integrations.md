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
