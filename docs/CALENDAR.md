# Calendar and availability

The central calendar (`/calendar`) shows every unit's reservations, owner/maintenance
blocks, holds and closed nights in month, week or day view. Availability is always decided by
the API and the database, never by the browser.

## Date semantics (read this first)

| Term                      | Meaning                                                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Date                      | A calendar date (`YYYY-MM-DD`) in the **property's local time zone**. No times, no UTC conversion. "Today" is computed in the property's zone. |
| Night                     | The night that starts on a date. A stay or block "occupies" nights, not days.                                                                  |
| Stay `checkIn → checkOut` | Occupies the nights `[checkIn, checkOut)`: check-in night included, **check-out date not occupied**. `nights = checkOut − checkIn ≥ 1`.        |
| Block `start → end`       | Same rule: nights `[startDate, endDate)`. `endDate` is the first night the unit is free again ("Free again on" in the UI).                     |
| Adjacent                  | A stay ending on 10 Dec and another starting on 10 Dec do **not** overlap (same-day turnover). Same for blocks.                                |
| Range query `from → to`   | Calendar and availability queries use `[from, to)`: `to` is exclusive.                                                                         |
| Closed night              | A night marked `closed` in the unit's daily availability (rates calendar). New bookings and confirmations over it are refused.                 |

On the timeline every day has two halves. A bar starts in the **afternoon** half of its
arrival date and ends in the **morning** half of its departure date, so back-to-back stays
share a day without overlapping. The day view lists each unit as _Arrives_, _Departs_,
_Staying_ or _Free tonight_.

## What holds a night

| Item                                        | Holds the night? | Notes                                                                                           |
| ------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------- |
| Booking: confirmed, checked in, checked out | Yes              |                                                                                                 |
| Booking: inquiry, pending                   | No               | Shown dashed; reported as "tentative" by `/availability`; cannot be confirmed over a held night |
| Booking: cancelled, no-show                 | No               | Hidden by default; use the Status filter to show them                                           |
| Block: owner stay, maintenance, hold        | Yes              | Conflict with confirmed stays both ways                                                         |
| Block: external (iCal, Prompt 8)            | No               | Recorded and **flagged as a conflict** if it overlaps a held night                              |

## How double booking is prevented

1. **Database constraint (the guarantee).** Every holding stay or block writes rows into
   `inventory_claims` through `SECURITY DEFINER` triggers. The table has a GiST exclusion
   constraint `inventory_claims_no_overlap` (`unit_id WITH =, nights WITH &&`), so PostgreSQL
   refuses an overlapping claim with SQLSTATE `23P01` no matter which code path wrote it.
2. **Pre-check (the friendly message).** Inside the same transaction the API checks
   `findHolds` / `closedNights` first and answers `409 CONFLICT` with
   `details.reason = "overlap"` (naming the booking or block) or `"closed"` (listing dates).
3. **Concurrency.** Two simultaneous requests can both pass the pre-check; the second to
   commit waits on the first's claim and then fails on the constraint, which the API also maps
   to `409 overlap`. Tests fire 8 overlapping booking requests at once (exactly one succeeds),
   a booking and a block at once (one wins), and two open SQL transactions directly.

The browser's live "Available / Not available" message calls `GET /availability`; it is a
hint only. The create request is checked again by the server.

## Conflicts and sync freshness

`GET /calendar` returns `conflicts` computed from **all** live bookings of the visible
units, ignoring the status/source filters:

- `overlap`: two holding items on the same night (should be impossible; shown if legacy or
  imported data ever contains one),
- `external_overlap`: an iCal block overlaps a held night (another site sold those nights),
- `closed_night`: a held stay covers a night that was later closed.

`sync` lists the unit's iCal feeds (labels and status only; feed URLs are never returned).
A feed is _stale_ when it has had no successful sync within 3 × its poll interval. Until
iCal import ships (Prompt 8) the page says no external calendars are connected.

## API (`/api/v1`)

| Method & path             | Permission       | Purpose                                                                                                               |
| ------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------- |
| `GET /calendar`           | `bookings.read`  | `from`, `to` (exclusive, ≤ 62 days), optional `propertyId`, `unitId`, `channel`, `status` (comma list). Max 200 units |
| `GET /availability`       | `bookings.read`  | `unitId`, `from`, `to` (≤ 366 nights): per-night state `available / booked / blocked / closed / unavailable`          |
| `POST /blocks`            | `calendar.write` | Create an owner / maintenance / hold block                                                                            |
| `GET /blocks/:id`         | `bookings.read`  | One block                                                                                                             |
| `PATCH /blocks/:id`       | `calendar.write` | Change dates, type or reason (re-checked for overlap); external blocks are read-only                                  |
| `POST /blocks/:id/cancel` | `calendar.write` | Release the nights (the block is kept as cancelled for history)                                                       |

Every block change is written to the audit log (`block.created / updated / cancelled`).

## Tests

- `apps/api/test/calendar/calendar.test.ts`: concurrency, adjacent stays and blocks, blocks vs
  stays, availability states, closed nights, calendar contents/filters/conflicts, roles and
  tenant isolation.
- `apps/api/test/db/schema-rules.test.ts`: two open transactions cannot both commit overlapping
  stays.
- `apps/web/lib/calendar.test.ts`: ranges, bar placement (including departures on the first
  visible day), day roles.
