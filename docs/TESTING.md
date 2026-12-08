# Testing

Playbook Prompts 14 and 15. What is tested, how to run it, and the latest results. CI runs every
suite here on every pull request (`.github/workflows/ci.yml`).

## Suites

| Suite                    | Where                         | What it covers                                                                                                                                                                                                        |
| ------------------------ | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API unit and integration | `apps/api/test/`              | Services and HTTP routes against a real PostgreSQL test database: row-level security on every table, role permissions, bookings and concurrency, iCal, channels, pricing, reports, billing, privacy, route inventory. |
| Web unit                 | `apps/web/**/*.test.ts`       | Formatting, form logic, calendar layout, API client helpers.                                                                                                                                                          |
| End-to-end (browser)     | `apps/e2e/tests/`             | Real web app + real API + real database in Chromium (Playwright).                                                                                                                                                     |
| Load                     | `scripts/load/load-test.mjs`  | Many simulated users through the web app's API proxy.                                                                                                                                                                 |
| Pilot scenarios          | `scripts/pilot/run-pilot.mjs` | The 16 Bloomstone Stays pilot scenarios against a running API ([pilot report](BLOOMSTONE_PILOT_REPORT.md)).                                                                                                           |
| Backup and restore       | `scripts/ops/`                | Dump, restore into a scratch database, compare row counts ([OPERATIONS.md](OPERATIONS.md)).                                                                                                                           |
| Dependencies             | CI                            | `pnpm audit --prod --audit-level high` and `scripts/check-licences.mjs`.                                                                                                                                              |

### End-to-end tests

| Spec                  | Checks                                                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.spec`           | Sign up, create a workspace, sign out and in; session cookies are HttpOnly and SameSite.                                               |
| `isolation.spec`      | Two workspaces: lists never show the other's data; its records return 404; naming its id returns 403; a cross-site request is refused. |
| `property.spec`       | Guided setup creates a property and its units.                                                                                         |
| `booking.spec`        | Create a booking, double booking refused, cancel. Five simultaneous bookings for the same nights: exactly one wins.                    |
| `booking-import.spec` | Booking CSV import: a refused file names its rows; the corrected file imports.                                                         |
| `feedback.spec`       | Send feedback from the header; the owner sees it in Settings.                                                                          |
| `calendar.spec`       | Stays appear on the calendar; clicking a bar opens the booking.                                                                        |
| `pricing.spec`        | Demo pricing rules load and produce recommended prices.                                                                                |
| `reports.spec`        | Key figures show; CSV export downloads.                                                                                                |
| `headers.spec`        | Security headers on pages and API responses.                                                                                           |
| `a11y.spec`           | axe (WCAG 2.1 A and AA) on the main pages: no serious or critical problems.                                                            |
| `mobile.spec`         | Pixel 7: main pages fit the screen without sideways scrolling; the menu works.                                                         |

Each test signs up its own users, so tests never share data. Each test sends its own
`X-Forwarded-For` address, so the sign-up rate limit applies per test. That needs the API
to trust one proxy hop (`TRUST_PROXY=1`), as in production behind Caddy.

## Running

```bash
pnpm test        # unit + integration (needs the TEST_DATABASE_* variables, LOCAL_DEVELOPMENT.md)
```

End-to-end, against running servers (by default `http://localhost:3000`):

```bash
pnpm build
```

```bash
cd apps/api && TRUST_PROXY=1 node dist/main.js   # with the API settings loaded (LOCAL_DEVELOPMENT.md)
```

```bash
cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/
cd apps/web/.next/standalone/apps/web && PORT=3000 API_INTERNAL_URL=http://localhost:4000 node server.js
```

```bash
pnpm e2e
```

Other targets: `E2E_BASE_URL=https://staging.example.in pnpm e2e`. **Never against
production:** it creates accounts.

Load test (same servers): `pnpm load-test -- --users 20 --seconds 30`. Options:
`--users`, `--seconds`, `--think` (ms between a user's requests, default 1000), `--base`.
It fails if more than 1% of requests fail.

## Pilot runner

Runs the 16 pilot scenarios through the API with labelled test data and writes
`docs/pilot/run-<label>.md` and `.json`. It refuses production-looking addresses. The API
must run with `TRUST_PROXY=1`, `ICAL_ALLOW_PRIVATE_NETWORK=true` (the test iCal server is
local) and `CHANNEL_MOCK_ENABLED=true`, **development only**.

```bash
node scripts/pilot/run-pilot.mjs --base http://localhost:4000 --api-log api.log --label my-run
```

Options: `--only 3,4`, `--out`. `--api-log` (the API's log file) is needed for invite links
in development. Scenario 16's restore check needs `BACKUP_DATABASE_URL` and `ADMIN_URL`
(a role that can create databases); `RESTORE_AS_USER` runs it as another OS user.

## Latest results (2026-12-08)

```
apps/web test:  Test Files  17 passed (17)
apps/web test:       Tests  60 passed (60)
apps/api test:  Test Files  40 passed (40)
apps/api test:       Tests  527 passed (527)
```

```
  15 passed (20.1s)          # end-to-end: 14 desktop + 1 mobile
```

```
16 of 16 passed.            # pilot, docs/pilot/run-2-after-fixes.md
```

Lint, type checks, formatting and the production build pass. The licence check reports
"Licences OK: 315 production packages". `pnpm audit` reports one moderate advisory in a
development tool (S-16 in [SECURITY.md](SECURITY.md)) and nothing high or critical.

### Load test

The machine was 4 vCPUs and 15 GB, running the web app, the API and PostgreSQL together.
Each user loads the demo data, then repeatedly opens the dashboard, bookings, a booking,
the calendar, the pricing calendar and a 30-day report, and sometimes creates a booking.

**Before the fix (S-02), 20 users:** the report took 8.6 s at the median, and because the
API is one Node.js process, every other request's p99 reached 2–7 s.

**After the fix, 20 users for 30 s (the CI setting):**

```
request                   count  errors   p50 ms   p95 ms   p99 ms   max ms
GET /me                     103       0       11       77       77       77
GET /bookings               101       0       13       18       20       20
GET /bookings/:id            99       0       13       20       25       25
GET /calendar (month)        98       0       14       20       27       27
GET /pricing/calendar        97       0       18       27       32       32
GET /reports (30 days)       92       0       18       25       32       32
POST /bookings                6       0       28       32       32       32

total 596 requests in 31 s = 19.2 req/s; errors 0 (0.00%)
```

**After the fix, 50 users with 100 ms think time (stress):** 12,693 requests at
210.8 requests/s, 0 errors. p95 was 174–413 ms depending on the request, and the slowest
request was 603 ms.

**What this does not tell you:**

- It ran on a development machine, not the production server. The planned server
  (2 vCPU / 4 GB) is smaller: expect roughly half the throughput.
- Everything shared one machine, so the load generator competed with the app.
- Each user's data is small (demo inventory, a few bookings). Reports over a year of data
  for a large workspace will be slower.
- Network latency, TLS and Caddy were not in the path.
- Rate-limit counters are in memory (S-12), so this is a single API process only.
- Background jobs (iCal and channel sync) were off.

For the pilot and private beta (tens of users, not hundreds at once), this leaves a wide
margin.
