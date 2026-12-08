# Handover and project continuity

Playbook Prompt 17. Read this first in a new session.

**Do not assume this page is still true.** Re-run the checks in [How to verify](#how-to-verify)
before relying on it.

**Snapshot:** 2026-12-08, on `main` at the merge of [PR #21](https://github.com/sasaraswate/bloomstone/pull/21)
(Prompt 16). All 17 playbook prompts are done, and nothing is deployed.

## Read in this order

| Document                                                                 | Why                                                                           |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| [README.md](../README.md)                                                | Status and the documentation index                                            |
| [PRD.md](PRD.md)                                                         | Scope, requirements, risks, open decisions (D-01…D-09)                        |
| [ARCHITECTURE.md](ARCHITECTURE.md)                                       | Modular monolith, technology choices, costs, data flows                       |
| [DATABASE.md](DATABASE.md)                                               | 54 tables, row-level security, enforced rules, retention                      |
| [DECISIONS.md](DECISIONS.md) and [adr/](adr/README.md)                   | 94 recorded decisions and 6 ADRs. Do not reverse one without a reason         |
| [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md)                             | Setting up PostgreSQL roles and environment variables, and running everything |
| [BLOOMSTONE_PILOT_REPORT.md](BLOOMSTONE_PILOT_REPORT.md)                 | The pilot: 16 scenarios, 5 defects fixed, go/no-go                            |
| [launch/LAUNCH_PLAN.md](launch/LAUNCH_PLAN.md)                           | Beta plan, feature status, ranked launch backlog                              |
| [SECURITY.md](SECURITY.md), [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) | Open findings and limits                                                      |

## 1. Implemented features

Each feature is covered by API and database tests unless noted. The **Doc** column names the file under `docs/`.

| Area                    | What works                                                                                                                                                              | Doc                          |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Accounts and workspaces | Sign-up and sign-in (Better Auth, self-hosted), password reset, several workspaces per user, invitations, five roles, audit log                                         | ADR 0006                     |
| Tenant isolation        | PostgreSQL row-level security on every tenant table. It is tested on all 45 tenant tables, plus browser tests across workspaces                                         | DATABASE §3                  |
| Properties and units    | Create, edit, archive; CSV import and export; amenities; rate plans                                                                                                     | PROPERTIES.md                |
| Bookings                | Lifecycle, money (exact decimals), tax lines, payments, history, guests, CSV import of existing bookings, guest erasure                                                 | BOOKINGS.md                  |
| Calendar                | Month and day views, blocks, availability. Double bookings are prevented by a database exclusion constraint, tested with concurrent requests                            | CALENDAR.md                  |
| iCal                    | Import, export, rotating tokens, retries, protection against requests to internal addresses (SSRF), conflict flags. New bookings over external blocks need confirmation | ICAL.md                      |
| Pricing                 | Rule engine, explainable daily recommendations, minimum and maximum, manual and assisted modes, overrides, history                                                      | PRICING.md                   |
| Market intelligence     | Competitors and their rates (manual or CSV), freshness, comparison                                                                                                      | MARKET.md                    |
| Reports and finance     | Revenue, occupancy, ADR, RevPAR, channel mix, profit; expenses; CSV export; reconciliation tests                                                                        | REPORTS.md                   |
| Housekeeping            | Checkout cleans created by a database trigger; task flow; maintenance requests                                                                                          | HOUSEKEEPING.md              |
| Email                   | SMTP: the system's own account and each workspace's own account                                                                                                         | EMAIL.md                     |
| SaaS billing            | Plans, limits enforced in the database, trial, grace period, read-only mode, super-admin console                                                                        | BILLING.md                   |
| Beta tooling            | In-app feedback, product analytics without personal data, beta metrics page                                                                                             | launch/                      |
| Operations              | Docker Compose production files, Caddy, backup and checked restore scripts, health checks, release and rollback plans                                                   | DEPLOYMENT.md, OPERATIONS.md |

The API has 138 routes, each with declared access; a test keeps that inventory in step.

## 2. Scaffolded or mocked only

| Item                                                             | State                                                                                        |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| OTA connectors (Airbnb, Booking.com, Agoda, MakeMyTrip, Expedia) | Placeholders, each with a README. They need partner approval ([CHANNELS.md](CHANNELS.md))    |
| Channel framework (queue, webhooks, mapping)                     | Real code, but exercised only with the **mock** connector. The mock is refused in production |
| Automated pricing mode                                           | Refused (409) until a real connector exists                                                  |
| Razorpay                                                         | **Test mode only**. Live keys are refused; prices are not set (D-08)                         |
| Email delivery through real Gmail, Zoho or Outlook               | Untested. Tested only against a local SMTP server                                            |
| iCal with real OTA feeds                                         | Untested. Tested only with fixtures, a local test server and failure cases                   |
| Photos                                                           | Captions and order only; no file upload                                                      |
| Help centre                                                      | Markdown in `docs/launch/help/`, not published                                               |
| Legal documents                                                  | **Drafts**, not reviewed by a lawyer                                                         |

## 3. Test and build status (verified 2026-12-08 on `main`)

| Command                                                 | Result                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                        | OK                                                                      |
| `pnpm check` (format, lint, typecheck, test, build)     | Pass. API 40 files / **527 tests**; web 17 files / **60 tests**         |
| `pnpm e2e` (Chromium, against the built apps)           | **15 passed**                                                           |
| `node scripts/pilot/run-pilot.mjs` (16 pilot scenarios) | **16 of 16 passed**                                                     |
| `pnpm audit --prod --audit-level high`                  | No high or critical advisories. 1 moderate in a development tool (S-16) |
| `node scripts/check-licences.mjs`                       | "Licences OK: 315 production packages"                                  |
| GitHub Actions on PR #21 (`check`, `e2e`, `images`)     | All green                                                               |

## 4. Database migrations

- 13 migrations, `0000` to `0012_beta_feedback_analytics`, in `apps/api/drizzle/`.
- They are forward-only, and each security part is hand-written at the end of its file.
- Verified: the development database (`bloomstone`) and the test database (`bloomstone_test`)
  each have **13 rows** in `drizzle.__drizzle_migrations`, matching the journal.
- There is no production database yet.

To check:

```bash
psql "$DATABASE_MIGRATION_URL" -Atc "select count(*) from drizzle.__drizzle_migrations"
```

## 5. Known defects and risks

There are **no open product defects**. Pilot defects D-01 to D-05 are fixed.

Open risks, by severity:

| Ref   | Severity | Risk                                                                   | Needs                        |
| ----- | -------- | ---------------------------------------------------------------------- | ---------------------------- |
| S-09  | **High** | Backups are on the same server as the database                         | Choose off-site storage      |
| D-02  | High     | Not deployed: no hosting, domain or TLS                                | Choose hosting               |
| Legal | High     | Terms, privacy policy and data processing terms not reviewed           | A lawyer                     |
| S-17  | Medium   | Log retention may not meet the CERT-In directions (180 days)           | Lawyer, then a cost decision |
| S-10  | Medium   | No uptime alerting or status page                                      | A free monitor account       |
| U-3   | Medium   | No real or approved Bloomstone data tested yet                         | An anonymised export         |
| iCal  | Medium   | Not yet verified with real OTA feeds; the inherent delay of iCal stays | Bloomstone Stays' listings   |
| S-15  | Low      | No automatic purge of raw channel messages and logs                    | Retention decision           |
| S-12  | Low      | Rate-limit counters are in memory (a single API process only)          | Only when scaling out        |

The full lists are in [SECURITY.md](SECURITY.md), [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)
and [the pilot report](BLOOMSTONE_PILOT_REPORT.md).

## 6. Git

- `main` is clean, and every pull request is merged: 21 merged, none open.
- 20 remote `claude/*` branches remain from merged pull requests. They can be deleted on
  GitHub when you like; nothing on them is unmerged.
- The workflow is one branch and one PR per milestone, targeting `main`.
  - GraphQL is blocked from the cloud sessions, so PRs are opened with
    `gh api repos/sasaraswate/bloomstone/pulls`.
  - The founder merges.

## 7. Next milestone

The playbook's 17 prompts are complete, and the
[MVP definition of done](#mvp-definition-of-done) is met in development. The next work is
**launch backlog items 1 to 6** ([LAUNCH_PLAN.md §6](launch/LAUNCH_PLAN.md#6-launch-backlog)).
Each needs a decision or an account from you first:

1. Off-site backups (S-09).
2. Hosting and deployment, through the release checklist in [DEPLOYMENT.md](DEPLOYMENT.md).
3. Uptime monitor and status page.
4. Legal review.
5. Checking iCal with Bloomstone Stays' real OTA listings.
6. A real system email account.

Then the controlled beta ([BETA_METRICS.md](launch/BETA_METRICS.md)).

## MVP definition of done

| Criterion (playbook)                                                                    | Status              | Evidence                                                                                                                                              |
| --------------------------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| A user can create an account and a separate tenant workspace                            | Pass                | `test/auth/auth-flow.test.ts`, `auth.spec`                                                                                                            |
| Tenant data cannot be accessed by another tenant, including through direct API requests | Pass                | `test/db/all-tables-isolation.test.ts`, `isolation.spec`, pilot scenario 14                                                                           |
| Users can create properties, units, guests and reservations                             | Pass                | `properties.test.ts`, `bookings.test.ts`, pilot scenarios 1–2                                                                                         |
| The calendar displays reservations and blocks correctly                                 | Pass                | `calendar.test.ts`, `calendar.spec`                                                                                                                   |
| Concurrent overlapping bookings for one unit cannot both be confirmed                   | Pass                | `schema-rules.test.ts`, `booking.spec` (race), pilot scenario 7                                                                                       |
| iCal import and export work against test fixtures, with clear calendar-only limits      | Pass                | `ical.test.ts`, `ics.test.ts`, pilot scenario 4, [ICAL.md](ICAL.md)                                                                                   |
| Pricing gives explainable daily recommendations within minimum and maximum              | Pass                | `engine.test.ts`, pilot scenarios 9–10                                                                                                                |
| Manual price overrides are preserved and audited                                        | Pass                | `pricing.test.ts`, pilot scenario 11                                                                                                                  |
| Revenue, commission, taxes and expenses reconcile against test cases                    | Pass                | `report-math.test.ts`, `finance.test.ts`, pilot scenario 12                                                                                           |
| Housekeeping tasks can be generated and completed                                       | Pass                | `finance.test.ts` (housekeeping), pilot scenario 13                                                                                                   |
| Plan limits are enforced on the server                                                  | Pass                | `billing.test.ts` (database trigger, concurrent requests)                                                                                             |
| Backups, restore, monitoring and rollback instructions exist                            | Pass (instructions) | [OPERATIONS.md](OPERATIONS.md), [DEPLOYMENT.md](DEPLOYMENT.md); restore checked in CI. The off-site copy and the alerting are not set up (S-09, S-10) |
| The Bloomstone pilot report records actual results and unresolved risks                 | Pass                | [BLOOMSTONE_PILOT_REPORT.md](BLOOMSTONE_PILOT_REPORT.md)                                                                                              |

## How to verify

Run these in a fresh session. They assume PostgreSQL 16 and the roles from
[LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md).

```bash
git status && git log --oneline -3
```

```bash
pnpm install --frozen-lockfile && pnpm check
```

```bash
pnpm --filter @bloomstone/api db:migrate
```

For the browser tests and the pilot, start the built API (`TRUST_PROXY=1`) and the
standalone web server as in [TESTING.md](TESTING.md#running), then run:

```bash
pnpm e2e
```

## Starting a new session

Paste playbook Prompt 17 ("You are continuing work on the short-term rental SaaS project…"),
or simply:

> Read docs/HANDOVER.md and verify it against the repository (git status, migrations,
> `pnpm check`), report the seven points, then continue with the next incomplete item.

**Rules that carry over (from Prompt 0):**

- **Spending and paid services:**
  - The budget ceiling is ₹50,000; explain every recurring cost.
  - Ask before adding any paid service or dependency.
- **Integrations and OTAs:**
  - Never claim an integration works unless it was tested with authorised credentials.
  - iCal is calendar-only.
  - No scraping or invented APIs.
  - No connecting live OTA inventory, and no publishing prices automatically, without explicit approval.
- **Safety:**
  - Credentials never go in source code.
  - No silent destructive changes.
- **Before calling work done:**
  - Run lint, typecheck, tests and build.
  - Keep the docs current.
- **Process:** report at each milestone and wait for "go".
