# Properties and units (playbook Prompt 5)

Property and unit management: create, edit, view, archive and restore properties and their
rentable units, with amenities, photo metadata, search, CSV import/export, a guided setup
and dashboard counts. Code: `apps/api/src/properties/` (API) and
`apps/web/app/(app)/properties/` + `apps/web/components/properties/` (UI).

## Rules

| Rule                                                                                                                                                                | Where enforced                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Every route is tenant-scoped: membership + permission checked by `AccessGuard`; all queries run in `withTenant` (row-level security) and also filter by `tenant_id` | API + PostgreSQL                   |
| `properties.read`: all roles. `properties.write`: owner, admin, manager. Property history: owner, admin, manager                                                    | `auth/permissions.ts`              |
| Another workspace's ids answer `404` (records are invisible, not "forbidden")                                                                                       | RLS                                |
| Property code unique per workspace; unit code unique per property (codes are upper-cased)                                                                           | DB unique constraints → `409`      |
| Rates are exact decimals with `minimum ≤ base ≤ maximum`, also after a partial edit                                                                                 | API (Zod + merge check) + DB check |
| Latitude/longitude given together, −90…90 / −180…180, ≤ 6 decimals                                                                                                  | API + DB check                     |
| Bathrooms in halves (1, 1.5, 2 …); guests 1–100; bedrooms 0–50                                                                                                      | API + DB check                     |
| Archive, never delete. Archiving a property archives its units; restoring brings back exactly the units archived with it                                            | API                                |
| Archiving is refused (`409`) while the property/unit has an inquiry, pending, confirmed or checked-in booking ending today or later (in the property's time zone)   | API                                |
| Archived properties/units cannot be edited or receive units; restore first                                                                                          | API                                |
| A property's currency cannot change once it has any booking; without bookings, its units' rate plans and pricing profiles follow the new currency                   | API                                |
| Every new unit gets a default `STANDARD` rate plan and a `manual` pricing profile in the property currency (same helper as the seed: `db/inventory-defaults.ts`)    | API                                |
| New workspaces get the default amenity catalogue the first time they save inventory; custom amenities can be added per workspace                                    | API                                |
| Every create/update/archive/restore/photo change writes an audit row with before/after (changed fields only) in the same transaction                                | API                                |
| Photos are metadata only: `storage_key` is `NULL` (placeholder) until file storage is configured; at most 50 per property                                           | API                                |

## API (all under `/api/v1`)

| Method & path                                                                         | Permission   | Notes                                                                                                                                                      |
| ------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /properties?q=&status=active\|archived\|all&city=&page=&pageSize=`               | read         | Search name/code/city/state; page size ≤ 100; returns `cities` for the filter                                                                              |
| `POST /properties`                                                                    | write        | Optional `units: [...]` (≤ 200) creates the property and units in one transaction (guided setup). Country, currency and time zone default to the workspace |
| `GET /properties/:id`                                                                 | read         | With amenities, units (incl. archived) and photos                                                                                                          |
| `PATCH /properties/:id`                                                               | write        | Partial; `amenityKeys` replaces the set                                                                                                                    |
| `POST /properties/:id/archive`, `/restore`                                            | write        |                                                                                                                                                            |
| `GET /properties/:id/history`                                                         | write        | Latest 100 audit entries for the property, its units and photos                                                                                            |
| `POST /properties/:id/units`                                                          | write        | `{ units: [...] }`, 1–200                                                                                                                                  |
| `GET /units?q=&propertyId=&status=current\|active\|inactive\|archived\|all&unitType=` | read         | Paginated                                                                                                                                                  |
| `PATCH /units/:id`, `POST /units/:id/archive`, `/restore`                             | write        | Status `active`/`inactive` via PATCH; archive via its route                                                                                                |
| `POST /properties/:id/photos`, `PATCH /photos/:id`, `DELETE /photos/:id`              | write        | Placeholder metadata                                                                                                                                       |
| `GET /amenities`, `POST /amenities`                                                   | read / write |                                                                                                                                                            |
| `GET /properties/summary`                                                             | read         | Dashboard counts                                                                                                                                           |
| `POST /properties/sample`                                                             | write        | Copies the sample pilot inventory (`seed-data.ts`, marked demo); skips codes that exist                                                                    |
| `GET /properties/import/template`, `GET /properties/export`                           | read         | CSV download                                                                                                                                               |
| `POST /properties/import?dryRun=true`                                                 | write        | Body is the CSV (`Content-Type: text/csv`, ≤ 2 MB)                                                                                                         |

## CSV import format

UTF-8 CSV (a byte-order mark is fine), comma-separated, with a header row. Columns may be in
any order; unknown or duplicated columns reject the file. **One row per unit**; a row with
all unit columns blank describes a property without units.

| Column                                 | Required       | Format                                                                             |
| -------------------------------------- | -------------- | ---------------------------------------------------------------------------------- |
| `property_code`                        | yes, every row | Letters, digits, `.` `_` `-`, ≤ 32 chars; rows with the same code are one property |
| `property_name`                        | yes*           | 2–120 chars                                                                        |
| `address_line1`, `address_line2`       | no             | ≤ 200 chars                                                                        |
| `city`                                 | yes*           | ≤ 100 chars                                                                        |
| `state`                                | no             | ≤ 100 chars                                                                        |
| `country_code`                         | yes*           | ISO 3166 alpha-2, e.g. `IN`                                                        |
| `postal_code`                          | no             | Letters, digits, spaces, dashes                                                    |
| `latitude`, `longitude`                | no             | Decimal degrees, both or neither                                                   |
| `time_zone`                            | yes*           | IANA, e.g. `Asia/Kolkata`                                                          |
| `currency`                             | yes*           | ISO 4217, e.g. `INR`                                                               |
| `check_in_time`, `check_out_time`      | no             | `HH:MM` 24-hour; default `14:00` / `11:00`                                         |
| `description`, `house_rules`           | no             | Text, ≤ 5000 chars                                                                 |
| `property_amenities`, `unit_amenities` | no             | Amenity keys separated by `;`, e.g. `wifi;parking`                                 |
| `unit_code`                            | for unit rows  | As `property_code`, unique within the property                                     |
| `unit_name`                            | for unit rows  | 1–120 chars                                                                        |
| `unit_type`                            | for unit rows  | `studio`, `1bhk`, `2bhk`, `3bhk`, `4bhk_plus`, `villa`, `room`, `other`            |
| `bedrooms`, `bathrooms`, `max_guests`  | for unit rows  | 0–50; 0–50 in halves; 1–100                                                        |
| `base_rate`, `min_rate`, `max_rate`    | for unit rows  | Nightly amount in the property currency, ≤ 2 decimals, min ≤ base ≤ max            |
| `unit_status`                          | no             | `active` (default) or `inactive`                                                   |

\* On later rows of the same property these may be left blank (they repeat the first row);
if filled they must match it exactly.

Behaviour:

- Rows are matched by `property_code` and `unit_code`: new codes are created, existing ones
  updated (all listed fields replaced; amenity sets replaced). **Nothing is deleted or
  archived**, and archived properties/units are reported as errors, not changed.
- The whole file is validated first (format, then against the workspace: amenity keys,
  archived records, currency changes on properties with bookings). If any row is wrong,
  nothing is written and every problem is returned with its row number (header = row 1)
  and column. A valid file is imported in one transaction.
- `?dryRun=true` runs the full check and returns what would be created/updated/unchanged.
- Limits: 2 MB, 2,000 data rows.
- Export writes active properties and their non-archived units in the same format, so an
  export can be edited and imported back. Text that a spreadsheet would treat as a formula
  (`= + - @`) is written with a leading `'`, which import removes.
- The template is the header plus the sample pilot inventory as example rows.

## Guided setup (web)

`/properties/new`: four steps, nothing saved until the last one.

1. **Property**: name, optional code, description, address, coordinates.
2. **Stay & amenities**: time zone, currency, check-in/out times, house rules, amenities
   (defaults come from the workspace settings).
3. **Units**: generate a run of similar units (e.g. 8 × 1 BHK coded `D-101`…`D-108`), edit
   or remove any, choose amenities for all units.
4. **Review**, then one request creates the property and units.

A new workspace's first visit also offers **Load sample inventory** (the pilot's
2 properties / 11 units as editable demo data) and **Import CSV**.

## Pilot data

The Bloomstone pilot inventory (Dapoli: 8 × 1BHK; Goa: 2 × 1BHK + 1 × 2BHK) lives only in
`apps/api/src/db/seed-data.ts` as data. It is used by the demo seed, the "load sample"
option and the CSV template; no application logic depends on its codes or names. Rates are
placeholders to be edited by the owner.

## Test results (2026-12-04)

| Suite                                                                     | Result                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API, all (`apps/api`, with PostgreSQL)                                    | 16 files, 239 tests passed                                                                                                                                                                                                                                                                                                             |
| — `test/properties/properties.test.ts`                                    | 70 tests: create with units and defaults, validation, conflicts, edit + audit diff, archive/restore with booking guard, currency change, search/filter/pagination, photos, amenities, sample + dashboard counts, CSV dry run/import/re-import/rejection/413, role matrix (5 roles × 11 routes), cross-tenant 404s, unauthenticated 401 |
| — `test/properties/csv.test.ts`                                           | 9 tests: CSV parser/writer, formula neutralisation, decimal helpers, import plan validation, export → import round trip                                                                                                                                                                                                                |
| Web (`apps/web`)                                                          | 28 tests passed (incl. unit generator, rate check, list URLs, money format)                                                                                                                                                                                                                                                            |
| Browser check (Playwright, production build, desktop 1280 px + iPhone 13) | 25/25: guided setup with 8 units, validation, unit edit, photo placeholder, unit archive, history, property edit, template download, CSV dry run + import + rejected file, search, dashboard counts, no horizontal overflow on mobile, unknown id → 404, no console errors                                                             |
