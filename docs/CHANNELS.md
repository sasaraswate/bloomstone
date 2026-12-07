# Channels: connector framework and OTA readiness

Playbook Prompt 11. [ADR 0005](adr/0005-channel-integrations.md) records the decisions;
the code is in `apps/api/src/channels/`.

> **No OTA is connected.** Airbnb, Booking.com, Agoda, MakeMyTrip and Expedia are
> placeholders with **no capabilities** until each provider approves partner API access and
> the adapter is tested with authorised credentials. Until then, use
> [iCal calendar sync](ICAL.md) (dates only) and enter OTA bookings by hand. The only
> working API connector is the **mock connector**, which is fake and turned off in production.

## Pieces

| Piece            | Where                                                                  | What it does                                                                                                      |
| ---------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Adapter contract | `channels/adapters/types.ts`                                           | `ChannelAdapter`: capability flags plus one optional method per capability; normalised data types; `AdapterError` |
| Registry         | `channels/registry.ts`                                                 | The single list of channels. The `channels` table seed, the API and the capability matrix are all built from it   |
| Adapters         | `channels/adapters/<name>/`                                            | `mock`, `ical` (calendar-only marker), and OTA placeholders with a README each                                    |
| Connections      | `channel_accounts`, `channel_credentials`                              | One row per connection a workspace makes; secrets encrypted per field                                             |
| Listing mapping  | `channel_listings`, `channel_mappings`                                 | Listings imported from the channel; each mapped to at most one unit (and each unit to one listing per connection) |
| Sync queue       | `sync_jobs`, `sync_logs`, `ChannelSyncService`, `ChannelSyncScheduler` | Jobs with idempotency keys, leases, retries with backoff, and a log per run                                       |
| Webhook receiver | `ChannelWebhooksService`, `POST /api/v1/channels/webhooks/:accountId`  | Signature check on the raw body, event dedupe, then a `process_webhook` job                                       |
| UI               | `/channels`, `/channels/[id]`                                          | Capability matrix, connections, credentials, webhook secret, mapping, activity log with retry                     |

## Capability matrix

The matrix is generated from the adapters, so it shows what the code really does. A contract
test fails if a flag is set without its method, or a method exists without its flag.

| Channel         | Status                 | Import reservations | Webhooks | Read / write availability | Read / write rates | Read / write restrictions | Messaging |
| --------------- | ---------------------- | ------------------- | -------- | ------------------------- | ------------------ | ------------------------- | --------- |
| Direct          | Booking source         | –                   | –        | –                         | –                  | –                         | –         |
| Manual entry    | Booking source         | –                   | –        | –                         | –                  | –                         | –         |
| iCal            | Calendar only          | –                   | –        | ✓ / ✓ (dates only)        | –                  | –                         | –         |
| Airbnb          | Needs partner approval | –                   | –        | –                         | –                  | –                         | –         |
| Booking.com     | Needs partner approval | –                   | –        | –                         | –                  | –                         | –         |
| Agoda           | Needs partner approval | –                   | –        | –                         | –                  | –                         | –         |
| MakeMyTrip      | Needs partner approval | –                   | –        | –                         | –                  | –                         | –         |
| Expedia         | Needs partner approval | –                   | –        | –                         | –                  | –                         | –         |
| Mock (dev only) | Development only       | ✓                   | ✓        | ✓ / ✓                     | ✓ / ✓              | ✓ / ✓                     | ✓         |

iCal stays a separate connector run by `IcalService` ([ICAL.md](ICAL.md)). It appears in the
matrix but cannot be added on the Channels page; it is set up per unit in Calendar → Sync.

## Connections and credentials

- A connection can be made only for a channel whose adapter is `connectable`. That is the
  mock adapter, and only when `CHANNEL_MOCK_ENABLED` is on (default: on outside production;
  setting it in production is a configuration error). Other channels get `409 not_connectable`
  with the reason.
- Adapters declare credential fields of kind `api_key` or `access_token` only. **There is no
  password kind.** The API refuses any field whose name looks like a password or login, and
  the web form never asks for one.
- Each value is encrypted with AES-256-GCM (`SecretBox`, bound to tenant, connection and
  field) in `channel_credentials`. The API returns only whether it is set and its last 4
  characters. The audit log records field names, never values. Saving credentials queues a
  connection test.
- Disabling a connection stops its queued and retrying jobs (marked `dead`) and makes its
  webhooks return 404. Enabling it again returns it to "Not connected" until the next test.

## Sync queue

Jobs: `test_connection`, `import_listings`, `import_reservations`, `push_availability`,
`push_rates`, `push_restrictions`, and `process_webhook` (created by webhooks only).

- **Queue in PostgreSQL.** `app_claim_due_sync_jobs` claims due jobs with
  `FOR UPDATE SKIP LOCKED`, so several API processes never run the same job. A claimed job gets
  a 5-minute lease: if the process dies mid-job, the job is claimed again after the lease.
  Jobs of disabled connections and closed workspaces are not claimed.
- **Runner.** `ChannelSyncScheduler` runs every 30 s (`CHANNEL_SYNC_ENABLED`, on by default)
  and right after anyone queues a job. Credentials are decrypted inside the tenant's
  transaction, and the adapter is called outside any transaction.
- **Retries.** `temporary` and `rate_limited` errors are retried after
  `min(3600, 30 · 2^(attempt−1))` seconds, or the channel's `Retry-After` if longer, up to
  `max_attempts` (5). `auth`, `permanent` and `not_supported` errors stop the job at once.
  An auth error or a dead job puts the connection in "Error". A failed job can be retried
  from the activity table, which resets its attempts.
- **Idempotency.** Each job has a unique `(tenant_id, idempotency_key)`. By default the key is
  `type:account:minute`, so a double click queues one job. Clients may send their own key.
  Webhook jobs use `webhook:account:eventId`.
- **Logs.** Each run writes `sync_logs` lines (info/warn/error) and a JSON `result` summary,
  shown in the activity table.

What each job does:

| Job                 | Effect in Bloomstone                                                                                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test connection     | Calls the channel; stores its account id                                                                                                                                                              |
| Import listings     | Adds or updates `channel_listings`                                                                                                                                                                    |
| Import reservations | Confirmed → creates a booking on the mapped unit (overlaps are refused by the double-booking constraint and logged); cancelled → cancels the linked booking; unmapped listings are skipped and logged |
| Send availability   | Next 180 nights of each mapped unit with "Send availability" on (`available` = free in the calendar)                                                                                                  |
| Send rates          | Next 180 nights of the approved price calendar, for mappings with "Send rates" on                                                                                                                     |
| Send restrictions   | Minimum stay and closed-to-arrival for the next 180 nights                                                                                                                                            |
| Process webhook     | `created`/`cancelled` as in import; `modified` is logged as a warning for a person to apply (not changed automatically)                                                                               |

## Webhooks

`POST /api/v1/channels/webhooks/:accountId` (public, through the web app's `/api` proxy):

1. The connection must exist, be enabled and use a channel that supports webhooks; otherwise 404.
2. The **raw body** is verified with the connection's signing secret (`hmac-sha256`,
   constant-time compare). Without a secret or a valid signature → 401, and nothing is stored.
3. The adapter parses the event; bad payloads → 400.
4. The event is stored in `webhook_events`, unique per `(channel_account_id, event_id)`. A
   repeat delivery returns `202 {duplicate: true}` and does nothing.
5. A `process_webhook` job is queued in the same transaction, and the response is `202`.

The signing secret (`whsec_…`) is created on the connection page and shown once. Replacing it
stops the old one at once.

## Mock connector

`adapters/mock/README.md`. Deterministic data per connection: three listings
(`MOCK-<id>-1..3`), one booking per listing a week or more ahead, and one cancellation. Keys
`mock_flaky`, `mock_down` and `mock_fail_auth` simulate a retry that works, an outage and a
rejected key. Writes are kept in memory, so they are lost when the API restarts.

## Adding a real OTA adapter

Only after the provider has approved partner access in writing:

1. Read the provider's official documentation and certification steps, in the adapter's README.
2. Implement the methods for the capabilities the approval covers, and set only those flags.
3. Add the credential fields the provider issues (API keys or OAuth tokens, never passwords),
   and the webhook signature scheme the provider documents.
4. Run the contract test and integration tests against the provider's sandbox with
   authorised credentials. Record the results in the README.
5. Set `connectable: true` and change its status to `available`, and update this page,
   [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) and the decisions log.

## What each OTA requires

Summarised from the providers' public pages; details are in each adapter's README. We have
**not** applied to any programme yet.

| OTA         | Route to API access                                                                                                                       | Official sources                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Airbnb      | API terms, a mutual NDA and a data-security review; no public sign-up found, and access is reportedly by invitation (confirm with Airbnb) | [API terms](https://www.airbnb.com/terms/api), [software partners](https://www.airbnb.com/software-partners)                                                    |
| Booking.com | Connectivity Partner programme onboarding, then going-live technical and compliance requirements                                          | [Connectivity docs](https://developers.booking.com/connectivity/docs), [Connectivity partners](https://connect.booking.com)                                     |
| Agoda       | Agoda agrees to onboard us; certification (operation tests, self-certification, pilot)                                                    | [Supply docs](https://developer.agoda.com/supply/docs/introduction)                                                                                             |
| MakeMyTrip  | No official public partner API documentation found; must be requested directly from MakeMyTrip (Goibibo)                                  | None public                                                                                                                                                     |
| Expedia     | Accepted as connectivity provider; Expedia Group API License Agreement; sandbox                                                           | [Lodging Supply docs](https://developers.expediagroup.com/supply/lodging/docs), [CPP overview](https://developers.expediagroup.com/supply/lodging/cpp/overview) |

Never: scraping OTA websites, automating a browser login, using unofficial or reverse-engineered
APIs, or asking hosts for their OTA passwords.

## API

All under `/api/v1/channels`. Reads need `bookings.read`; changes need `channels.manage`
(owner, admin).

| Method | Path                           | Purpose                                                        |
| ------ | ------------------------------ | -------------------------------------------------------------- |
| GET    | `/`                            | Catalogue (capability matrix) and this workspace's connections |
| POST   | `/accounts`                    | Add a connection (`channelKey`, `displayName`)                 |
| GET    | `/accounts/:id`                | Connection, credential hints, webhook, listings, units, jobs   |
| PATCH  | `/accounts/:id`                | Rename, enable or disable                                      |
| PUT    | `/accounts/:id/credentials`    | Save credential values (`{values: {field: value}}`)            |
| POST   | `/accounts/:id/webhook-secret` | Create or replace the signing secret (returned once)           |
| POST   | `/accounts/:id/jobs`           | Queue a job (`type`, optional `idempotencyKey`)                |
| PUT    | `/listings/:id/mapping`        | Map a listing to a unit, or `unitId: null` to unmap            |
| GET    | `/jobs`, `/jobs/:id`           | Job list; one job with its log                                 |
| POST   | `/jobs/:id/retry`              | Retry a failed job                                             |
| POST   | `/webhooks/:accountId`         | Public webhook receiver (signed)                               |

## Tests

- `test/channels/adapters.contract.test.ts` (54): every adapter's flags match its methods, no
  password fields, docs exist, webhook support means signing, OTA placeholders have no
  capabilities and no API URLs, the seed matches the registry, and the mock's behaviour.
- `test/channels/channels.test.ts` (15, PostgreSQL): capability matrix, refused connections,
  encrypted credentials, connection tests, listing import and mapping, reservation import with
  conflicts and unmapped listings, the three pushes, retries/backoff/dead/retry, auth stop,
  lease reclaim, signed webhooks and dedupe, cancel/modify events, disabled and unknown
  connections, permissions and tenant isolation.
- Browser check (Chromium, desktop and iPhone 13): matrix, adding a mock connection, a bad
  then a good key, listing import and mapping, reservation import, availability push, the log
  dialog, a signed webhook through the web proxy (401 unsigned, 202 signed, duplicate
  acknowledged), and no horizontal overflow on mobile.
