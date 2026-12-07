# Agoda adapter

**Status: not implemented.** Awaiting Agoda connectivity access. No capabilities are
enabled, and no code calls Agoda.

Until then, Agoda works with Bloomstone through bookings entered by hand under the source
"Agoda", and iCal where Agoda's extranet offers it for the property.

## What Agoda publishes

- [Agoda supply developer documentation](https://developer.agoda.com/supply/docs/introduction),
  including the YCS API and its [FAQ](https://developer.agoda.com/supply/docs/ycs-api-faq).
  The published scope covers rates, availability, inventory and restrictions, product
  retrieval, booking lists and booking details. A property connects a channel manager from
  its Agoda extranet (YCS), or through Agoda support.
- The FAQ describes **certification**: tests for specific operations, a self-certification
  step and a pilot phase. It also describes booking notifications, with the channel manager
  then fetching details.

## Needed before any implementation

1. Agoda's agreement to onboard Bloomstone as a connectivity partner, and API credentials
   issued by Agoda for development.
2. The current API reference and certification checklist from Agoda. **Message formats,
   endpoints and authentication are deliberately not copied here** until we build against
   Agoda's official, current documentation.
3. Completing self-certification and the pilot with a consenting property.
4. Any costs shown to the founder for approval.

## Never

No scraping of YCS, no automated extranet logins, no undocumented APIs. Bloomstone never
asks for a YCS password.
