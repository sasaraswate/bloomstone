# iCal calendar sync

iCal links let Bloomstone and other sites (Airbnb, Booking.com, Agoda, MakeMyTrip, Expedia
and others) show each other's **blocked dates**. Manage them under **Calendar → Calendar
sync** (`/calendar/sync`).

> **iCal is not an OTA API.** It carries dates only. It does **not** synchronise prices,
> availability counts, guest names or contact details, payments, booking references, or
> booking modifications reliably. Each site reads the other's calendar on its own schedule
> (often every 30 minutes to a few hours), so a stay booked on two sites inside that gap can
> still clash: Bloomstone flags such overlaps as conflicts on the calendar. Real channel
> connections need each provider's approval (ADR 0005) and come later.

## Import (other site → Bloomstone)

1. Copy the unit's **export** link from the other site (e.g. Airbnb: Calendar → Availability →
   Connect calendars → Export calendar; Booking.com: Rates & availability → Sync calendars).
2. In Calendar sync, choose the unit and the site, paste the link and how often to check
   (15 minutes to 6 hours; default 30 minutes). Bloomstone syncs immediately.

What happens on each sync:

| Step     | Behaviour                                                                                                                                                                                                |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Download | SSRF-safe fetch (below), conditional (`If-None-Match` / `If-Modified-Since`): an unchanged file is not downloaded again                                                                                  |
| Parse    | `VEVENT` `UID`, `DTSTART`, `DTEND` or `DURATION`, `SUMMARY`, `STATUS`. Other properties (descriptions, attendees, alarms) are ignored                                                                    |
| Dates    | All-day values are used as-is with `DTEND` exclusive. Date-times (UTC, `TZID` or floating) are converted to the **property's** local date. See [CALENDAR.md](CALENDAR.md#date-semantics-read-this-first) |
| Apply    | One **external block** per event, keyed by (feed, `UID`): new UID → block created; changed dates → block updated; UID gone or `STATUS:CANCELLED` / `METHOD:CANCEL` → block removed (kept as cancelled)   |
| Ignored  | Past events (ending today or earlier), events more than ~3 years ahead, repeating events (`RRULE`), events without a UID or with invalid dates. The run reports how many were ignored                    |
| Safety   | If the download fails or the response is not an iCalendar (e.g. a login page), **nothing is changed**: existing blocks stay and the error is shown                                                       |

External blocks are **not bookings**: no guest record or booking is created from them. They
do not hold inventory in Bloomstone; an external block overlapping a confirmed stay is shown
as an `external_overlap` conflict on the calendar. Since the pilot (defect D-02), creating,
moving or confirming a booking over an external block is **refused** unless the user confirms
they checked the other site ([BOOKINGS.md](BOOKINGS.md#rules)).

### Schedule, retries and status

- An in-process scheduler in the API checks every minute and syncs up to 50 due feeds per
  minute per instance. Feeds are claimed with `FOR UPDATE SKIP LOCKED` and a 5-minute lease
  (`app_claim_due_calendar_feeds`), so several API instances never sync the same feed at once.
- After a success the next sync is due after the feed's interval (+ up to 10 % jitter).
- After a failure it retries with exponential backoff: interval × 2^(failures − 1), at least
  5 minutes and at most 24 hours. After 3 failures in a row the feed shows **Failing**; it
  keeps retrying, and the first success resets it.
- **Sync now** runs a sync immediately (at most once per 30 seconds per feed).
- **Pause** stops scheduled syncs; **Disconnect** stops the feed and removes its upcoming
  blocks (history is kept).
- The page shows last successful sync, next sync, the last error, and a **sync history** of the
  last 20 runs with what changed (added / changed / removed dates).
- `ICAL_SYNC_ENABLED=false` turns the scheduler off (tests do this); manual sync still works.

### Security of imported links

- An OTA export link usually contains a secret. It is stored **encrypted** (AES-256-GCM with
  `SECRETS_ENCRYPTION_KEY`, bound to the workspace and feed) and never returned by the API:
  only its host name is shown. It is not written to logs or the audit trail. The same link
  cannot be added twice to one unit (a SHA-256 fingerprint is stored for that check).
- Downloads are protected against server-side request forgery
  (`apps/api/src/ical/safe-fetch.ts`):
  - only `http:`/`https:` on the default ports, and no `user:password@` in the URL;
  - the host is resolved once and **every** address must be public. Loopback, private
    (10/8, 172.16/12, 192.168/16), link-local (169.254/16 incl. cloud metadata, fe80::/10),
    carrier-grade NAT, unique-local IPv6, multicast and IPv4-in-IPv6 forms are refused;
  - the connection goes to the address that was checked, so DNS rebinding cannot redirect it,
    and TLS still verifies the certificate for the host name;
  - redirects are followed by hand (at most 3), each one checked again, and https → http
    downgrades are refused;
  - 5 MB size limit, 20-second timeout, at most 5,000 events per calendar.
- `ICAL_ALLOW_PRIVATE_NETWORK=true` lifts the address checks for **local development and
  tests only**; the API refuses to start with it in production.

## Export (Bloomstone → other site)

Create a link per unit, optionally saying which site will read it, and paste it into that
site's "import calendar" setting.

- URL: `APP_PUBLIC_URL/api/v1/ical/<secret>.ics` (served through the web app). The secret is
  192 random bits; only its SHA-256 hash is stored, so the link is **shown once**. "New link"
  replaces it (the old one stops working at once); "Revoke" disables it.
- Contents: confirmed, checked-in and checked-out stays plus active owner, maintenance, hold
  and imported blocks, from 7 days ago to 2 years ahead. Pending, inquiry, cancelled and
  no-show bookings are left out.
- Every event is an all-day `VEVENT` with `DTEND` exclusive (the check-out date is free) and
  `SUMMARY:Not available`. **No guest names, contact details, booking references, prices,
  notes or block reasons** are included.
- Event UIDs are stable (`stay-<id>@bloomstone`, `block-<id>@bloomstone`), so a moved stay
  updates the other site's event instead of creating a duplicate. Cancelled stays simply
  disappear from the feed.
- Blocks imported from the site the link is for are **not echoed back** to it (choose the site
  when creating the link).
- "Last read by the other site" shows when the link was last fetched.
- Request paths under `/ical/` are masked in logs.

## API (`/api/v1`)

| Method & path                     | Permission        | Purpose                                                                                  |
| --------------------------------- | ----------------- | ---------------------------------------------------------------------------------------- |
| `GET /calendar-feeds`             | `bookings.read`   | Import feeds (status, last/next sync, error, upcoming blocks) and export links (no URLs) |
| `POST /calendar-feeds/import`     | `channels.manage` | Connect `{unitId, sourceKey, url, label?, pollIntervalMinutes}`; runs the first sync     |
| `PATCH /calendar-feeds/:id`       | `channels.manage` | Change name, interval, link, or `paused`                                                 |
| `POST /calendar-feeds/:id/sync`   | `calendar.write`  | Sync now                                                                                 |
| `GET /calendar-feeds/:id/runs`    | `bookings.read`   | Last 20 sync runs with changes                                                           |
| `POST /calendar-feeds/export`     | `channels.manage` | Create an export link `{unitId, sourceKey?}`; returns the URL once                       |
| `POST /calendar-feeds/:id/rotate` | `channels.manage` | New export link                                                                          |
| `POST /calendar-feeds/:id/remove` | `channels.manage` | Disconnect an import (releases its blocks) or revoke an export link                      |
| `GET /ical/<secret>.ics`          | public            | The export feed (`text/calendar`)                                                        |

Owners and admins connect and remove links (they contain secrets); operations staff can
sync; everyone can see the status.

## Tests

All tests use **local fixture files** (`apps/api/test/ical/fixtures/`, written in the styles
Airbnb and Booking.com use) served by a local server. **No live OTA feed has been connected
or tested**; do that with a real listing's link once the pilot is ready.

- `test/ical/ics.test.ts`: parsing (all-day, timed with `TZID` and UTC, durations, missing
  `DTEND`, cancellations, repeating and invalid events, not-an-iCalendar), time-zone
  conversion, writer (exclusive `DTEND`, folding, escaping, round trip).
- `test/ical/safe-fetch.test.ts`: 23 blocked and 4 allowed URL forms, DNS answer check,
  redirects, loops, size and time limits, HTTP errors, conditional requests.
- `test/ical/ical.test.ts` (database): connect and first sync, encryption at rest, duplicates,
  updates/removals/re-appearance, conditional requests, broken downloads with backoff and
  failing status, cooldown, conflict flagging, time zones, scheduler claim/lease/pause, export
  contents and privacy, no echo, rotation and revocation, disconnect, validation, roles and
  tenant isolation.
