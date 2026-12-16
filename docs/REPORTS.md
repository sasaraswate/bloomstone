# Reports, finance and expenses: how every figure is calculated

Playbook Prompt 12. Code: `apps/api/src/finance/` (`report-math.ts` holds the arithmetic,
`reports.service.ts` loads the facts with SQL). Screens: **Reports** (`/reports`) and
**Expenses** (`/expenses`, its own tab in the side menu; the old `/reports/expenses` link redirects).

All money is handled as integer paise and never as floating point (ADR 0004). A report covers
the local dates `from` to `to`, **both inclusive**, in one currency: the workspace currency by
default. Properties, bookings, payments and expenses in other currencies are left out, listed
on the page, and **never converted**.

## Who can see what

| Role         | Reports | Expenses: add | Expenses: view | Expenses: edit, delete |
| ------------ | ------- | ------------- | -------------- | ---------------------- |
| Owner, admin | ✓       | ✓             | everyone's     | everyone's             |
| Manager      | ✓       | ✓             | everyone's     | their own              |
| Operations   | –       | ✓             | their own      | their own              |
| Read-only    | –       | –             | –              | –                      |

Members who see everyone's expenses also see who added each one ("Added by", also in the CSV).
Anyone else's expense reads as not found to a member who sees only their own. Permissions:
`expenses.record` (add), `finance.read` (see all), `finance.write` (change any, demo data).

## Which bookings count

- **Sold** statuses: `confirmed`, `checked_in`, `checked_out`, `no_show`. A no-show took the
  unit off sale, so its nights count as sold and its revenue as earned.
- `inquiry` and `pending` are not sold. `cancelled` bookings earn nothing. Any money kept or
  refunded for them shows under cash received.

## Three ways to count money (never added together)

| Measure            | What it is                                                            | Dated by                        |
| ------------------ | --------------------------------------------------------------------- | ------------------------------- |
| **Booking value**  | Gross total (tax included) of sold bookings **made** in the period    | Day the booking was created     |
| **Earned revenue** | What guests pay for the **nights stayed** in the period, before tax   | Each night of the stay          |
| **Cash received**  | Succeeded payments minus refunds recorded in the period, for any stay | Day the payment/refund was made |

"Day" means the local date in the property's time zone.

## Splitting a booking over its nights

Each booking has one financial breakdown (`booking_financials`, enforced by the database):
`gross = room + cleaning + extras − discount + tax` and `net = gross − OTA commission − payment fees`.

1. **The discount** comes off room revenue first, then the cleaning fee, then extras.
2. **Every component** (room after discount, cleaning, extras, tax, OTA commission, payment
   fees) is split **evenly over the stay's nights**. Leftover paise go to the first nights.
   For example, ₹100.00 over 3 nights is 33.34 + 33.33 + 33.33.
3. A report counts only the nights inside the period. A stay that crosses the period's
   boundary is split between periods. Because the parts add up exactly, a period that covers
   the whole stay **reconciles to the paisa** with the booking.

## Figures

| Figure                 | Formula                                                                                                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Room revenue           | Σ room-after-discount for sold nights in the period                                                                                                                                                             |
| Earned revenue         | room revenue + cleaning fees + extra fees (sold nights in the period)                                                                                                                                           |
| Tax collected          | Σ tax for those nights. **A liability, never revenue**; shown separately                                                                                                                                        |
| Net revenue            | earned revenue − OTA commission − payment fees                                                                                                                                                                  |
| Expenses               | Σ expenses dated in the period                                                                                                                                                                                  |
| Operating profit       | net revenue − expenses                                                                                                                                                                                          |
| Property contribution  | the same, for one property (its nights and its expenses); the property rows add up to the operating profit                                                                                                      |
| Unit-nights            | units × days in the period; archived units count only for the days before they were archived                                                                                                                    |
| Unavailable nights     | unsold unit-nights that could not be sold, each counted once under the first reason that applies: owner block → maintenance block → hold → unit inactive → closed by hand → booked on another site (iCal block) |
| Available nights       | unit-nights − unavailable nights                                                                                                                                                                                |
| Sold nights            | unit-nights covered by a sold booking (sold wins over any block)                                                                                                                                                |
| Occupancy              | sold ÷ available nights                                                                                                                                                                                         |
| ADR                    | room revenue ÷ sold nights                                                                                                                                                                                      |
| RevPAR                 | room revenue ÷ available nights (= ADR × occupancy)                                                                                                                                                             |
| Average length of stay | Σ nights ÷ number of sold stays that **start** in the period                                                                                                                                                    |
| Cancellation rate      | cancelled ÷ bookings **made** in the period (inquiries excluded)                                                                                                                                                |
| Channel mix            | sold nights and earned revenue in the period per booking source, with share of the total                                                                                                                        |

ADR and RevPAR use **room revenue only**. Cleaning and extra fees are excluded, which is the
usual industry convention, so the figures compare like for like. Ratios are rounded half up
to the paisa, and percentages to one decimal. When the denominator is 0, the figure shows "–".

## Avoiding double counting

- **Taxes** are kept out of every revenue figure and shown once, as tax collected. Expense
  categories have no tax category.
- **Cleaning**: the cleaning fee a guest pays is revenue. What you pay cleaners is a
  `cleaning` expense. These are two different flows and both are counted once. Cleaning fees
  never enter ADR.
- **Commission**: OTA commission recorded on a booking is deducted in net revenue. The
  `commissions` expense category is labelled "Other commissions", for agents or co-hosts.
  Do not record OTA commission as an expense too.

## Worked example (from the automated test)

The test uses one property with three units, period day 40 to day 49: 30 unit-nights.

| Booking | Stay (nights in period)    | Money                                                               |
| ------- | -------------------------- | ------------------------------------------------------------------- |
| b1      | R1, 4 nights (2 in period) | room 8,000, cleaning 1,000, GST 12% = 1,080, commission 1,500       |
| b2      | R2, 3 nights (3)           | room 10,000, cleaning 600, discount 400, payment fees 100           |
| b3      | R1, cancelled              | not counted                                                         |
| b4      | R3, 4 nights (2)           | room 7,001, cleaning 300, discount 7,100 (room → 0, cleaning → 201) |
| b5      | R2, pending                | not counted                                                         |

Blocks: an owner block on R2 for 2 nights, a maintenance block on R3 for 2 nights, and R3
closed by hand for 1 night.

- Room revenue = 4,000 + 9,600 + 0 = **13,600**. Cleaning = 500 + 600 + 100.50 = 1,200.50.
  Earned revenue = **14,800.50**.
- Tax collected = 540, commission = 750, fees = 100. Net revenue = **13,950.50**.
- Expenses = 3,500, so operating profit = **10,450.50**.
- Sold nights = 7. Unavailable nights = 5, so available nights = 25.
- Occupancy = **28.0%**, ADR = **1,942.86**, RevPAR = **544.00**.

## Expenses

- **Fields:** property (required), unit (optional, must belong to the property), category,
  amount (> 0), currency, date, vendor, notes, and an optional receipt reference (an invoice
  number or where the paper is kept; no file upload yet).
- **Categories:** rent / lease, utilities, cleaning, toiletries and supplies, marketing,
  maintenance and repairs, other commissions, other.
- **Currency** is always the property's currency. Dates may be up to a year ahead, for
  scheduled rent.
- **Changes** are written to the audit log. Deleting is a confirmed action, and the audit
  entry keeps the deleted values.
- **Demo expenses** (`is_demo = true`) can be loaded once. They are fictional placeholders
  and can be edited or deleted like any other expense.

## API and CSV

| Method                | Path                                                                                | Notes                                                                                |
| --------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| GET                   | `/api/v1/reports?from&to[&propertyId][&currency][&groupBy=day\|month]`              | At most 800 days                                                                     |
| GET                   | `/api/v1/reports/export?report=series\|properties\|channels\|occupancy\|bookings&…` | CSV. `bookings` lists each booking with its nights in the period, for reconciliation |
| GET                   | `/api/v1/expenses?from&to[&propertyId][&category][&format=csv]`                     |                                                                                      |
| POST / PATCH / DELETE | `/api/v1/expenses[/:id]`                                                            | finance.write                                                                        |
| POST                  | `/api/v1/expenses/sample`                                                           | Demo expenses, once                                                                  |

CSV files start with a UTF-8 byte-order mark. Text that a spreadsheet would run as a formula
is neutralised.

## Tests

- `test/finance/report-math.test.ts`: splitting without losing paise, the order the discount
  applies in, rounding, and a full report built from facts.
- `test/finance/finance.test.ts` (PostgreSQL): the worked example above; booking value, cash
  and cancellations; reconciliation of every sold stay to its financials; **reconciliation of
  the demo bookings and expenses to the report**, with per-property rows adding up to the
  totals; CSV exports; currency handling; permissions and tenant isolation.
