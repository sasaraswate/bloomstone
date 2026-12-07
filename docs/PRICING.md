# Dynamic pricing

Playbook Prompt 9. Rule-based, deterministic price recommendations for each unit and night,
with previewed bulk changes, manual overrides, minimum-stay restrictions, price history and
an audit trail. **No live market data source is connected**, and **nothing is published to
any channel**: no connected channel accepts authorised rate updates yet.

Code: `apps/api/src/pricing/` (engine in `engine.ts`, which has no database access and is
unit-tested on its own), web in `apps/web/app/(app)/pricing/` and `components/pricing/`.

## Modes (per unit)

| Mode          | What happens                                                                                                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Manual**    | The stored price is authoritative. Recommendations are shown for reference only; "approve" is refused.                                                                                                                          |
| **Assisted**  | Recommendations are shown next to the current price. A manager selects nights, previews, and approves; only then does the price change.                                                                                         |
| **Automated** | Would publish recommendations to channels. **Refused (409)** until a channel connector that supports authorised rate updates exists and has been tested with authorised credentials. The web shows it disabled with the reason. |

New units start in manual mode. The demo data switches the demo units to assisted.

## Which price a guest pays for a night

1. An active **manual override** (not past its expiry) always wins.
2. Otherwise the **stored price** (an approved recommendation, or the base price after an override was removed).
3. Otherwise the unit's **base price**.

An expired override falls back to the base price. Recalculating recommendations never
touches stored prices or overrides; only an applied change does. The booking form's
"Use calendar prices" button totals these prices night by night (`GET /pricing/quote`).

## The formula

All money is integer paise and percentages are scaled integers (1% = 10,000), so results are
exact and identical on every run.

For each night:

1. **Collect rules** that apply to the unit: all-properties rules, rules for its property,
   and rules for the unit itself. Inactive rules, and rules whose optional active window
   (`startDate`–`endDate`) does not include the night, are ignored.
2. **One winner per price category.** The categories are: day of week, season, date range,
   event, occupancy, lead time, competitor. Within a category only the matching rule with the
   highest precedence is used, so contradictory rules are never multiplied or stacked.
   Precedence: higher `priority` first; on a tie, unit rule > property rule > all-properties
   rule; then rule id (so ties are still deterministic). Rules that matched but lost, or could
   not be evaluated (for example occupancy unknown, or competitor data missing or stale), are
   listed as "not used" with the reason.
3. **Set price**: if any winner is a _set price_ rule, the highest-precedence one sets the
   price outright and the other winners are ignored (and listed).
4. Otherwise **add the winners together** against the base price:

   ```
   raw = base × (1 + Σ percent adjustments) + Σ fixed ₹ adjustments
   ```

   Percentages are additive on the base, not compounded: Weekend +20% and Busy +15% give
   +35%, not 1.2 × 1.15.

5. **Round** half up to the unit's rounding increment (default ₹50).
6. **Clamp** to the unit's minimum and maximum price. The explanation says when this happened.

The explanation is built from the same steps, e.g.
`Base ₹4,000 · Weekend +20% · Busy +15% → ₹5,400`.

### Rule types

| Type             | Condition                                                                                                    | Notes                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Day of week      | ISO weekdays of the night (Mon = 1 … Sun = 7)                                                                | A night is the date it starts: Friday night = Fri                                                                                                           |
| Season           | `MM-DD` to `MM-DD`, every year, can cross 31 Dec                                                             |                                                                                                                                                             |
| Date range       | first and last night (inclusive)                                                                             |                                                                                                                                                             |
| Local event      | first and last night (inclusive), entered by an admin                                                        | Separate category from date range, so both can apply                                                                                                        |
| Occupancy band   | `minPercent`–`maxPercent` of the property's units held that night                                            | Held = confirmed/checked-in/checked-out stays and blocks. Single-unit properties are 0% or 100%                                                             |
| Lead time        | days between today (property time zone) and the night: `minDays` and/or `maxDays`                            |                                                                                                                                                             |
| Competitor rates | entered or imported rates for active listings in the **same city**, latest observation per listing and night | Only when the unit has "use competitor rates" on and at least `minSamples` (default 1) listings have a rate at most `maxAgeDays` old (default 7). See below |
| Minimum stay     | `minNights`, optionally only for arrivals on given weekdays                                                  | Restriction, never changes price                                                                                                                            |
| Gap nights       | `maxGapNights`                                                                                               | Restriction: a free gap of that length or less between two held stays gets minimum stay = gap length                                                        |

Adjustments: percent (−90% to +300%), fixed ₹ (± ₹1,00,000), or set price.

<a id="competitor-rule"></a>**Competitor rule**: the target is the median of the **fresh** rates (captured at most
`maxAgeDays` ago; stale ones are ignored) × (1 + `offsetPercent`). If fewer than `minSamples`
listings have a fresh rate, the rule does not apply and the explanation says so.
The rule moves `weightPercent` (default 50%) of the way from the base towards that target,
capped at ± the rule's value (a maximum change, default suggestion 15–20%). Example: base
₹4,000, median ₹5,200, weight 50% → +15% → ₹4,600.

### Minimum stay

Separate from price. For each night: a minimum stay **set by hand** on that night (bulk
action "Set minimum stay", stored in daily availability) wins; otherwise the winning
minimum-stay rule; then gap-night lowering applies; otherwise the default rate plan's
minimum stay. It is shown on the calendar and as a warning in quotes. **It is not yet
enforced when a booking is created** (see Known limitations).

## Changing prices

Every change is **previewed first**: `POST /pricing/preview` returns each selected night's
before and after and whether it will change, be skipped (night has passed; manual override
kept when approving) or stay the same. `POST /pricing/apply` repeats the calculation inside a
transaction (locking the unit's pricing profile) and **refuses with 409** if the result no
longer matches what the preview showed (for example a rule or booking changed in between).

| Action                  | Effect                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Approve recommendations | Assisted mode only. Stores the recommendation as the price. Nights with an active manual override are skipped.            |
| Set a manual price      | Must be within the unit's min–max. Optional "keep until" date (last night it applies; ends at local midnight) and reason. |
| Remove manual overrides | Returns the nights to the base price.                                                                                     |
| Set minimum stay        | Sets or clears the by-hand minimum stay for the nights.                                                                   |

Each changed night writes a `pricing_logs` row (append-only): action, previous and new price,
the IDs of the rules applied, the **full input snapshot** (base, min, max, rounding,
occupancy, units left, lead time, gap length, competitor median and age, and a copy of every
rule as it was) and the explanation. An expired override found while applying gets its own
`override_expired` row. One audit-log entry is written per apply. The night's price history
is shown in the web day panel (`GET /pricing/history`).

## Competitor rates

Since Prompt 10, competitor listings and rates are managed under **Pricing → Competitors**.
You can enter them by hand or import them by CSV with a preview, and compare them under
**Pricing → Market comparison**. See [MARKET.md](MARKET.md) for the CSV format, staleness,
the comparison and the provider contract. Rates must come from sources the user is allowed
to use; **Bloomstone never reads OTA websites**. The pricing page always states that no live
market data is connected and how old the rates are. Competitor rules skip stale data.

## Permissions

Everyone in the workspace can view prices, recommendations, rules and history. Owners,
admins and managers (`pricing.write`) change modes, rules and prices and import competitor
rates.

## Demo data and the 90-day sample

`POST /pricing/sample` (button "Load demo rules") and the demo seed add, as ordinary
editable data: 11 rules (weekend +20%; peak 15 Dec–5 Jan +30%; monsoon 15 Jun–15 Sep −20%;
a local festival 24–26 days ahead +25%; occupancy 0–30% −10% and 70–100% +15%; last minute
0–3 days −10%; 60+ days ahead +5%; competitor weight 50% offset −5% cap 15%; weekend minimum
stay 2 nights; gap nights ≤ 2), four fictional competitor listings with 120 days of
example rates (three in Goa, plus one in Dapoli captured 10 days ago so it shows as stale), and switch the demo units to assisted mode with competitor rates on. Values
are illustrative, not advice. It is idempotent (rules and listings matched by name).

[`docs/samples/pricing-90-days.csv`](samples/pricing-90-days.csv) is a 90-day price
calendar for demo unit G-101 from 7 Dec 2026, computed by the real engine from the demo
data only. Regenerate it with:

```bash
pnpm --filter @bloomstone/api pricing:sample 2026-12-07 G-101
```

## API

| Method and path                                                                         | Permission           | Purpose                                                                                                          |
| --------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `GET /pricing/units`                                                                    | bookings.read        | Units with mode, rates                                                                                           |
| `GET /pricing/calendar?unitId&from&to`                                                  | bookings.read        | Up to 186 nights: price, recommendation, explanation, min stay, occupancy, competitor median, data-source status |
| `GET /pricing/calendar.csv?unitId&from&to`                                              | bookings.read        | Same as CSV                                                                                                      |
| `GET /pricing/quote?unitId&checkIn&checkOut`                                            | bookings.read        | Nightly prices and total for a stay                                                                              |
| `GET /pricing/history?unitId&date`                                                      | bookings.read        | Price log for one night                                                                                          |
| `PATCH /pricing/profiles/:unitId`                                                       | pricing.write        | Mode, rounding, use competitor rates                                                                             |
| `POST /pricing/preview`                                                                 | pricing.write        | Preview a change                                                                                                 |
| `POST /pricing/apply`                                                                   | pricing.write        | Apply a previewed change (`expected` required)                                                                   |
| `GET/POST /pricing/rules`, `PATCH /pricing/rules/:id`, `POST /pricing/rules/:id/delete` | read / pricing.write | Rules                                                                                                            |
| `POST /pricing/sample`                                                                  | pricing.write        | Load demo pricing data                                                                                           |
| Competitor listings, rates, CSV import, comparison                                      | see MARKET.md        | Moved to `/market/*` in Prompt 10                                                                                |

## Tests

- `apps/api/test/pricing/engine.test.ts`: weekends, occupancy bands, lead time, events and
  seasons (incl. across new year), additive categories, one rule per category, set price,
  min/max clamping, rounding, competitor weighting and staleness, restrictions and gap
  nights, inactive rules and windows, missing data, determinism, overrides and expiry.
- `apps/api/test/pricing/pricing.test.ts` (database): manual/assisted/automated modes,
  preview and apply with logs and audit, stale-preview refusal, overrides within min/max and
  their expiry, minimum stay and quotes, competitor rates in recommendations, CSV export, demo data,
  permissions and tenant isolation.
- `apps/api/test/pricing/sample.test.ts`: the 90-day sample,
  override expiry time.
- `apps/web/lib/pricing.test.ts`: heatmap steps, week grid, rule descriptions.
