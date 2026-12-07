# Expedia adapter

**Status: not implemented.** Awaiting Expedia Group connectivity access. No capabilities
are enabled, and no code calls Expedia.

Until then, Expedia works with Bloomstone through bookings entered by hand under the source
"Expedia", and iCal where offered for the property.

## What Expedia Group publishes

- [Lodging Supply APIs](https://developers.expediagroup.com/supply/lodging/docs) on the
  Expedia Group developer hub. Expedia lists APIs that all connectivity providers must adopt,
  including availability, rates and restrictions and product management, plus others such as
  reservations and messaging. The developer hub also mentions a sandbox for testing.
- The [Connectivity Partner Program](https://developers.expediagroup.com/supply/lodging/cpp/overview).
  It has qualifying tiers and requires the Expedia Group API License Agreement and a healthy
  connection, including mandatory updates. Expedia decides eligibility. The page names
  connectivitypartner@expediagroup.com as the programme contact.

## Needed before any implementation

1. Acceptance as a connectivity provider and signature of the Expedia Group API License
   Agreement, with the founder approving it.
2. Sandbox access and the current API documentation for the APIs we will build.
   **Endpoints, authentication, notification signing and payloads are deliberately not
   written here** until we work from that documentation.
3. Passing Expedia's certification or launch steps for each API, then a pilot with a
   consenting property.
4. Any costs shown to the founder for approval.

## Never

No scraping of Expedia Partner Central, no automated logins, no undocumented APIs.
Bloomstone never asks for a Partner Central password.
