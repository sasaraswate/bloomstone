# Onboarding journey and demo workspace

Playbook Prompt 16. How a new beta customer goes from invitation to using Bloomstone daily,
and the demo workspace used to show the product.

## Journey

| Step | Who                | What happens                                                                                                                                                                      | In the app                                           | Done when                                 |
| ---- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------- |
| 0    | You                | Qualify against the [ideal customer profile](LAUNCH_PLAN.md#ideal-customer-profile-beta); send the [beta agreement](legal/BETA_AGREEMENT_CHECKLIST.md)                            | –                                                    | Agreement signed                          |
| 1    | Customer           | Signs up, names the workspace                                                                                                                                                     | `/signup` → `/onboarding`                            | Workspace exists                          |
| 2    | You                | Set the plan (Professional for the beta) and note the beta end date                                                                                                               | **Admin → workspace → Subscription**                 | Plan shows on their Billing page          |
| 3    | Customer, with you | **Onboarding call (45 min).** Share screen.                                                                                                                                       |                                                      |                                           |
| 3a   |                    | Properties and units: guided setup for one property, or the [inventory template](templates/bloomstone-inventory-template.csv) for many                                            | **Properties → Add property** or **Import**          | Every unit has a code, capacity and rates |
| 3b   |                    | Existing bookings from each OTA's export or their spreadsheet, using the [bookings template](templates/bloomstone-bookings-template.csv) ([DATA_MIGRATION.md](DATA_MIGRATION.md)) | **Bookings → Import bookings**: preview, fix, import | Calendar matches their reality            |
| 3c   |                    | iCal: paste each OTA's export link into Bloomstone; paste Bloomstone's link into each OTA ([help](help/ical-calendar-sync.md))                                                    | **Calendar → Calendar sync**                         | Each feed shows _Up to date_              |
| 3d   |                    | Invite the team with the right roles ([help](help/team-and-roles.md))                                                                                                             | **Settings → Team**                                  | Housekeeping staff can sign in on a phone |
| 4    | Customer           | First week: enters new bookings, marks check-ins and check-outs, housekeeping uses the task list                                                                                  | Dashboard, Bookings, Housekeeping                    | Active on 4+ days in week 1               |
| 5    | Customer           | Week 2: pricing rules for weekends and season in **assisted** mode; approve a week of prices; copy them to the OTAs by hand                                                       | **Pricing**                                          | One approval                              |
| 6    | Customer           | Week 3: expenses for the month; first profit report                                                                                                                               | **Reports → Expenses**, **Reports**                  | Report viewed                             |
| 7    | You                | Weekly 15-minute check-in; day-25 interview ([FEEDBACK.md](FEEDBACK.md))                                                                                                          | **Admin → Feedback**, **Admin → Beta metrics**       | Notes recorded                            |

**Activation**, the first milestone in [BETA_METRICS.md](BETA_METRICS.md), means all units are
set up, existing bookings are imported, at least one iCal feed is syncing, and a booking has been
created in Bloomstone within 7 days of sign-up.

**Common stumbling blocks to check on the call:**

- Unit codes in spreadsheets turned into numbers (`0101` → `101`). Keep code columns as text.
- OTA exports in the wrong date format. The template wants `YYYY-MM-DD`.
- iCal link pasted in the wrong direction. _Import_ is the OTA's link; _export_ is Bloomstone's.
- Past stays still marked `confirmed`. They must be `checked_out`; the import says so per row.

## Demo workspace

For sales calls and for customers who want to try before importing.

| Way                               | What you get                                                                                                                                                                                     | How                                                                                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Seeded demo workspace** (yours) | "Bloomstone Stays (Demo)": Dapoli 8 × 1BHK and Goa 2 × 1BHK + 1 × 2BHK, 12 reservations covering every status and channel, pricing rules, competitor rates, expenses. Marked **Demo workspace**. | `pnpm --filter @bloomstone/api db:seed` (see [BOOKINGS.md](../BOOKINGS.md#demo-data))                                                                     |
| **Sample data in any workspace**  | The same inventory and data, loaded step by step                                                                                                                                                 | **Load sample inventory** (Properties), **Load demo reservations** (Bookings), **Load demo rules** (Pricing), **Load demo expenses** (Reports → Expenses) |

**All demo data is fictional and editable.** Names say "Demo" and guest names are made up.
For a sales demo, use a separate demo workspace, never a customer's. A customer who
explored with sample data should start their real setup in a **new workspace**, so demo
bookings never mix with real ones in reports.

**Demo script (15 minutes):**

1. Dashboard: today's arrivals, departures and who is in the house.
2. Calendar: a double booking refused; a bar opens the booking.
3. A booking: money breakdown (OTA commission, tax, "you receive"), payments, history.
4. Calendar sync: what iCal does, and **what it does not** (dates only).
5. Pricing calendar: why a night is priced as it is; approve a week.
6. Housekeeping: the clean created by a check-out.
7. Reports: occupancy, ADR, RevPAR, profit after expenses.
8. Finish with the [feature status table](LAUNCH_PLAN.md#2-what-is-live-and-what-is-not), so nothing is over-promised.
