# Architecture

- Status: Draft v1 for review (playbook Prompt 1)
- Date: 2026-12-04
- Companion: [PRD.md](PRD.md). Detailed decisions: [ADRs](adr/README.md).

Guiding rule: **the simplest architecture that can safely support a small paid beta.**
One codebase, one database, one small server, with strong invariants enforced in PostgreSQL.

---

## 1. System overview

```mermaid
flowchart LR
  subgraph Users
    U1[Operator / staff<br/>browser]
    U2[Super-admin]
  end

  subgraph OTAs["OTAs and external parties"]
    OTA[Airbnb / Booking.com / Agoda /<br/>MakeMyTrip / Expedia]
    RZP[Razorpay<br/>test mode]
    MAIL[Email provider]
  end

  subgraph Server["Single server (Docker Compose)"]
    PROXY[Caddy<br/>HTTPS, headers]
    WEB[apps/web<br/>Next.js UI]
    subgraph API["apps/api - NestJS modular monolith"]
      direction TB
      AUTH[auth + tenancy]
      PROP[properties]
      RES[reservations]
      CAL[calendar / availability]
      CHN[channels<br/>adapters: manual, iCal, mock]
      PRC[pricing]
      MKT[market]
      FIN[finance + reports]
      HSK[housekeeping]
      NTF[notifications + audit]
      BIL[billing]
    end
    WORKER[worker process<br/>same codebase<br/>pg-boss jobs]
  end

  DB[(PostgreSQL 16<br/>RLS, exclusion constraints)]
  BAK[(Off-site backups<br/>object storage)]

  U1 & U2 --> PROXY --> WEB
  PROXY -->|/api| API
  WEB -->|server-side fetch| API
  API --> DB
  WORKER --> DB
  WORKER -->|fetch iCal - SSRF-safe| OTA
  OTA -->|fetch our iCal export<br/>token URL| PROXY
  OTA -.->|future, after approval:<br/>webhooks / APIs| CHN
  RZP -->|signed webhooks| PROXY
  API --> RZP
  WORKER --> MAIL
  DB --> BAK
```

Key properties:

- **One API layer** (NestJS). Next.js is UI only; it does not get its own database access or
  business logic, to avoid two competing backends (playbook Prompt 2).
- **Worker** = the same API codebase started in "worker" mode, running background jobs (iCal
  sync, notifications, pricing recalculation, housekeeping generation). No Redis in MVP.
  Today iCal sync runs on an in-process scheduler inside the API with `SKIP LOCKED` claims, so
  it is safe with several instances (decision 42); a separate worker process comes when more
  job types need one.
- **PostgreSQL is the source of truth** and enforces critical invariants itself:
  tenant isolation (RLS), no overlapping stays (exclusion constraints), unique external ids,
  append-only audit log.

---

## 2. Technology decisions

| Area                   | Choice                                                                               | Licence          | Alternatives considered                                                   | Why / trade-offs                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------ | ---------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language               | TypeScript (strict)                                                                  | Apache-2.0       | —                                                                         | One language front to back.                                                                                                                                                                             |
| Monorepo               | pnpm workspaces                                                                      | MIT              | npm/yarn workspaces, Turborepo, Nx                                        | Fast, strict dependency isolation; no extra tool.                                                                                                                                                       |
| Backend                | **NestJS 12**                                                                        | MIT              | Next.js route handlers; Fastify alone                                     | Modules map 1:1 to business areas (ADR 0001); DI and guards suit per-route authorization. Cost: more boilerplate than route handlers.                                                                   |
| Frontend               | **Next.js 16 + React 19**                                                            | MIT              | Vite SPA, Remix                                                           | Playbook baseline; SSR optional; good ecosystem. Used as UI only.                                                                                                                                       |
| UI                     | **Tailwind CSS + shadcn/ui** (Radix primitives)                                      | MIT              | MUI, Chakra                                                               | Accessible primitives, components copied into repo (no runtime vendor lock).                                                                                                                            |
| Calendar UI            | **FullCalendar standard (MIT) views** + a **custom unit×date grid**                  | MIT              | FullCalendar Premium resource timeline (paid licence), react-big-calendar | Multi-unit timeline is a Premium (paid) FullCalendar feature; we avoid it and build a simple grid. Backend remains source of truth.                                                                     |
| Database               | **PostgreSQL 16**                                                                    | PostgreSQL       | MySQL                                                                     | RLS, `daterange` + exclusion constraints, `numeric`, `timestamptz`.                                                                                                                                     |
| ORM / migrations       | **Drizzle ORM + drizzle-kit**                                                        | Apache-2.0 / MIT | Prisma (playbook example)                                                 | SQL-first, plain SQL migrations, straightforward `SET LOCAL`/RLS (ADR 0003). Pre-1.0: versions pinned.                                                                                                  |
| Validation             | **Zod**                                                                              | MIT              | class-validator                                                           | Shared schemas for env, API input, CSV rows.                                                                                                                                                            |
| Auth                   | **Better Auth** (decided, D-01; [ADR 0006](adr/0006-authentication.md))              | MIT              | Supabase Auth (managed), Auth.js, Keycloak                                | Self-hosted, sessions and users in our PostgreSQL, vetted password hashing (we write none), invitations/organisations plugins, ₹0. Supabase Auth would add a second data store and a pausing free tier. |
| Jobs                   | **pg-boss** (PostgreSQL-backed queue)                                                | MIT              | Redis + BullMQ, cron                                                      | No extra service; retries, backoff, dead-letter, scheduling. Revisit at >~100k jobs/day.                                                                                                                |
| iCal                   | In-house parser and writer (`apps/api/src/ical/ics.ts`, decision 41); fixture-tested | —                | —                                                                         | OTA feeds use a tiny subset of RFC 5545; no dependency to maintain; export is simple to generate ourselves.                                                                                             |
| HTTP fetch (SSRF-safe) | Node `fetch`/undici + our IP-range guard on DNS resolution and every redirect        | MIT              | ssrf-req-filter libs                                                      | Small, testable custom guard.                                                                                                                                                                           |
| Logging                | **pino** via nestjs-pino                                                             | MIT              | winston                                                                   | Structured JSON, fast, redaction support.                                                                                                                                                               |
| Error monitoring       | Sentry free tier **or** self-hosted GlitchTip (decide at Prompt 14)                  | SaaS / MIT       | —                                                                         | ₹0 at pilot volume.                                                                                                                                                                                     |
| Money                  | `numeric(14,2)` + decimal library (**decimal.js**)                                   | MIT              | big.js, integer paise                                                     | Exact decimals; explicit rounding (ADR 0004).                                                                                                                                                           |
| Testing                | **Vitest**, **Playwright** (E2E), Supertest                                          | MIT / Apache-2.0 | Jest, Cypress                                                             | Already in use; Playwright free and fast.                                                                                                                                                               |
| CI                     | GitHub Actions                                                                       | —                | —                                                                         | Free 2,000 min/month for private repos.                                                                                                                                                                 |
| Payments               | **Razorpay** (test mode) behind `PaymentProvider` interface                          | —                | Stripe India, Cashfree                                                    | Indian market standard for subscriptions; no monthly fee.                                                                                                                                               |
| Deployment             | **Docker Compose on one VPS** + **Caddy** (auto Let's Encrypt TLS)                   | Apache-2.0       | PaaS (Render/Railway/Fly), Kubernetes                                     | Cheapest predictable cost, India region possible; PaaS simpler but costlier per service.                                                                                                                |

All chosen components are open source with commercial use permitted. Transitive licences are
checked with `pnpm licenses list` (see KNOWN_LIMITATIONS).

---

## 3. Estimated monthly costs (INR)

Estimates for planning only; **verify current prices before purchase**. Converted at an assumed
US$1 ≈ ₹88. Nothing below is purchased without founder approval.

| Item                                      | Pilot (lean)             | Pilot (safer)                        | Notes                                                                                         |
| ----------------------------------------- | ------------------------ | ------------------------------------ | --------------------------------------------------------------------------------------------- |
| VPS, 2 vCPU / 4 GB, India region          | ₹900–1,800               | ₹900–1,800                           | Runs Caddy, web, api, worker (and PostgreSQL in the lean option).                             |
| PostgreSQL                                | ₹0 (on the VPS)          | ₹1,300–2,600 (smallest managed tier) | Managed adds automated backups/point-in-time restore.                                         |
| Off-site backups (object storage, few GB) | ₹0–200                   | ₹0–200                               | Several providers have free tiers at this size.                                               |
| Domain (.com / .in)                       | ~₹70–130 (₹800–1,500/yr) | same                                 | Founder-owned (playbook checklist).                                                           |
| TLS certificates                          | ₹0                       | ₹0                                   | Let's Encrypt via Caddy.                                                                      |
| Transactional email                       | ₹0                       | ₹0                                   | SMTP with your own Gmail/Workspace/Outlook account ([EMAIL.md](EMAIL.md)); Gmail ≈ 500/day.   |
| Error monitoring                          | ₹0                       | ₹0                                   | Free tier or self-hosted.                                                                     |
| CI (GitHub Actions)                       | ₹0                       | ₹0                                   | Within free minutes.                                                                          |
| Razorpay                                  | ₹0                       | ₹0                                   | No fixed fee; per-transaction fee (~2%, verify) only once live billing is enabled — post-MVP. |
| **Total per month**                       | **≈ ₹1,000–2,100**       | **≈ ₹2,300–4,700**                   |                                                                                               |

Not included (post-MVP, each needs separate approval): WhatsApp Business messages (Meta
per-message pricing), market-data APIs (e.g. AirDNA/PriceLabs — typically paid per
listing/market), FullCalendar Premium, a staging server (+₹900–1,800/month if wanted before
Prompt 14), the founder's own AI/tool subscriptions.

**Budget view:** six months of the lean pilot ≈ ₹6,000–12,600; safer ≈ ₹14,000–28,000. Both
fit under the ₹50,000 ceiling with room for a domain, a staging server and contingency.

---

## 4. Internal design

### 4.1 Repository layout (target)

```
apps/
  api/                    NestJS API + worker (same codebase)
    src/
      common/             logging, errors, validation, request context
      db/                 Drizzle client, schema/, withTenant(), audit
      modules/
        auth/  tenancy/  properties/  reservations/  calendar/
        channels/         adapters/{manual,ical,mock,airbnb,booking,agoda,makemytrip,expedia}
        pricing/  market/  finance/  housekeeping/  notifications/  billing/  admin/
      worker.ts           job runner entry point
    drizzle/              SQL migrations (generated + hand-written security SQL)
  web/                    Next.js UI (app shell, pages per module)
packages/                 shared code only when both apps need it (e.g. zod schemas, money)
docs/                     PRD, ARCHITECTURE, DATABASE, DECISIONS, LOCAL_DEVELOPMENT, ADRs
scripts/db/               bootstrap / local setup
```

### 4.2 Module rules

- Each module owns its tables, services and controllers. Other modules call its exported
  service, never its tables directly.
- Cross-module side effects (e.g. booking confirmed → housekeeping task, notification,
  pricing occupancy refresh) go through **domain events written in the same transaction**
  (transactional outbox table) and are processed by the worker. This keeps writes atomic and
  handlers idempotent.

### 4.3 Request lifecycle and tenant isolation

1. Caddy terminates TLS and sets `X-Forwarded-For` → Next.js. Pages render there; browser
   calls to `/api/v1/*` go through the web app's same-origin proxy route to NestJS (as built
   in Prompt 4; Caddy may later route `/api` straight to NestJS, which is equivalent).
2. `AccessGuard` (one global guard) rejects cross-site writes and validates the session
   cookie with Better Auth → user id.
3. It reads the requested workspace (`X-Tenant-Id` header or the `bloomstone.tenant`
   cookie, else the user's only workspace), **verifies membership in the database**, loads
   the role → request context `{tenantId, userId, role, requestId}`.
4. It checks the role against the endpoint's declared `@RequirePermission` (ADR 0006); then
   a per-user rate limit applies.
5. Handler runs inside `withTenant(db, ctx, fn)`: one transaction with
   `set_config('app.tenant_id', …, true)`; PostgreSQL RLS filters every query (ADR 0002).
6. Mutations call `recordAudit()` in the same transaction.

### 4.4 Date, time and money semantics

- Stays occupy nights `[check_in, checkout)` (`daterange` with `[)` bounds). Back-to-back stays
  share no night and are allowed.
- An exclusion constraint `EXCLUDE USING gist (unit_id WITH =, nights WITH &&) WHERE (blocks_inventory)`
  over a unified inventory-occupancy table prevents overlapping confirmed bookings and blocks,
  including under concurrency (details in Prompt 7 and DATABASE.md).
- Property time zone decides "today", lead time and iCal all-day conversion.
- Money is `numeric(14,2)` + currency; all totals come from one tested calculation function.

### 4.5 Channel adapter contract (summary; full design in Prompt 11)

```ts
interface ChannelAdapter {
  key: 'manual' | 'ical' | 'mock' | 'airbnb' | 'booking_com' | 'agoda' | 'makemytrip' | 'expedia';
  status: 'available' | 'calendar_only' | 'dev_only' | 'awaiting_partner_approval';
  capabilities: {
    importReservations: boolean;
    receiveWebhooks: boolean;
    readAvailability: boolean;
    writeAvailability: boolean;
    readRates: boolean;
    writeRates: boolean;
    readRestrictions: boolean;
    writeRestrictions: boolean;
    messaging: boolean;
  };
  // methods exist only for declared capabilities; the UI renders exactly these flags
}
```

### 4.6 Background jobs (pg-boss)

| Job                                                                                          | Trigger                                     | Idempotency key                      |
| -------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------ |
| `ical.import`                                                                                | schedule per feed (default 30 min) / manual | feed id + scheduled slot             |
| `outbox.dispatch`                                                                            | new outbox rows                             | outbox event id                      |
| `housekeeping.ensureCheckoutTask`                                                            | booking confirmed/changed/cancelled         | booking id                           |
| `pricing.recalculate` (not needed yet: recommendations are computed on request, decision 47) | rule change, nightly, occupancy change      | unit id + date range + rules version |
| `notifications.send`                                                                         | domain events                               | event id + recipient + channel       |
| `billing.webhook.process`                                                                    | Razorpay webhook                            | provider event id                    |

Failed jobs retry with exponential backoff, then move to a dead-letter state shown in the UI.

---

## 5. Data flows

### 5.1 New OTA booking

**MVP path (no OTA API):** the booking arrives at the OTA; the operator learns of it from the
OTA app/email. The OTA's iCal export then shows the dates as blocked.

```mermaid
sequenceDiagram
  autonumber
  participant OTA as OTA (e.g. Airbnb)
  participant W as Worker (ical.import)
  participant DB as PostgreSQL
  participant Op as Operator (web)
  participant API as API

  OTA-->>W: iCal feed now contains VEVENT (UID, DTSTART, DTEND)
  W->>DB: upsert external block (feed, UID) in [start, end)
  alt overlaps a confirmed booking or block
    DB-->>W: exclusion conflict
    W->>DB: record conflict + notification (possible double booking)
  else no overlap
    DB-->>W: ok, unit unavailable for those nights
  end
  Op->>API: "Convert block to booking": guest, amounts, commission, external ref
  API->>DB: withTenant: insert booking (dedupe on channel account + external id), link/replace block, booking_event, audit, outbox
  DB-->>API: committed
  API-->>Op: booking created
  Note over W,DB: outbox → housekeeping task, notification, pricing occupancy refresh
  Note over OTA,W: Other OTAs learn the dates are blocked by polling OUR iCal export (lag = their polling interval)
```

**Future API path (after partner approval):** the OTA webhook → signature check → idempotency
check on provider event id → adapter maps payload → same booking service and transaction as
above. No change to downstream modules.

### 5.2 Cancellation

```mermaid
sequenceDiagram
  autonumber
  participant Op as Operator
  participant API as API
  participant DB as PostgreSQL
  participant W as Worker
  participant OTA as Other OTAs

  Op->>API: cancel booking (reason)
  API->>DB: withTenant: validate transition, set status=cancelled, cancelled_at, release nights, booking_event, audit, outbox
  DB-->>API: committed
  W->>DB: outbox: cancel checkout task, notify team, refresh occupancy for pricing
  OTA->>API: next poll of our iCal export (token URL)
  API-->>OTA: feed without the cancelled stay → dates reopen on that OTA
  Note over Op,OTA: If the cancellation happened on an OTA, the OTA's iCal drops the event, our import removes the external block. Guest-level details and refunds are handled on the OTA (iCal carries none).
```

### 5.3 Calendar (iCal) sync run

```mermaid
sequenceDiagram
  autonumber
  participant S as pg-boss schedule
  participant W as Worker
  participant G as SSRF guard
  participant F as Remote ICS URL
  participant DB as PostgreSQL

  S->>W: ical.import(feedId)
  W->>DB: load feed (tenant context set from feed's tenant)
  W->>G: resolve host, reject private/loopback/link-local/metadata IPs
  G->>F: GET (timeout, size cap, max redirects, each re-checked)
  F-->>W: ICS text
  W->>W: parse VEVENTs, all-day dates in property TZ, DTEND exclusive
  W->>DB: one transaction: upsert blocks by (feed, UID), delete blocks no longer present, log sync run + changes
  alt error
    W->>DB: record failure, next retry with backoff, notify after N failures
  end
  W->>DB: update last_success_at / next_run_at (shown in UI)
```

### 5.4 Price update

```mermaid
sequenceDiagram
  autonumber
  participant T as Trigger (rule edit / nightly / occupancy change)
  participant W as Worker (pricing.recalculate)
  participant DB as PostgreSQL
  participant Op as Operator
  participant API as API
  participant C as Connector (rate-write capable)

  T->>W: unit, date range
  W->>DB: read base/min/max, rules by priority, occupancy, lead time, events, competitor rates (with freshness)
  W->>W: deterministic calculation → clamp [min,max] → round → explanation
  W->>DB: store recommendation (input snapshot, rule ids, result) — manual overrides untouched
  alt mode = manual
    Note over DB: recommendation stored for reference only
  else mode = assisted
    Op->>API: review preview (diff vs current), approve/edit selected dates
    API->>DB: write daily prices + price history + audit
  else mode = automated (only if connector declares writeRates and is authorised)
    W->>DB: write daily prices + history
    W->>C: push rates (idempotent, logged), none available in MVP
  end
  Note over Op,C: iCal cannot carry prices. Without a rate-write connector, the operator updates OTA prices manually using the approved price list.
```

---

## 6. Deployment (finalised in Prompt 14, [DEPLOYMENT.md](DEPLOYMENT.md))

- One VPS (India region), Docker Compose (`deploy/docker-compose.prod.yml`): `caddy`, `web`,
  `api`, `postgres` (lean option) or managed PostgreSQL (safer option). There is **no
  separate worker**: background jobs run inside the API with `SKIP LOCKED` claims
  ([OPERATIONS.md](OPERATIONS.md#background-jobs)).
- Environments: local, staging (same Compose file, own domain and secrets), production.
- Migrations run as an explicit release step with the owner role; the API runs with the app
  role only (ADR 0002). Forward-only, expand then contract.
- Daily `pg_dump` by the Compose `backup` service, checked and checksummed; restore checked
  in CI. Off-site copy still to choose (SECURITY.md S-09).
- Health checks `/health` and `/health/ready`; uptime monitor to set up (S-10); JSON logs
  with rotation.
- Nothing is deployed yet: the hosting provider is still open (PRD D-02).

## 7. Security summary

| Concern          | Control                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| Tenant isolation | Membership-verified tenant context + PostgreSQL RLS + CI tests (ADR 0002)                                  |
| Authentication   | Better Auth sessions (HttpOnly, Secure, SameSite=Lax cookies), rate-limited auth endpoints                 |
| Authorization    | Role → permission map, guard on every route, tests per role                                                |
| Input            | Zod validation at every boundary, CSV row-level validation                                                 |
| SSRF             | IP-range guard on resolution and redirects, protocol allow-list, timeouts, size caps                       |
| Webhooks         | Signature verification, event-id deduplication, out-of-date events ignored                                 |
| Secrets          | Env/secret store only; pino redaction; audit redaction; no OTA passwords                                   |
| Transport        | HTTPS via Caddy, HSTS, security headers, CORS allow-list                                                   |
| Data protection  | Guest data minimisation, guest erasure on request, no free text in history; retention purge still to build |
| Supply chain     | Lockfile, `pnpm` build-script allow-list, licence and vulnerability checks in CI                           |

## 8. Evolution path (only when evidence demands it)

1. Add Redis/BullMQ if pg-boss throughput or latency becomes a bottleneck.
2. Move PostgreSQL to managed service (if lean option was chosen) when the first paying
   external tenant signs.
3. Split the worker onto its own server before splitting any module.
4. Extract a module into a service only for independent scaling or team ownership needs.
