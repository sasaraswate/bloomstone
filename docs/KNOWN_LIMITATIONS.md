# Known limitations

Kept current with every milestone. Last updated: playbook Prompt 16 (2026-12-08).

## Current state (playbook Prompt 16)

- **Commercial beta** ([launch/LAUNCH_PLAN.md](launch/LAUNCH_PLAN.md)):
  - The plan, help articles and legal drafts are written. The legal drafts are **not reviewed**: do not publish them yet.
  - Plan prices are not set (D-08), and real billing is off.
  - The help centre is Markdown in this repository; it is not yet published on the website.
- **Product analytics:**
  - workspace-level only, so there are no per-user metrics;
  - `workspace.active` is de-duplicated per API process, so a restart can add a second one that day (this does not change the active-days count);
  - events are recorded after the response, so a crash at that moment can lose one.
- **Feedback** has no email notification to the Bloomstone team: check **Admin → Feedback**.
- **Sign-up is open**, not invite-only (launch backlog item 17).

- **Pilot** ([BLOOMSTONE_PILOT_REPORT.md](BLOOMSTONE_PILOT_REPORT.md)): 16 of 16 scenarios
  pass with labelled test data. No real or approved Bloomstone booking data has been
  imported yet; nothing is deployed; off-site backups (S-09) are still open.
- Booking CSV import does not import cancelled bookings, payments, tax lines (only a tax
  amount) or guest notes, and never updates an existing booking (matching rows are reported
  as unchanged).

- Working today: sign-up and workspaces, team and roles, properties and units, bookings with
  payments, the calendar, iCal sync (dates only), pricing recommendations, competitor rates,
  the channel connector framework (mock connector only), reports, expenses, housekeeping
  and maintenance.
- **Bookings:** no OTA is connected, so OTA bookings are typed in by hand (with the OTA's
  booking ID, which prevents duplicates), or imported by CSV. No calendar view yet (Prompt 7). Minimum stay,
  closed-to-arrival and owner/maintenance blocks are not checked when booking yet (Prompt 7).
  One tax line per booking can be entered in the form (the API accepts up to 5). The booking
  form lists at most 100 active units. Payment dates entered as a day are stored at noon
  India time. No guest messaging, invoices or receipts yet. Cancellation fees are entered as
  an extra fee by hand; there are no cancellation policies.
- **Photos are placeholders**: captions, order and the unit they show are stored, but no
  image files can be uploaded until object storage is chosen (a cost decision).
- Amenities can be added but not renamed or removed yet; rate plans are created
  automatically (one `STANDARD` plan per unit) and cannot be edited until the pricing
  milestone. Changing a unit's rates here does not yet affect any channel.
- CSV import handles up to 2 MB / 2,000 rows per file and never deletes or archives; use the
  screens for that. Spreadsheet apps may reformat codes such as `0101` or dates; keep code
  columns as text.
- Searching is a simple contains-match (no fuzzy search) and the unit list on a property page
  is not paginated (a property can have at most a few hundred units in practice).
- **Email is SMTP only** ([EMAIL.md](EMAIL.md)). Delivery through a real Gmail / Outlook /
  Zoho account has **not been tested** (no real credentials were available); it is tested
  against a local SMTP server. Until the server's system email is set (`EMAIL_TRANSPORT=smtp`)
  password-reset emails are not sent in production. Email verification is not enforced yet.
  Gmail limits sending to about 500 emails a day. The test-email rate limit is in memory.
- Not built: social login, two-factor authentication, changing your email, deleting your
  account, transferring the last owner role in one step (promote someone, then leave).
  Signing up with an email that already exists says so (small
  account-enumeration risk, accepted for the MVP).
- Rate-limit counters are kept in memory: they reset when the API restarts and are per
  instance. Correct client IPs need a reverse proxy that sets `X-Forwarded-For` (Caddy in
  production); without one, everyone shares one sign-in limit (5/min). Do not expose the API
  port directly to the internet.
- After sign-in the user lands on the dashboard rather than the page they first asked for
  (except invitation links, which round-trip correctly).
- Removing a member takes effect on their next request; their open browser tab still shows
  data already loaded until it refreshes.
- **Release candidate, not deployed** ([SECURITY.md](SECURITY.md), [DEPLOYMENT.md](DEPLOYMENT.md)).
  Open before real guest data: off-site backups (S-09, High) and an uptime monitor (S-10).
  The Docker images are built and started in CI only; the full Compose stack has not run on
  a real server. No two-factor sign-in (S-11). The CSP allows inline scripts (S-13).
- A workspace cannot export all its data in one file, and users cannot delete their own
  account (support does it). Raw channel messages and logs have no automatic purge (S-15).
- The end-to-end suite ([TESTING.md](TESTING.md)) covers the main flows in Chromium only
  (desktop and one phone size); Safari and Firefox are not tested. The load test ran on a
  development machine, not the production server.
- The pilot's 11 units exist only as **demo data** (`is_demo = true`, from the seed or the
  "Load sample inventory" button) with placeholder rates. The owner must edit names,
  addresses and rates (screens or CSV) before real use.
- Plan prices are empty (`NULL`) until pricing is decided (Prompt 13).
- OTA channels (Airbnb, Booking.com, Agoda, MakeMyTrip, Expedia) are listed as
  `awaiting_partner_approval` with every capability off. Only `direct`, `manual`, `ical`
  (calendar-only) and a dev-only `mock` channel are usable.
- **Channel connectors (Prompt 11)** ([CHANNELS.md](CHANNELS.md)): the framework (connections,
  encrypted credentials, listing mapping, sync queue, webhooks) is tested only with the
  **mock connector**; it has never talked to a real OTA. Mock writes are kept in memory and
  lost on restart. Reservation **modifications** from a channel are logged for a person to
  apply, not applied. Imported reservations that overlap an existing booking are refused and
  logged, not merged. Pushes cover the next 180 nights and are started by hand (no automatic
  push after a booking or price change yet). Guest messaging exists in the contract only;
  there is no messaging screen. The queue runs inside the API process; sync logs and webhook
  events are not purged yet (90-day retention is designed).
- **iCal sync is calendar-only** ([ICAL.md](ICAL.md)): it is tested with local fixture files
  only; **no live Airbnb/Booking.com/other feed has been connected yet**. Sites read each
  other's calendars on their own schedule, so overlapping bookings inside that gap are flagged,
  not prevented. Repeating events (`RRULE`) are ignored. The scheduler runs inside the API
  process (a separate worker comes later if needed).
- Double-booking prevention is enforced by a database exclusion constraint and tested with
  concurrent requests ([CALENDAR.md](CALENDAR.md)). iCal (`external`) blocks are recorded but
  do not reserve nights, so an iCal conflict is detected and flagged, not prevented.
- Calendar: no drag-and-drop; at most 62 days and 200 units per view; minimum stay and
  closed-to-arrival/departure rules are stored but not yet enforced; there is no screen yet to
  mark nights closed (data only).
- **Pricing (Prompt 9):** minimum stays (rules, gap nights, by-hand) are shown on the price
  calendar and as a warning in booking quotes but are **not enforced** when a booking is
  created. Occupancy is per property, so a single-unit
  property is always 0% or 100%. Automated mode is unavailable: no channel accepts rate
  updates, so approved prices are used in Bloomstone only (bookings, quotes, exports).
  Recommendations are recomputed on every view (fine at pilot scale, up to 186 nights per
  request). The heatmap has no dark-mode palette yet (the app has no dark mode).
- **Reports and expenses (Prompt 12)** ([REPORTS.md](REPORTS.md)): reports are computed
  on request from bookings (fine at pilot scale, up to 800 days). Other currencies are left
  out, never converted. Cancelled bookings earn nothing, because there are no cancellation
  fees in the booking model yet; cash kept shows under cash received. A unit's past
  active/inactive history is not kept, so a unit that is inactive today counts as
  unavailable for every night of the period, and units count from the start of any period,
  even before they were added. Expense receipts are a text reference only (no upload). There
  are no recurring expenses, budgets or GST input-credit tracking, and no profit and loss in
  accounting format: this is management reporting, not bookkeeping.
- **Housekeeping (Prompt 12)** ([HOUSEKEEPING.md](HOUSEKEEPING.md)): no notifications to
  cleaners yet (Prompt 13+), no checklists or photos, and no time-of-day due times (due
  dates only). Maintenance requests do not block the unit by themselves; add a maintenance
  block in the Calendar. Stays that ended more than a day before today get no checkout clean.
- **Market intelligence (Prompt 10):** competitor rates come only from manual entry and CSV
  import. **No market-data provider is connected**, so there is no market (competitor) occupancy,
  ADR or RevPAR; your own are in Reports. The provider contract exists, but no provider is implemented. Listings are
  matched to properties by exact city name, case-insensitive. There is no distance radius
  yet, even though latitude/longitude can be stored. Rates in another currency are left out,
  never converted. Bedrooms is the only comparability filter. Rates cannot be edited or
  deleted one by one; switch a listing off instead. Staleness (7 days) is fixed for the
  screens; rules have their own `maxAgeDays`.
- **Billing (Prompt 13):** Razorpay runs in **test mode only** and was tested against a local
  stand-in, **not against Razorpay itself** (no test keys yet). Plan prices are not set (D-08),
  so no plan can be bought until a super-admin enters prices and Razorpay plan ids. No GST
  tax invoices are generated: billing history lists payment records only. After the trial,
  changing plan is a new checkout. The new plan starts a fresh period, the old provider
  subscription is cancelled, and **unused time is not credited (no proration)**.
  The user limit counts open invitations; limits on units are off in the example plans.
  Without `PLATFORM_DATABASE_URL`, billing and the super-admin console answer 503.
- Retention/purge jobs for logs and guest-data anonymisation are designed
  ([DATABASE.md §5](DATABASE.md#5-deletion-soft-deletion-and-retention)) but not implemented.
- Migration `0002` renames membership roles (staff/housekeeper → operations,
  accountant/viewer → read_only). Harmless now (only seed data existed); noted for anyone
  with an older local database.
- Audit rows can never be deleted, and tenants with audit rows cannot be deleted
  (`ON DELETE RESTRICT`). Guest erasure on request is built (Prompt 14); automatic
  anonymisation after a retention period is not. No real guest data is stored yet.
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
(MPL-2.0, unmodified), `caniuse-lite` (CC-BY-4.0 data) and `graceful-fs` (BlueOak-1.0.0,
permissive). Prompt 4 added Better Auth and its dependencies (`better-call`, `jose`,
`kysely`, `@noble/*`, `nanostores`, …) and `@nestjs/throttler`: all MIT. These permit commercial SaaS use
as long as we do not modify and redistribute them. Re-check with `pnpm licenses list`
whenever dependencies change.
