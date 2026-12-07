# MakeMyTrip (Go-MMT) adapter

**Status: not implemented.** Awaiting partner API access. No capabilities are enabled, and
no code calls MakeMyTrip or Goibibo.

Until then, MakeMyTrip works with Bloomstone through bookings entered by hand under the
source "MakeMyTrip", and iCal where the partner extranet offers it.

## What is public

- **We found no public official API documentation from MakeMyTrip.** What exists publicly
  is help pages from existing channel managers. They describe properties choosing a channel
  manager in the Go-MMT / InGo-MMT partner extranet, and connections that MakeMyTrip must
  approve. These are third-party descriptions, not specifications, so they must not be used
  to build an integration.

## Needed before any implementation

1. A contact in the Go-MMT supply or connectivity partnerships team, and confirmation of
   whether and how a new channel manager or PMS can be onboarded.
2. The official API specification, test credentials and the approval or certification
   process, received from MakeMyTrip. **Endpoints, authentication and payloads are
   deliberately not written here.**
3. Clarity on whether one integration covers both MakeMyTrip and Goibibo.
4. Any costs or commercial terms shown to the founder for approval.

## Never

No scraping of makemytrip.com, goibibo.com or the partner extranet, no automated logins, no
reverse-engineered APIs. Bloomstone never asks for an extranet password.
