# Product Requirements Document

India-first short-term rental management SaaS (working name **Bloomstone**; final brand
to be decided). Pilot customer: **Bloomstone Stays**.

- Status: Draft v1 for review (playbook Prompt 1)
- Date: 2026-12-04
- Companion: [ARCHITECTURE.md](ARCHITECTURE.md) (technology, costs, data flows)
- Related: [Known limitations](KNOWN_LIMITATIONS.md), [ADRs](adr/README.md)

> This document describes what we intend to build and how we will judge it. It is not a
> statement of what exists. Implemented status lives in the README and
> `KNOWN_LIMITATIONS.md`.

---

## 1. Product summary

A multi-tenant web application for short-term rental hosts, villa operators and property
managers in India. It replaces spreadsheets and per-OTA extranets with one place to manage
properties, reservations, a central calendar, calendar sync with OTAs, rule-based pricing,
competitor-rate tracking, finance reports, housekeeping and notifications. Bloomstone Stays
is the first tenant; the product is sold as a subscription to other operators afterwards.

### 1.1 Constraints (non-negotiable)

| ID     | Constraint                                                                                                                                                 |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CON-01 | Initial budget ceiling INR 50,000 (build + first months of running cost). Lean MVP; recurring costs explained and approved before purchase.                |
| CON-02 | Must work **without** approved OTA APIs: manual bookings, CSV import and iCal import/export are the fallback.                                              |
| CON-03 | OTA APIs only with written provider approval and authorised credentials. No scraping, no browser-automated logins, no reverse-engineered or invented APIs. |
| CON-04 | iCal is labelled everywhere as **calendar-only** (blocked dates). It carries no rates, guest details, payments or reliable modifications.                  |
| CON-05 | Pricing is transparent, configurable rules first. External market/pricing APIs only after access, terms and cost are confirmed.                            |
| CON-06 | Pilot inventory (8 Dapoli 1BHK, 2 Goa 1BHK, 1 Goa 2BHK) is editable seed data, never hard-coded.                                                           |
| CON-07 | No claims of production readiness, full OTA connectivity, tax compliance or security certification without evidence.                                       |
| CON-08 | Modular monolith; no microservices or paid dependencies without approval.                                                                                  |

---

## A. Personas and key workflows

| Persona                            | Who                                                      | Goals                                                                   | Pain today                                                            |
| ---------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| **P1 Owner-operator**              | Founder of a 5–30 unit operation (e.g. Bloomstone Stays) | One view of all bookings and revenue; avoid double bookings; price well | Juggles Airbnb/Booking.com/Agoda extranets, WhatsApp and spreadsheets |
| **P2 Operations manager**          | Runs day-to-day bookings for the operator                | Create/modify bookings fast, block dates, coordinate cleaning           | Manual calendar copying between OTAs; missed changes                  |
| **P3 Housekeeping/field staff**    | Cleaner or caretaker at Dapoli/Goa                       | Know which unit to clean and when; mark done                            | Instructions arrive by phone/WhatsApp; no record                      |
| **P4 Accountant / finance viewer** | In-house or outsourced                                   | Revenue, commissions, taxes, expenses, profit per property              | Reconciling OTA payouts by hand                                       |
| **P5 Property owner (post-MVP)**   | Owner whose villa is managed by P1                       | See occupancy and statements                                            | Asks operator for reports                                             |
| **P6 Platform super-admin**        | Us (the SaaS vendor)                                     | Manage tenants, plans, trials, support                                  | —                                                                     |

### Key workflows

| ID    | Workflow                                                                                                      | Personas |
| ----- | ------------------------------------------------------------------------------------------------------------- | -------- |
| WF-01 | Sign up, create workspace (business name, country, currency, time zone), invite team                          | P1, P6   |
| WF-02 | Add property → add units → set base/min/max rates, check-in/out times, amenities (guided setup or CSV import) | P1, P2   |
| WF-03 | Connect iCal: paste each OTA's export URL per unit; copy our export URL into each OTA                         | P1, P2   |
| WF-04 | Record a booking received by phone/WhatsApp/OTA email (manual entry), with financial breakdown                | P2       |
| WF-05 | Import existing bookings from CSV during onboarding (with preview and duplicate detection)                    | P1, P2   |
| WF-06 | View central calendar; create owner/maintenance block; see sync freshness and conflicts                       | P1, P2   |
| WF-07 | Cancel / modify a booking; calendar and exported iCal update; cleaning task adjusts                           | P2       |
| WF-08 | Review pricing recommendations for next 30/60/90 days; approve, edit or override                              | P1       |
| WF-09 | Enter competitor properties and import competitor rates by CSV                                                | P1       |
| WF-10 | Record expenses; view monthly revenue, occupancy, ADR, RevPAR, profit per property; export CSV                | P1, P4   |
| WF-11 | Housekeeping: checkout cleaning tasks auto-created; staff assigned; mark completed/inspected                  | P2, P3   |
| WF-12 | Choose plan, trial, upgrade/downgrade (test mode only until billing go-live)                                  | P1, P6   |

---

## B. Scope

### B.1 MVP (private beta with Bloomstone Stays, then a few paying operators)

1. Accounts, workspaces (tenants), users, roles (owner, admin, manager, operations, read-only), invitations.
2. Properties and units (CRUD, archive, amenities, photo metadata with placeholders, CSV import/export, guided setup).
3. Guests (minimal data) and reservations: manual create/edit/cancel, statuses, financial breakdown, payment records, booking events, CSV import.
4. Central calendar: month/week/day views, owner and maintenance blocks, availability API, **database-enforced** no-overlap rule.
5. iCal import (per unit, per source, scheduled + manual, SSRF-safe) and export (tokenised per-unit feed, no guest data).
6. Channel adapter framework: registry, capability matrix, accounts, unit mapping, sync jobs/logs, webhook pattern, **mock connector**, iCal and manual connectors. Real OTA adapters documented as "awaiting approval".
7. Rule-based pricing: manual and assisted modes; explainable recommendations; overrides; history; heatmap. Automated mode built but only usable with a connector that declares authorised rate-write capability (none in MVP).
8. Competitor properties and competitor rates (manual + CSV), stale-data marking, optional pricing input.
9. Finance and reports: expenses, revenue, commission, taxes, net, occupancy, ADR, RevPAR, ALOS, channel mix, cancellation rate, property contribution, CSV export.
10. Housekeeping and maintenance tasks.
11. Notifications (in-app + email) and audit history.
12. SaaS plans, entitlements, limits, trial, subscription states; Razorpay integration in **test mode only**.

### B.2 Post-MVP (ordered by expected value; each needs its own approval)

1. Official OTA API connectors, one provider at a time, after partner approval (likely via a certified channel-manager partnership).
2. Automated rate publishing to connectors that support it.
3. WhatsApp Business notifications (paid per-message via Meta; needs cost approval).
4. Owner portal and owner statements.
5. Direct booking website/engine with online guest payments.
6. Licensed market-data provider (e.g. AirDNA, PriceLabs) behind the provider interface.
7. Live Razorpay billing (after payment, tax and legal review).
8. Multi-currency reporting and non-India tax profiles for international expansion.
9. Mobile-optimised staff app / PWA offline mode for housekeeping.
10. Guest messaging inbox (only via official channel APIs).

### B.3 Explicitly out of scope

- Scraping OTA or competitor websites; browser automation of OTA extranets; unofficial APIs.
- Storing OTA account passwords. (Only official OAuth/API credentials, stored encrypted, post-approval.)
- Storing guest identity documents (Aadhaar/passport scans) or card data.
- GST return filing, e-invoicing, TDS/TCS computation or any claim of tax compliance (we record tax amounts; a professional configures and reviews rates).
- FRRO Form C submission for foreign guests (record a reminder only, post-MVP).
- Smart locks, IoT, dynamic pricing "guarantees", revenue-share billing.
- Microservices, Kubernetes, multi-region deployment.

---

## C. Requirements

IDs are stable; tests and PRs reference them. Priority: **M** = MVP must, **S** = MVP should, **P** = post-MVP.

### C.1 Functional requirements

#### Tenancy, users, roles (TEN)

| ID        | Requirement                                                                                                                                                | Pri |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-TEN-01 | A user can sign up, verify email and create a workspace with business name, country, default currency and IANA time zone.                                  | M   |
| FR-TEN-02 | Login, logout, password reset and session expiry via the selected auth library; we do not write our own password hashing.                                  | M   |
| FR-TEN-03 | Owners/admins can invite users by email and assign one role per workspace: owner, admin, manager, operations, read-only.                                   | M   |
| FR-TEN-04 | A user who belongs to several workspaces can switch between them; others never see a switcher.                                                             | M   |
| FR-TEN-05 | Every tenant-owned API endpoint verifies membership and role on the server. A tenant id from the browser is never trusted without membership verification. | M   |
| FR-TEN-06 | A workspace always has at least one owner; ownership can be transferred.                                                                                   | S   |
| FR-TEN-07 | Super-admin can list tenants, view subscription status and suspend a tenant (audited).                                                                     | M   |

#### Properties and units (PRP)

| ID        | Requirement                                                                                                                                                                                  | Pri |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-PRP-01 | Create, edit, view and archive properties: name, address, city, state, country, postal code, coordinates, IANA time zone, description, currency, check-in/out times, house rules, amenities. | M   |
| FR-PRP-02 | A property has one or more rentable units: name/code, type (e.g. 1BHK, 2BHK, villa, room), bedrooms, bathrooms, max guests, base/min/max nightly rate, status, amenities.                    | M   |
| FR-PRP-03 | Photo metadata (caption, order) with placeholders until object storage is configured.                                                                                                        | S   |
| FR-PRP-04 | Search, filter and paginate properties and units.                                                                                                                                            | M   |
| FR-PRP-05 | CSV template, import with preview/validation errors, and export for properties and units.                                                                                                    | M   |
| FR-PRP-06 | Guided first-time setup flow.                                                                                                                                                                | S   |
| FR-PRP-07 | Archived units cannot receive new bookings but keep history.                                                                                                                                 | M   |
| FR-PRP-08 | Dashboard shows property and unit counts.                                                                                                                                                    | M   |

#### Guests and reservations (RES)

| ID        | Requirement                                                                                                                                                       | Pri |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-RES-01 | Booking has internal UUID and human-readable, tenant-scoped reference (e.g. `BS-2026-00042`).                                                                     | M   |
| FR-RES-02 | Booking links tenant, property, unit, guest, source/channel and optional external reference.                                                                      | M   |
| FR-RES-03 | Check-in/checkout are local dates; checkout must be after check-in; nights computed, never entered.                                                               | M   |
| FR-RES-04 | Status lifecycle: inquiry → pending → confirmed → checked_in → checked_out; any pre-arrival state → cancelled; confirmed → no_show. Invalid transitions rejected. | M   |
| FR-RES-05 | Financials: gross, room revenue, cleaning fee, taxes (line items with rate), discounts, OTA commission, net, currency; totals recomputed by one shared function.  | M   |
| FR-RES-06 | Payment status (unpaid, partially_paid, paid, refunded) derived from payment records (amount, method, date, reference).                                           | M   |
| FR-RES-07 | Cancellation stores reason and timestamp; cancelled nights free inventory.                                                                                        | M   |
| FR-RES-08 | External bookings deduplicated by (channel account, external booking id).                                                                                         | M   |
| FR-RES-09 | Every important change writes a booking event and an audit log entry.                                                                                             | M   |
| FR-RES-10 | Guest record stores only what operations need: name, phone, email, country, guest count, notes. No ID documents.                                                  | M   |
| FR-RES-11 | Search/filter by dates, guest, property, unit, channel, status.                                                                                                   | M   |
| FR-RES-12 | CSV import of existing bookings with preview and duplicate detection.                                                                                             | M   |

#### Calendar and availability (CAL)

| ID        | Requirement                                                                                                                                    | Pri |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-CAL-01 | Month, week and day views; filter by property, unit, source, status.                                                                           | M   |
| FR-CAL-02 | Shows reservations, owner blocks, maintenance blocks, external (iCal) blocks and free nights; check-in and checkout visually distinct.         | M   |
| FR-CAL-03 | Night semantics: a stay occupies nights `[check_in, checkout)`; the checkout date is not an occupied night, so back-to-back stays are allowed. | M   |
| FR-CAL-04 | The database rejects overlapping confirmed stays/blocks on the same unit, including under concurrent requests.                                 | M   |
| FR-CAL-05 | Owner/maintenance blocks conflict with confirmed reservations exactly like stays.                                                              | M   |
| FR-CAL-06 | Availability API by unit and date range is the single source of truth; the frontend never decides availability.                                | M   |
| FR-CAL-07 | Create bookings and blocks from the calendar; open booking detail panel from an event.                                                         | M   |
| FR-CAL-08 | Show sync freshness per unit/feed and conflict warnings (e.g. iCal block overlapping a confirmed booking).                                     | M   |

#### iCal (ICS)

| ID        | Requirement                                                                                                                                                                                                                     | Pri |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-ICS-01 | Per unit and source, store an ICS import URL; fetch over HTTPS (HTTP only if explicitly allowed) with SSRF protection (block private, loopback, link-local and metadata IPs; re-check on every redirect; size and time limits). | M   |
| FR-ICS-02 | Parse VEVENT UID, DTSTART, DTEND, SUMMARY, STATUS; all-day dates in the property's time zone; DTEND exclusive.                                                                                                                  | M   |
| FR-ICS-03 | Create/update/remove **external blocks** keyed by (feed, UID); never fabricate bookings or guests.                                                                                                                              | M   |
| FR-ICS-04 | Scheduled sync (default every 30 min, configurable) and manual "sync now"; retry with exponential backoff; log each run and changed records.                                                                                    | M   |
| FR-ICS-05 | Show last successful sync, last error and next scheduled sync.                                                                                                                                                                  | M   |
| FR-ICS-06 | Per-unit export feed at an unguessable token URL; stable UIDs; exclusive DTEND; no guest personal data; token rotation and revocation.                                                                                          | M   |
| FR-ICS-07 | UI labels iCal connections "Calendar-only".                                                                                                                                                                                     | M   |

#### Channels (CHN)

| ID        | Requirement                                                                                                                                                                                  | Pri |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-CHN-01 | Provider interface with capability flags: import reservations, receive webhooks, read/write availability, read/write rates, read/write restrictions, messaging.                              | M   |
| FR-CHN-02 | Registry of providers: manual, iCal, mock (dev/test only), and placeholder entries for Airbnb, Booking.com, Agoda, MakeMyTrip, Expedia marked "Awaiting partner approval" with no endpoints. | M   |
| FR-CHN-03 | Tenant channel accounts, listing↔unit mapping UI, connection status and exact capability display.                                                                                            | M   |
| FR-CHN-04 | Sync job queue with retries, dead-letter state and logs.                                                                                                                                     | M   |
| FR-CHN-05 | Webhook receiver pattern: signature verification where the provider supports it, idempotency keys, event de-duplication, replay protection.                                                  | M   |
| FR-CHN-06 | Credentials are references to encrypted server-side secrets; never OTA passwords; never logged.                                                                                              | M   |
| FR-CHN-07 | Contract tests per adapter; mock connector passes the same contract.                                                                                                                         | M   |
| FR-CHN-08 | Live OTA adapters (per provider, after written approval).                                                                                                                                    | P   |

#### Pricing (PRC)

| ID        | Requirement                                                                                                                                                                  | Pri |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-PRC-01 | Per unit: base, min, max price; pricing mode manual / assisted / automated.                                                                                                  | M   |
| FR-PRC-02 | Rules: weekday/weekend, seasons and custom date ranges, occupancy bands, lead time, local events, competitor adjustment; each with explicit priority and combination method. | M   |
| FR-PRC-03 | Minimum stay and gap-night rules are restrictions, separate from price.                                                                                                      | M   |
| FR-PRC-04 | Final recommendation clamped to [min, max]; rounding rule configurable (default nearest ₹50).                                                                                | M   |
| FR-PRC-05 | Each calculation stores input snapshot, applied rule ids, result and human-readable explanation.                                                                             | M   |
| FR-PRC-06 | Manual overrides win until their expiry; recalculation never overwrites them.                                                                                                | M   |
| FR-PRC-07 | Preview changes before approval; bulk date editing; calendar heatmap; price history.                                                                                         | M   |
| FR-PRC-08 | Automated mode publishes only via connectors declaring authorised rate-write capability (none in MVP).                                                                       | M   |
| FR-PRC-09 | UI never implies live market data unless a current, connected source exists.                                                                                                 | M   |

#### Market intelligence (MKT)

| ID        | Requirement                                                                                                                            | Pri |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-MKT-01 | Competitor properties: name, optional public URL, location, type, bedrooms, notes.                                                     | M   |
| FR-MKT-02 | Competitor rates by CSV (date, nightly rate, currency, min stay, captured_at, source) and manual entry; preview and validation errors. | M   |
| FR-MKT-03 | Per-date comparison with median/low/high; stale marking (default > 7 days old); last captured timestamp.                               | M   |
| FR-MKT-04 | Optional, configurable market adjustment input to pricing.                                                                             | S   |
| FR-MKT-05 | Provider contract for licensed market-data APIs; provenance recorded; no fabricated occupancy/ADR.                                     | S   |

#### Finance and reports (FIN)

| ID        | Requirement                                                                                                                                                                                         | Pri |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-FIN-01 | Expenses: category (rent, utilities, cleaning, toiletries, marketing, maintenance, commissions, other), amount, currency, date, property/unit, vendor, notes, receipt reference.                    | M   |
| FR-FIN-02 | Distinguish **booking value** (by booking date), **earned revenue** (by stay night) and **cash received** (by payment date).                                                                        | M   |
| FR-FIN-03 | Reports: daily/monthly revenue, occupancy (owner blocks excluded from available nights, documented), ADR, RevPAR, ALOS, channel mix, cancellation rate, property contribution and operating profit. | M   |
| FR-FIN-04 | No double counting of cleaning fees or taxes; formulas documented and tested by reconciliation against seeded bookings.                                                                             | M   |
| FR-FIN-05 | CSV export of every report.                                                                                                                                                                         | M   |
| FR-FIN-06 | Tax rates are tenant-configurable data, not code.                                                                                                                                                   | M   |

#### Housekeeping and maintenance (HSK)

| ID        | Requirement                                                                                                                                     | Pri |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-HSK-01 | Checkout cleaning task auto-created once per confirmed booking (idempotent under repeated events); moved or cancelled when the booking changes. | M   |
| FR-HSK-02 | Task: unit, due date/time, assignee, status pending → assigned → in_progress → completed → inspected.                                           | M   |
| FR-HSK-03 | Manual tasks and maintenance requests (optionally creating a maintenance block).                                                                | M   |
| FR-HSK-04 | Mobile-friendly task list for operations role.                                                                                                  | M   |

#### Notifications and audit (NTF)

| ID        | Requirement                                                                                                                                | Pri |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --- |
| FR-NTF-01 | In-app notifications: new/changed/cancelled booking, sync failure, conflict detected, task assigned, trial ending.                         | M   |
| FR-NTF-02 | Email notifications for the same events, per-user preferences.                                                                             | S   |
| FR-NTF-03 | Append-only audit log of every state-changing action with actor, tenant, entity, before/after (secrets redacted). Viewable by owner/admin. | M   |
| FR-NTF-04 | WhatsApp notifications.                                                                                                                    | P   |

#### SaaS billing (BIL)

| ID        | Requirement                                                                                                                                                          | Pri |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| FR-BIL-01 | Plan catalogue configurable by super-admin; initial examples Starter (≤5 properties), Professional (≤20), Business (≤75), with user limits and feature entitlements. | M   |
| FR-BIL-02 | Trial with end date; statuses trialing, active, past_due, cancelled, expired; grace period.                                                                          | M   |
| FR-BIL-03 | Property and user limits enforced on the server.                                                                                                                     | M   |
| FR-BIL-04 | Monthly/annual options, upgrade/downgrade, billing history and invoice metadata.                                                                                     | M   |
| FR-BIL-05 | Payment-provider abstraction; Razorpay in **test mode only**; webhook signature verification and de-duplication; never store card data.                              | M   |
| FR-BIL-06 | Live charging.                                                                                                                                                       | P   |

### C.2 Non-functional requirements

| ID          | Requirement                                                                                                                                                                                 | Pri |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| NFR-SEC-01  | Tenant isolation enforced in application code **and** PostgreSQL row-level security; automated cross-tenant tests in CI (see ADR 0002).                                                     | M   |
| NFR-SEC-02  | Secrets only in environment/secret store; never in Git, logs or audit rows.                                                                                                                 | M   |
| NFR-SEC-03  | HTTPS everywhere; secure, HttpOnly, SameSite cookies; CSRF protection for cookie-authenticated mutations; security headers; CORS allow-list.                                                | M   |
| NFR-SEC-04  | Rate limiting on auth and public endpoints (login, signup, password reset, iCal export, webhooks).                                                                                          | M   |
| NFR-SEC-05  | Input validation on every API boundary (Zod schemas).                                                                                                                                       | M   |
| NFR-SEC-06  | SSRF-safe outbound fetching for user-supplied URLs.                                                                                                                                         | M   |
| NFR-SEC-07  | Dependency and licence checks in CI before beta.                                                                                                                                            | S   |
| NFR-DAT-01  | UUID keys; `numeric` money with explicit currency; `date` for stay dates; `timestamptz` for events; IANA time zone per property (ADR 0004).                                                 | M   |
| NFR-DAT-02  | Database-level constraints for critical invariants (no overlapping stays, unique external ids, valid date ranges, non-negative money).                                                      | M   |
| NFR-PRV-01  | Data minimisation for guests; documented retention; export and deletion workflow per tenant, aligned with India's DPDP Act 2023 and its Rules (to be reviewed by a qualified professional). | M   |
| NFR-PRV-02  | Hosting in an India region where cost-feasible.                                                                                                                                             | S   |
| NFR-REL-01  | Daily automated database backups with ≥7-day retention; restore tested before beta.                                                                                                         | M   |
| NFR-REL-02  | Background jobs retry with backoff and reach a visible dead-letter state; sync failures surface in UI and notifications.                                                                    | M   |
| NFR-REL-03  | Idempotent handling of repeated imports/webhooks.                                                                                                                                           | M   |
| NFR-PRF-01  | p95 API latency < 500 ms for calendar of 50 units × 31 days on the MVP server size.                                                                                                         | S   |
| NFR-PRF-02  | Supports ≥ 50 tenants / 1,000 units on a single small server before re-architecture.                                                                                                        | S   |
| NFR-OPS-01  | Structured JSON logs with request id and tenant id (no PII beyond ids); error monitoring.                                                                                                   | M   |
| NFR-OPS-02  | Migrations are reviewed SQL, applied by explicit command, with a forward-fix/rollback note.                                                                                                 | M   |
| NFR-UX-01   | Responsive (usable at 360 px width); keyboard accessible; WCAG 2.1 AA basics (contrast, labels, focus).                                                                                     | M   |
| NFR-UX-02   | English UI with Indian number/currency formatting; strings externalised for later localisation.                                                                                             | S   |
| NFR-I18N-01 | Currency, country and time zone are data, never assumptions in code (international expansion).                                                                                              | M   |
| NFR-COST-01 | Monthly running cost for the pilot ≤ ₹3,000 at launch (target), excluding optional paid add-ons approved separately.                                                                        | M   |

---

## D. Architecture

See [ARCHITECTURE.md §1](ARCHITECTURE.md#1-system-overview) for the Mermaid diagram.

## E. Technology decisions and costs

See [ARCHITECTURE.md §2–3](ARCHITECTURE.md#2-technology-decisions).

## F. Data flows

See [ARCHITECTURE.md §5](ARCHITECTURE.md#5-data-flows) (new OTA booking, cancellation,
calendar sync, price update).

---

## G. Risk register

Likelihood (L) and impact (I): H/M/L.

| ID   | Risk                                                                                                                                          | L   | I   | Mitigation                                                                                                                                                    | Owner       |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------- | --- | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| R-01 | **OTA API approval not granted** or slow (Airbnb/Booking.com/Agoda/MMT/Expedia require partner status, often minimum volume or certification) | H   | H   | MVP works on manual + CSV + iCal; adapter framework ready; explore certified channel-manager partnership; never market unsupported connections                | Product     |
| R-02 | **iCal limitations**: polling lag (OTAs refresh imports on their own schedule, often hours), no rates/guests/modifications, inconsistent UIDs | H   | H   | Label calendar-only; show sync freshness; conflict warnings; recommend short polling on our side; guidance to close availability manually for high-risk dates | Eng         |
| R-03 | **Double bookings** from iCal lag or concurrent manual entry                                                                                  | M   | H   | DB exclusion constraint on confirmed stays/blocks; concurrency tests; conflict alerts; operational SOP for resolving                                          | Eng         |
| R-04 | **Tenant data leak**                                                                                                                          | L   | H   | App-layer checks + RLS; cross-tenant tests in CI; security review (Prompt 14)                                                                                 | Eng         |
| R-05 | **Pricing mistakes** (rule stacking, missing data → extreme prices)                                                                           | M   | H   | Clamp to min/max; explicit precedence; assisted mode default; preview + approval; no auto-publish in MVP; tests for missing data                              | Product/Eng |
| R-06 | **Data privacy / DPDP compliance** (guest PII, consent, retention, breach notice)                                                             | M   | H   | Minimise guest data; no ID docs; retention policy; export/delete workflow; professional legal review before public launch                                     | Founder     |
| R-07 | **Budget overrun** (hosting, paid libraries, WhatsApp, data APIs)                                                                             | M   | M   | Cost table in ARCHITECTURE; free tiers; approval gate for every paid item; monthly cost sheet                                                                 | Founder     |
| R-08 | **Tax handling errors** (GST rates on accommodation, OTA TCS/TDS)                                                                             | M   | H   | Tax rates as tenant config; record not compute filings; no compliance claims; accountant review                                                               | Founder     |
| R-09 | **Time zone / date bugs** around checkout and DST (international)                                                                             | M   | M   | Date-only stay fields; property time zone; documented night semantics; boundary tests                                                                         | Eng         |
| R-10 | **Single-server outage / data loss**                                                                                                          | M   | H   | Daily off-server backups; tested restore; documented rebuild; managed DB option                                                                               | Eng         |
| R-11 | **SSRF via iCal URLs**                                                                                                                        | M   | H   | Allow-list protocols, IP range blocking incl. redirects, timeouts, size caps, tests                                                                           | Eng         |
| R-12 | **Webhook replay / forged events** (Razorpay, future OTAs)                                                                                    | M   | M   | Signature verification, timestamp tolerance, idempotency keys                                                                                                 | Eng         |
| R-13 | **Licence issues** (e.g. FullCalendar premium resource views are paid)                                                                        | M   | M   | Use only MIT/Apache features; licence check in CI; build simple unit-timeline grid ourselves                                                                  | Eng         |
| R-14 | **Small team / bus factor**; AI-generated code quality                                                                                        | M   | M   | Tests for every critical rule, ADRs, handover prompt, code review prompt (E) per milestone                                                                    | Founder     |
| R-15 | **Scope creep** delaying pilot                                                                                                                | H   | M   | Milestone gates; MVP list above; post-MVP list needs explicit approval                                                                                        | Founder     |

---

## H. Acceptance criteria per MVP module

Each criterion becomes at least one automated test or a documented manual check in the
milestone acceptance report.

| Module                          | Acceptance criteria                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Tenancy, users, roles**    | (a) New user signs up, creates workspace, lands on dashboard. (b) Tenant A user gets 404/403 for every tenant B resource via direct API calls, including forged tenant ids. (c) Each role's permission matrix enforced server-side (tested per endpoint group). (d) Multi-workspace user can switch; single-workspace user sees no switcher. (e) Password reset works end to end in dev. (f) Login rate-limited. |
| **2. Properties and units**     | (a) CRUD + archive with validation. (b) Pilot seed creates Dapoli (8×1BHK) and Goa (2×1BHK + 1×2BHK) as demo data, editable/deletable. (c) CSV round-trip: export then import produces no changes; invalid rows reported with line numbers. (d) Archived unit rejects new bookings. (e) Dashboard counts correct.                                                                                                |
| **3. Guests and reservations**  | (a) Checkout ≤ check-in rejected. (b) Nights and totals recomputed identically on create/edit (property-based test on money function). (c) Invalid status transitions rejected. (d) Duplicate external id for same channel account rejected; same id on different accounts allowed. (e) Every change produces booking_event + audit_log. (f) CSV import with preview and duplicate detection.                    |
| **4. Calendar**                 | (a) Two simultaneous overlapping confirmed bookings → exactly one succeeds. (b) Back-to-back (checkout = next check-in) allowed. (c) Block overlapping confirmed booking rejected. (d) Month/week/day render with filters. (e) Availability endpoint matches DB constraint behaviour.                                                                                                                            |
| **5. iCal**                     | (a) Fixture feeds (Airbnb-style, Booking-style, malformed) import correctly; re-import is idempotent; removed events remove blocks. (b) SSRF tests: private IPs, localhost, link-local, metadata, redirect-to-private all blocked. (c) Export validates as RFC 5545, exclusive DTEND, stable UIDs, no guest names. (d) Token rotation invalidates old URL. (e) Failed sync visible in UI with next retry.        |
| **6. Channels**                 | (a) Capability matrix shown matches adapter declarations. (b) Mock connector passes contract tests. (c) Duplicate webhook processed once. (d) Invalid signature rejected. (e) Placeholder OTA adapters cannot be activated and show "Awaiting partner approval".                                                                                                                                                 |
| **7. Pricing**                  | (a) Unit tests: weekend, season, occupancy band, lead time, event, competitor adjustment, min/max clamp, override precedence and expiry, missing data. (b) Every recommendation has snapshot + explanation. (c) 90-day sample calendar generated from demo data. (d) Approval preview shows diff before saving. (e) Automated mode unavailable when no rate-write connector.                                     |
| **8. Market intelligence**      | (a) CSV import with preview/validation (bad currency, bad dates). (b) Median/low/high correct on fixtures. (c) Stale data flagged. (d) Market adjustment is optional and off by default.                                                                                                                                                                                                                         |
| **9. Finance and reports**      | (a) Seeded bookings + expenses reconcile to report figures in tests (revenue, commission, taxes, net, ADR, RevPAR, occupancy, ALOS). (b) Cleaning fee and taxes not double counted. (c) Booking value vs earned revenue vs cash received differ correctly for a booking spanning months. (d) CSV export matches on-screen numbers.                                                                               |
| **10. Housekeeping**            | (a) Confirmed booking creates exactly one checkout task, even when the event is processed twice. (b) Cancellation cancels the task; date change moves it. (c) Status transitions enforced. (d) Operations role can update only task status fields.                                                                                                                                                               |
| **11. Notifications and audit** | (a) Each listed event creates a notification for the right roles. (b) Audit log is append-only (DB-enforced) with redacted secrets. (c) Owner/admin can view audit history; read-only cannot.                                                                                                                                                                                                                    |
| **12. SaaS billing**            | (a) Creating property beyond plan limit rejected server-side. (b) Subscription state transitions tested (trial→active, active→past_due→grace→expired, cancel). (c) Razorpay test-mode webhook signature verified; duplicate events ignored. (d) No live keys accepted in non-production config.                                                                                                                  |

---

## Assumptions

| ID   | Assumption                                                                                                                    | Impact if wrong                      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| A-01 | Pilot users are comfortable with an English web UI on desktop and mobile browsers.                                            | Localisation earlier.                |
| A-02 | Bloomstone Stays currently lists on Airbnb and at least one more OTA that offers iCal export/import for each unit.            | iCal value lower; more manual entry. |
| A-03 | One operator account per tenant pays; property owners do not log in during MVP.                                               | Owner portal moves into MVP.         |
| A-04 | INR and `Asia/Kolkata` for the pilot; design supports other currencies/zones.                                                 | —                                    |
| A-05 | Self-hosted, open-source auth library is acceptable instead of a managed auth service (decision D-01).                        | Switch to Supabase Auth or similar.  |
| A-06 | A single small cloud server plus managed or self-managed PostgreSQL with off-site backups is acceptable for the private beta. | Higher hosting spend.                |
| A-07 | Email via a free-tier transactional provider is sufficient for pilot volume.                                                  | Small monthly email cost.            |
| A-08 | The "operations" role covers housekeeping/field staff (limited to tasks and calendar view).                                   | Add a separate housekeeper role.     |

## Unresolved decisions (need founder input before the relevant milestone)

| ID   | Decision                                                                                                                                                             | Needed by                               | Recommendation                                                                                                            |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| D-01 | **Decided 2026-12-04: Better Auth** ([ADR 0006](adr/0006-authentication.md)). Auth: self-hosted library (Better Auth, MIT, ₹0) vs managed (Supabase Auth, free tier) | Prompt 4                                | Better Auth: data stays in our PostgreSQL and RLS model; no vendor lock-in; no pausing free tier.                         |
| D-02 | Hosting provider and region (India)                                                                                                                                  | Prompt 14 (staging earlier is optional) | Single VPS in Mumbai/Bengaluru region + daily off-site backups; managed PostgreSQL if budget allows. See ARCHITECTURE §3. |
| D-03 | Transactional email provider                                                                                                                                         | Prompt 4                                | Any provider with a free tier and India deliverability; choose at Prompt 4 with cost shown.                               |
| D-04 | Product brand name and domain                                                                                                                                        | Before beta                             | Founder. Domain ~₹800–1,500/year.                                                                                         |
| D-05 | Default iCal polling interval vs server load                                                                                                                         | Prompt 8                                | 30 minutes, configurable per tenant within plan limits.                                                                   |
| D-06 | Rounding rule for recommended prices                                                                                                                                 | Prompt 9                                | Nearest ₹50, configurable.                                                                                                |
| D-07 | Whether pilot uses real (anonymised) historical bookings                                                                                                             | Prompt 15                               | Only data you are authorised to use; anonymise guest names.                                                               |
| D-08 | Plan prices (₹/month) for Starter/Professional/Business                                                                                                              | Prompt 13/16                            | Decide after pilot cost-to-serve data.                                                                                    |
| D-09 | ORM: keep Drizzle (already implemented) vs playbook's Prisma example                                                                                                 | Now                                     | Keep Drizzle (ADR 0003): simpler RLS; switching would redo Milestone 1.                                                   |
