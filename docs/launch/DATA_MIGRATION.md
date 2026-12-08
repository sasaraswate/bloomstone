# Customer data migration

Playbook Prompt 16. How to bring a customer's existing data into Bloomstone. The templates in
[templates/](templates/) are the same files the app offers for download. A test
(`apps/api/test/launch-templates.test.ts`) keeps them in step with the app.

**Only import data the customer is authorised to share with us.** The beta agreement covers
this ([legal/BETA_AGREEMENT_CHECKLIST.md](legal/BETA_AGREEMENT_CHECKLIST.md)). Do not ask for guest ID documents or card details:
Bloomstone has no place for them.

## Order

| #   | Data                        | Template                                                                                       | Where in the app               | Rules                                                                                                                                              |
| --- | --------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Properties and units        | [bloomstone-inventory-template.csv](templates/bloomstone-inventory-template.csv)               | **Properties → Import**        | One row per unit; property columns repeat. Codes identify rows, so re-importing updates instead of duplicating ([PROPERTIES.md](../PROPERTIES.md)) |
| 2   | Existing bookings           | [bloomstone-bookings-template.csv](templates/bloomstone-bookings-template.csv)                 | **Bookings → Import bookings** | All-or-nothing; every problem listed by row; safe to repeat ([BOOKINGS.md](../BOOKINGS.md#importing-existing-bookings))                            |
| 3   | iCal links                  | –                                                                                              | **Calendar → Calendar sync**   | After bookings, so imported stays and OTA blocks line up. A matching block is expected and noted                                                   |
| 4   | Competitor rates (optional) | [bloomstone-competitor-rates-template.csv](templates/bloomstone-competitor-rates-template.csv) | **Pricing → Competitors**      | Only rates seen publicly by a person. No scraping ([MARKET.md](../MARKET.md))                                                                      |
| 5   | Team                        | –                                                                                              | **Settings → Team**            | Invite by email with a role                                                                                                                        |
| 6   | Expenses                    | –                                                                                              | **Reports → Expenses**         | Entered by hand (no import yet). Start from the go-live month                                                                                      |

## Getting bookings out of other systems

| Source                       | Typical export                                  | Mapping notes                                                                                                         |
| ---------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Spreadsheet                  | Their own sheet                                 | Copy columns into the template; keep dates as `YYYY-MM-DD`                                                            |
| Airbnb                       | Reservations export (CSV) from the host account | Confirmation code → `external_booking_id`, channel `airbnb`. Payout figures go in `room_revenue` and `ota_commission` |
| Booking.com                  | Reservations export from the extranet           | Reservation number → `external_booking_id`, channel `booking_com`; commission column → `ota_commission`               |
| MakeMyTrip, Agoda and others | Booking reports from each extranet              | Channel `makemytrip`, `agoda`, …; booking id → `external_booking_id`                                                  |

OTA export formats change and differ by account, so **check each file with the customer**
rather than assuming columns. Always run **Preview** first. Nothing is saved until the
whole file is clean.

**How much history:** upcoming stays (required) and the last 12 months of past stays
(recommended, for reports and pricing context). Older history adds guest data without
much value. Leave it out unless the customer needs it.

## After importing

- [ ] Calendar spot-check with the customer: next 30 days, unit by unit, against each OTA's calendar.
- [ ] Reports for last month match the customer's own revenue figure, roughly (tax excluded).
- [ ] Remove the source files from your laptop or email once imported. They contain guest data.
