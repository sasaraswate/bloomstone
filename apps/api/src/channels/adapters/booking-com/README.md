# Booking.com adapter

**Status: not implemented.** Awaiting connectivity partner approval. No capabilities are
enabled, and no code calls Booking.com.

Until then, Booking.com works with Bloomstone through iCal (dates only; Calendar → Sync) and
bookings entered by hand under the source "Booking.com".

## What Booking.com publishes

- [Connectivity APIs documentation](https://developers.booking.com/connectivity/docs) on the
  Booking.com developers site. It covers the connectivity APIs, onboarding and
  [going live](https://developers.booking.com/connectivity/docs/going_live). Going live has
  technical and compliance requirements that depend on the API, with PCI and personal-data
  compliance covered separately.
- [Booking.com Connectivity](https://connect.booking.com) for partners. Providers must meet
  onboarding requirements to become a Connectivity Partner, and the details are in the
  partner portal. The programme has partner tiers; the public sources disagree on the tier
  names, so check the portal for the current terms.

## Needed before any implementation

1. An application to the Connectivity Partner programme, with the requirements read in the
   partner portal and accepted by the founder.
2. Access to the partner portal and a test environment or test property.
3. For each API we want (reservations, availability/rates/restrictions, content, messaging):
   the official specification, its go-live requirements and any certification steps.
   **Endpoints, authentication, webhook or notification signing and payloads are
   deliberately not written here** until we have read that documentation.
4. Compliance answers. Card data must never be stored (PCI scope), and guest personal data
   is handled under DPDP.
5. Live testing on a real property with the owner's consent, through Booking.com's process
   for connecting a provider to a property. Never with the owner's extranet password.
6. Any costs shown to the founder for approval.

## Never

No scraping of the Booking.com extranet, no automated extranet logins, no undocumented
APIs. Bloomstone never asks for an extranet password.
