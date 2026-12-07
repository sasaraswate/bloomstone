# Market intelligence

Playbook Prompt 10 (PRD FR-MKT-01 to FR-MKT-05). Your team records competitor listings and
the nightly rates they saw. Bloomstone compares those rates with your prices and can use
them as an optional pricing input.

> **No live market data is connected.** Bloomstone does not read, scrape or call Airbnb,
> Booking.com, MakeMyTrip or any other website or private API. It does not estimate
> occupancy, average daily rate (ADR) or RevPAR. Every competitor figure comes from someone
> in your workspace typing it in or importing a CSV, and each rate keeps its source and
> capture time.

## Pages

| Page                                                | Who can use it                                             | What it does                                                                                                                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Pricing → Competitors** (`/pricing/competitors`)  | Everyone views; owner/admin/manager edit (`pricing.write`) | List of listings with last capture time and a stale badge. Add or edit listings, add rates by hand, view a listing's rates, switch listings off, import a CSV, see providers.  |
| **Pricing → Market comparison** (`/pricing/market`) | Everyone                                                   | One property (and optionally one of its units) against active competitors in the same city, for the next 30, 60 or 90 nights. Chart and table view, plus a per-listing matrix. |

## Competitor listings

Fields: name (required), city (required), area/locality, public URL, property type
(apartment, villa, homestay, cottage, hotel, resort, other), bedrooms (0 = studio),
latitude/longitude (both or neither), notes, in use / switched off.

- The name must be unique within a city (case-insensitive).
- The public URL must be `http`/`https` with no username or password. It is a link for your
  team only. **Bloomstone never fetches it.** On screen it opens with
  `rel="noopener noreferrer nofollow"`.
- Switched-off listings keep their rates. They are left out of the comparison and of pricing
  rules.
- Listings are matched to your properties **by city**. A listing in a city where you have no
  property is allowed, and the list says so.

## Rates

Each rate is one listing, one night (stay date), a nightly rate, a currency, an optional
minimum stay, the time it was captured (`captured_at`) and its source. A rate is never
overwritten. Capturing the same night again adds a new observation. Comparisons and pricing
use the **latest observation per listing and night**. Older captures stay as history.

A rate is **stale** when it was captured more than **7 days** before today (in the
workspace's time zone). Stale rates:

- show a "Stale" badge, a `*` in the matrix, and a hollow marker on the chart when every rate
  for that night is stale;
- are still shown, so you can see the last known rate;
- are **ignored by competitor pricing rules**. A rule's `maxAgeDays` can be stricter or
  looser than 7.

### Manual entry

"Add rates" on a listing: first night, optional last night (up to 62 nights get the same
rate), nightly rate, currency (default INR), minimum stay, "seen on" date and time (not in
the future), and source (required, e.g. "Phoned the owner"). Rates already saved for the
same night, capture time and source are skipped.

### CSV import

Download the template from the Competitors page (`GET /market/rates/template`). It is UTF-8
with a header row. Columns can be in any order. Unknown columns are listed and ignored.

| Column                                                | Required | Rules                                                                                                                            |
| ----------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `competitor_name`                                     | yes      | ≤ 120 characters. A new name + city creates the listing                                                                          |
| `city`                                                | yes      | ≤ 80 characters                                                                                                                  |
| `stay_date`                                           | yes      | `YYYY-MM-DD`, a real date, within 365 days before and 730 days after today                                                       |
| `nightly_rate`                                        | yes      | Above 0, up to 2 decimals, no currency symbols or thousands separators                                                           |
| `currency`                                            | no       | ISO 4217 code (validated against the runtime's currency list). Default `INR`                                                     |
| `min_stay`                                            | no       | Whole number 1–30                                                                                                                |
| `captured_at`                                         | no       | `YYYY-MM-DD` (midnight in the workspace time zone) or an ISO date-time with or without an offset. Not in the future. Default now |
| `source`                                              | no       | ≤ 120 characters. Default "CSV import"                                                                                           |
| `locality`, `property_type`, `bedrooms`, `public_url` | no       | Used only when the listing is new                                                                                                |

The old Prompt 9 column `captured_on` is still accepted.

**Two steps.** Choosing a file runs a **preview** (`POST /market/rates/import?dryRun=true`).
The whole file is validated and the import runs inside a transaction that is then rolled
back, so **nothing is saved**. The preview shows rows read, new rates, duplicates skipped,
new listings, warnings and the first 20 rows. If any row is invalid, you get a table of row,
column and problem, and nothing can be imported. "Import N rates" then repeats the import for
real. Re-importing the same file adds nothing.

Errors: missing or duplicate columns, bad dates (e.g. `2027-13-01`), dates out of range, bad
amounts, unknown currency codes, bad minimum stay, future capture times, over-long text,
and the same listing, night, capture time and source twice in one file.

Warnings (the import still works):

- the city has none of your properties;
- the currency differs from your properties (no conversion is done);
- rows were captured more than 7 days ago;
- listings are switched off;
- rows are for past nights.

Maximum file size is 2 MB.

## Comparison

`GET /market/comparison?propertyId&unitId?&from&to&bedrooms?` (up to 92 nights). For each
night it shows:

- the number of listings with a rate, and how many of those are stale;
- low, median and high of the latest rates;
- the median of the fresh rates only (what pricing rules would use);
- your current price and recommendation for the chosen unit.

Only rates in the property's currency are included. Rates in other currencies are counted and
reported, never converted. The page always shows the last capture time and whether the data
is stale.

The chart uses your price (blue line), the competitor median (orange line) and the low–high
range (orange band). It has a crosshair tooltip and arrow-key navigation. A **table view**
shows the same numbers.

## Pricing input (configurable market adjustment)

The competitor rule from Prompt 9 is the only way market data affects prices. It works only
when the unit's pricing profile has "use competitor rates" on and a competitor rule matches.
It is configured per rule:

| Setting         | Default | Meaning                                                                    |
| --------------- | ------- | -------------------------------------------------------------------------- |
| `weightPercent` | 50      | How far to move from the base price towards the target                     |
| `offsetPercent` | 0       | Target = fresh median × (1 + offset); e.g. −5 to sit just under the market |
| value (percent) | —       | Maximum change either way (cap)                                            |
| `maxAgeDays`    | 7       | Rates older than this are ignored for this rule                            |
| `minSamples`    | 1       | The rule applies only when at least this many listings have a fresh rate   |

The explanation names the median, the number of listings and their age. When the rule
cannot apply, it says why: no rates, all too old, or too few listings. See
[PRICING.md](PRICING.md#competitor-rule).

## Market-data providers (contract only)

`apps/api/src/market/providers/provider.ts` defines how a **licensed** market-data API (for
example AirDNA or Key Data) would plug in:

- `MarketDataProvider`: `id`, `name`, `licence`, `documentationUrl`, `metrics` (from `adr`,
  `occupancy_rate`, `revpar`, `active_listings`, `competitor_rate`) and
  `fetch(request, credentials)`.
- Credentials are passed in at call time from server-side, encrypted storage (decision 30).
  They never come from source code or the browser.
- Every observation carries **provenance**: provider, endpoint, licence, retrieval time and
  an optional request id. `checkObservation` rejects observations with missing or mismatched
  provenance, or with a metric the provider did not declare. `recordObservations` writes
  them to the `market_data` table (duplicates ignored).
- `MARKET_PROVIDERS` is **empty**. No provider is implemented, called or tested, and
  `GET /market/providers` reports `liveMarketData: false`.

Adding a provider needs a signed licence and documented API access. It also needs a test
with authorised credentials and the founder's approval of its cost. AirDNA and similar
services are paid subscriptions priced per market. Their cost is not known yet, so get a
written quote and check it against the ₹50,000 budget before committing. Until then the screens show only entered or imported data, and no
occupancy or ADR figures exist anywhere in the product.

## API

| Method and path                                | Permission    | Purpose                                                  |
| ---------------------------------------------- | ------------- | -------------------------------------------------------- |
| `GET /market/competitors?status&city`          | bookings.read | Listings with rate counts, last capture, stale flag      |
| `POST /market/competitors`                     | pricing.write | Add a listing                                            |
| `GET /market/competitors/:id?from&to`          | bookings.read | One listing and its rates (age, stale, latest per night) |
| `PATCH /market/competitors/:id`                | pricing.write | Edit, switch off/on                                      |
| `POST /market/competitors/:id/rates`           | pricing.write | Manual rates for one night or a range                    |
| `GET /market/rates/template`                   | bookings.read | CSV template                                             |
| `POST /market/rates/import?dryRun=true\|false` | pricing.write | CSV import (`Content-Type: text/csv`), preview first     |
| `GET /market/comparison`                       | bookings.read | Per-night comparison and summary                         |
| `GET /market/providers`                        | bookings.read | Connected providers (none)                               |

Every change writes an audit-log entry: `market.competitor_created`,
`market.competitor_updated`, `market.rates_added` or `market.rates_imported`. All tables
are tenant-scoped with row-level security.

## Demo data

"Load demo rules" on the Pricing rules page (or `pnpm db:seed`) adds four **fictional**
listings, each noted "DEMO DATA": three in Goa (captured 0–2 days ago) and Konkan Cottages in
Dapoli (captured 10 days ago, so it shows as stale). They are ordinary editable rows.

## Tests

- `apps/api/test/market/competitor-csv.test.ts`: CSV parsing, defaults, every invalid
  cell, duplicate rows and columns, date and currency helpers, and the provider contract
  (provenance checks, using a test double).
- `apps/api/test/market/market.test.ts` (database): listings and validation, manual rates,
  preview saves nothing, validation errors, import and no-op re-import with audit, stale
  marking, the comparison numbers, pricing using only fresh rates and `minSamples`,
  switched-off listings left out, providers and template, permissions and tenant isolation.
- `apps/api/test/pricing/engine.test.ts`: freshness and `minSamples` in the engine.
- `apps/web/lib/market.test.ts`: chart ticks, gaps and labels.
