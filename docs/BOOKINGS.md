# Bookings (reservations)

Playbook Prompt 6. Manual reservations with a full lifecycle, exact money, payment records
and permanent history. **No OTA is connected**: OTA bookings can be typed in from the OTA's
extranet (with the OTA's booking ID), and connectors will later use the same import path.

## What a booking holds

| Area     | Fields                                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------ |
| Identity | Internal UUID; human-readable reference `BK-XXXXXX` (no 0/O/1/I); demo bookings use `DEMO-1001`…                         |
| Where    | Tenant, property, unit                                                                                                   |
| Guest    | Full name; optional phone, email, country. Nothing else (no ID documents, addresses or cards)                            |
| Source   | Channel (Direct, Manual, Airbnb, Booking.com…) and the source's booking ID                                               |
| Stay     | Check-in, check-out (local dates; check-out is the departure day), nights (computed by Postgres)                         |
| Guests   | Adults, children (count against unit capacity), infants (not counted)                                                    |
| Status   | inquiry, pending, confirmed, checked_in, checked_out, cancelled, no_show                                                 |
| Money    | Room revenue, cleaning fee, extras, discount, tax (lines with rates), gross, OTA commission, payment fees, net, currency |
| Payments | Payment and refund records (UPI, cash, bank transfer, card, OTA payout, other) → payment status                          |
| Other    | Cancellation reason and time, confirmed time, internal notes, event history                                              |

## Rules

- **Dates:** check-out must be after check-in; at most 365 nights. Back-to-back stays are fine
  (one leaves on the day the next arrives).
- **Double booking:** confirmed, checked-in and checked-out stays hold the unit's nights. The
  database refuses an overlapping hold (exclusion constraint, safe under concurrency); the API
  answers 409 naming the other booking. Inquiries and pending bookings hold nothing, but the
  booking page warns about overlaps, and confirming one is refused if the nights are taken.
  Cancelling or marking a no-show releases the nights.
- **Nights another site shows as taken** (pilot defect D-02): if an imported iCal calendar
  has an event on any of the nights, creating, editing (dates or unit) or confirming/checking
  in a booking is refused with `409` and `details.reason = "external_block"`, listing each
  block's dates and feed label. The form explains it and offers "I checked the other site:
  these nights are free there. Save anyway."; the API takes `acceptExternalOverlap: true`.
  Saving anyway is recorded in the audit log, and the calendar still flags the overlap as a
  conflict. Bookings imported from a channel are not checked this way: they are usually the
  same booking the calendar shows.
- **Lifecycle:**

  | From                            | Allowed next                   |
  | ------------------------------- | ------------------------------ |
  | inquiry                         | pending, confirmed, cancelled  |
  | pending                         | confirmed, cancelled           |
  | confirmed                       | checked_in, no_show, cancelled |
  | checked_in                      | checked_out                    |
  | checked_out, cancelled, no_show | none (closed)                  |

  Check-in is possible from the check-in date until the day before check-out (property time
  zone); no-show only from the check-in date. Cancelling needs a reason. The reason is kept
  on the booking only; the history records that one was given, so erasing a guest
  ([SECURITY.md](SECURITY.md#guest-erasure)) can clear it.

- **Editing:** open bookings can change everything. Checked-in: the unit and check-in date are
  fixed. Closed bookings: only guest details, notes and amounts. Moving to another unit needs a
  property with the same currency, and capacity is checked.
- **Money** (exact decimals, never floats; computed only on the server, with a matching live
  preview in the form):
  - gross = room + cleaning + extras − discount + tax
  - net = gross − OTA commission − payment fees
  - Tax is either a typed amount or tax lines (name + rate) applied to the taxable amount
    (room + cleaning + extras − discount), rounded half-up to the paisa. **Rates are entered by
    the user**, never hard-coded (GST on stays depends on the tariff and changes). The rate is
    stored with each line, so later rate changes never alter old bookings.
  - A discount larger than the charges is refused; the database re-checks both identities.
  - Room revenue defaults to the unit's base rate × nights. When the stay length changes and no
    new total is given, room revenue is re-priced at the same nightly average and taxes are
    recomputed.
- **Payment status** comes from the payment records: unpaid, partially_paid, paid (received ≥
  gross), partially_refunded, refunded. A refund cannot exceed what was received. Removing a
  payment record (to fix a mistake) is limited to owners and admins.
- **External IDs are never imported twice:** unique per channel account + external ID, or per
  tenant + channel + external ID for bookings typed in without a connected account. A duplicate
  is refused with the existing booking's reference. `BookingsService.importExternal` returns the
  existing booking instead of creating a second one (for future connectors).
- **History:** every create, edit, status change, cancellation, amount change and payment writes a
  `booking_events` row (append-only, enforced by a trigger) and an `audit_logs` row. Guest
  personal data is kept out of both: history records only _which_ guest fields changed.

## Importing existing bookings

Pilot defect D-01. **Bookings → Import bookings** (or `POST /bookings/import`, `text/csv`)
brings in current and past reservations when a business starts using Bloomstone. Download the
template first (`GET /bookings/import/template`). Up to 2 MB / 2,000 rows per file.

| Column                                                                                                          | Required | Notes                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `property_code`, `unit_code`                                                                                    | Yes      | Codes as on the Properties page (any case). Archived units are refused. Several units comma-separated for a group      |
| `check_in`, `check_out`                                                                                         | Yes      | `YYYY-MM-DD`                                                                                                           |
| `guest_name`                                                                                                    | Yes      | Plus optional `guest_email`, `guest_phone`, `guest_country`                                                            |
| `status`                                                                                                        | No       | `confirmed` (default), `pending`, `inquiry`, `checked_in` (stay in progress), `checked_out` (ended). No cancelled ones |
| `adults`, `children`, `infants`                                                                                 | No       | Default 1, 0, 0; checked against the unit's capacity                                                                   |
| `channel`, `external_booking_id`                                                                                | No       | `Booking.com`, `booking_com`, `Airbnb`… are accepted; blank is `manual`                                                |
| `room_revenue`, `cleaning_fee`, `extra_fees`, `discount_amount`, `tax_amount`, `ota_commission`, `payment_fees` | No       | Room revenue defaults to base rate × nights                                                                            |
| `internal_notes`                                                                                                | No       |                                                                                                                        |

- **One guest, several units (group booking):** list the units in one row, comma-separated:
  `unit_code` `"D-101,D-102,D-103"` (spreadsheet apps add the quotes when saving as CSV). Up to
  20 units per row. The row becomes one booking per unit, each with the guest's details.
  Adults, children, infants and every amount are shared out evenly (leftover guests and paise
  go to the first units, so the parts add up exactly); each unit needs at least one adult and
  its own capacity is checked. An OTA booking ID is kept on the first unit's booking (the
  database allows an ID once per channel); every booking's internal notes name the group, e.g.
  `Group booking 2 of 3 (D-101, D-102, D-103), booking ID HM123`. The same booking ID on two
  separate rows is refused with a pointer to this form (before, the second row was skipped as
  a re-import, so a villa went missing without warning).
- **Preview first** (`?dryRun=true`): every row is checked against the database, nothing is
  saved.
- **All-or-nothing:** if any row has a problem (unknown unit, overlap with an existing
  booking or another row in the file, too many guests, unknown channel, an ended stay not
  marked `checked_out`…), nothing is saved and every problem is listed by row number (the
  header is row 1).
- **Safe to repeat:** a row whose channel + external ID exists, or (without an ID) whose
  unit, dates and guest name match an open booking, is reported as unchanged.
- An overlap with an imported iCal calendar is a **warning**, not an error: it is probably
  the same booking.
- Past stays (`checked_out`) get no cleaning task. Each booking's history starts with an
  `imported` event; the audit log records counts only, no guest data.
- **Only import data you are authorised to use.** Same roles as creating bookings.

## Permissions

| Action                                               | Roles                             |
| ---------------------------------------------------- | --------------------------------- |
| View bookings                                        | everyone (incl. read-only)        |
| Create, edit, change status, cancel, record payments | owner, admin, manager, operations |
| Remove a payment record                              | owner, admin                      |

## API (`/api/v1`)

| Method | Path                                | Purpose                                                                                                                                                                      |
| ------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/bookings`                         | List: `q` (guest, phone, email, reference, source ID), `status` (comma list), `propertyId`, `unitId`, `channel`, `from`/`to` (stays overlapping), `sort`, `page`, `pageSize` |
| POST   | `/bookings`                         | Create (status inquiry, pending or confirmed; `acceptExternalOverlap`)                                                                                                       |
| GET    | `/bookings/:id`                     | Detail: money, payments, balance, history, overlaps, allowed next statuses                                                                                                   |
| PATCH  | `/bookings/:id`                     | Edit                                                                                                                                                                         |
| POST   | `/bookings/:id/status`              | `{status}`: confirm, check in/out, no-show                                                                                                                                   |
| POST   | `/bookings/:id/cancel`              | `{reason}`                                                                                                                                                                   |
| POST   | `/bookings/:id/payments`            | Record a payment or refund                                                                                                                                                   |
| DELETE | `/bookings/:id/payments/:paymentId` | Remove a payment record (owner/admin)                                                                                                                                        |
| GET    | `/bookings/summary`                 | Today's arrivals, departures, in-house, next 30 days                                                                                                                         |
| GET    | `/bookings/channels`                | Sources a booking can be entered under                                                                                                                                       |
| POST   | `/bookings/sample`                  | Add the demo reservations to the sample units                                                                                                                                |
| GET    | `/bookings/import/template`         | CSV template for importing existing bookings                                                                                                                                 |
| POST   | `/bookings/import`                  | Import existing bookings (`text/csv`; `?dryRun=true` to preview)                                                                                                             |

## Demo data

`DEMO_BOOKING_SEED` (apps/api/src/db/seed-data.ts) holds 12 fictional reservations, one of
each status, across Direct, Manual, Airbnb, Booking.com, MakeMyTrip and Agoda, dated relative
to today. They load with `pnpm --filter @bloomstone/api db:seed` (demo tenant) or the **Load
demo reservations** button (any workspace that has the sample inventory), are never
duplicated, and can be edited or cancelled like real bookings. The GST rate and commission
percentages in them are example figures only.

## Tests

- `apps/api/test/bookings/booking-import.test.ts`: CSV import (preview, all-or-nothing, re-import, roles, other workspace).
- `apps/api/test/bookings/financials.test.ts`: money maths, rounding, payment status.
- `apps/api/test/bookings/bookings.test.ts`: 11 end-to-end API tests, covering:
  - create and validation
  - overlap and back-to-back stays
  - duplicate external IDs and idempotent import
  - edit and re-pricing, lifecycle, payments and refunds
  - search and filters
  - roles, tenant isolation and demo data
- `apps/web/lib/bookings.test.ts`: preview maths (same results as the server), dates, history text.
- Browser check (Playwright, 24 checks): list views and filters, create with live totals, duplicate/overlap/date errors, payment, edit and re-price, cancel, check-in, dashboard, mobile layout.
