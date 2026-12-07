# Airbnb adapter

**Status: not implemented.** Awaiting partner API access. No capabilities are enabled, and
no code calls Airbnb.

Until then, Airbnb works with Bloomstone through iCal (dates only; Calendar → Sync) and
bookings entered by hand under the source "Airbnb".

## What Airbnb publishes

- [Airbnb API Terms of Service](https://www.airbnb.com/terms/api). Access to its API
  programs, including connections for property management and channel management, is
  governed by these terms. Participation requires signing Airbnb's mutual non-disclosure
  agreement, accepting the API terms and passing Airbnb's data security review.
- [Software partners](https://www.airbnb.com/software-partners) and the
  [Preferred Software Partner programme](https://airbnb.com/d/preferred-software-partner).
  Preferred status is for companies that are already integrated, and it is granted after a
  data-security and API-quality review. Airbnb directs enquiries to a Partner Manager.
- We found no public self-service sign-up. Third-party sources say that API access is
  currently by invitation. **Confirm this with Airbnb** before planning work.

## Needed before any implementation

1. An Airbnb partnership contact and written confirmation that Bloomstone can be
   considered for API access.
2. Signed NDA and acceptance of the API Terms, with the founder approving them.
3. A pass on Airbnb's data security review. This needs our security, privacy (DPDP) and
   incident-response documentation.
4. Airbnb's official API documentation and sandbox or test-listing access, provided under the
   NDA. **Endpoints, authentication, webhook signing and payloads are deliberately not
   written here** until we have that documentation.
5. A list of which capabilities Airbnb grants us: reservations, availability, pricing,
   restrictions, messaging. Each one gets enabled only after it is tested with authorised
   credentials.
6. Any fees or certification costs, shown to the founder for approval (Prompt 0 budget
   rule).

## Never

No scraping of airbnb.com, no automated browser logins with a host's password, no
unofficial or reverse-engineered APIs. Bloomstone never asks for a host's Airbnb password.
