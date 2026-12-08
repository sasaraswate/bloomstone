# Operations: backups, restore, monitoring, jobs

Playbook Prompt 14. How the running system is kept safe and watched. Deploying is covered in
[DEPLOYMENT.md](DEPLOYMENT.md).

## Backups

`scripts/ops/backup.sh` writes a compressed `pg_dump` (custom format) of the whole database.
It connects as the owner role, which owns every table, so row-level security does not hide
rows.

- It checks the dump can be read (`pg_restore --list`) before keeping it, and writes a
  SHA-256 checksum next to it.
- Local dumps older than `RETENTION_DAYS` (default 14) are deleted.
- It exits non-zero on any failure.
- It refuses to run when `pg_dump` is a different major version from the server. A newer
  `pg_dump` writes settings an older server cannot restore. The Compose `backup` service
  uses `postgres:16`, which matches.

Run it daily from cron on the server. The `backup` service in the Compose file runs the
script on the private network, so the database port never has to be published:

```bash
15 2 * * * cd /opt/bloomstone && docker compose -f deploy/docker-compose.prod.yml run --rm backup >> /var/log/bloomstone-backup.log 2>&1
```

Set `BACKUP_DATABASE_URL` (owner role) and `BACKUP_HOST_DIR` in `deploy/.env`. For a
managed database, run `scripts/ops/backup.sh` from any machine with `pg_dump` 16 that can
reach it.

**Off-site copy (needed before real guest data, finding S-09).** A backup on the same
server is lost with the server.

- Choose an object store. A few GB costs roughly ₹0–200/month, and several providers have
  free tiers at this size.
- Copy the backup directory there after each backup, for example with a second cron line
  `rclone copy --immutable /var/backups/bloomstone remote:bloomstone-backups`, to a bucket
  this server can write to but not delete from. When the script runs on the server
  directly, `BACKUP_UPLOAD_CMD` does the same per file.
- Use a bucket lifecycle rule that keeps 30 days.

A managed PostgreSQL service adds automated daily backups and point-in-time restore
(roughly ₹1,300–2,600/month; [ARCHITECTURE.md](ARCHITECTURE.md)).

## Restore

`scripts/ops/restore-check.sh <dump>` proves a dump restores. It:

1. checks the checksum;
2. restores into a scratch database (`bloomstone_restore_check`);
3. checks the tables, migrations and row-level security;
4. compares every table's row count with the source (`SOURCE_URL`), when given;
5. drops the scratch database.

It never touches the real database. **Run it monthly and after every schema change.** CI
already runs it on every push against the test database.

Result on the development database (2026-12-07):

```
backup written: bloomstone-20261207T103701Z.dump (696K)
restored into bloomstone_restore_check in 1 s
tables: 54, migrations applied: 11, tables with row-level security: 53
row counts match the source for all 54 tables
restore check passed
```

**Real restore (disaster recovery).**

1. Stop the API: `docker compose stop api web`.
2. Restore into a new, empty database:
   ```bash
   createdb bloomstone_new && pg_restore --exit-on-error -d bloomstone_new <dump>
   ```
   (`scripts/db/bootstrap.sql` must have created the roles first.)
3. Point the connection strings at the new database, or rename the databases.
4. Start the API and check `/health/ready`.

Expect about 1 minute per few hundred MB. You lose whatever was written after the dump.

## Monitoring

What is in place:

| Signal           | How                                                                                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Liveness         | `GET /health` (process up) and `GET /health/ready` (database reachable). Docker health checks use them, and `restart: unless-stopped` restarts a stuck container.                               |
| Logs             | JSON lines from pino with a request id, method, path (tokens masked), status and duration. Errors carry SQLSTATE and constraint, never values. Docker keeps 5 × 20 MB per service.              |
| Request id       | Every response has `X-Request-Id`. Error bodies include it, so a user's report can be matched to a log line.                                                                                    |
| Sync failures    | iCal feeds show **Failing** after 3 failed downloads. Channel jobs show **failed** (retrying) or **dead** (gave up), with logs and a retry button. Both are on the Channels and Calendar pages. |
| Payment webhooks | Every event is kept in `payment_events` with its outcome (applied, duplicate, ignored, error).                                                                                                  |

**Still to set up (finding S-10, your decision):**

- An external uptime check on `https://<domain>/health/ready` (Caddy sends this path to the
  API) and `https://<domain>/login` every 5 minutes, alerting you by email or SMS
  ([launch/STATUS_AND_INCIDENTS.md](launch/STATUS_AND_INCIDENTS.md)). Free tiers exist (for example UptimeRobot or Better Stack). It needs an
  account in your name.
- Optional error tracking (for example Sentry's free tier) needs a small code change and a
  data-processing review, because error reports can include page URLs.

Useful log queries on the server:

```bash
docker compose -f deploy/docker-compose.prod.yml logs api --since 1h | grep '"level":50'   # errors
docker compose -f deploy/docker-compose.prod.yml logs api --since 1h | grep '"statusCode":5'
```

## Background jobs

All jobs run inside the API process. They claim work with `SELECT … FOR UPDATE SKIP LOCKED`
and a lease, so a second API process would be safe.

| Job                | Every              | Retries and dead letters                                                                                                                                             |
| ------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iCal import        | Per feed (15 min+) | A failed download keeps existing blocks. Back-off doubles from the feed's interval, 5 min to 24 h. Marked **Failing** after 3. `ICAL_SYNC_ENABLED`.                  |
| Channel sync queue | 5 s tick           | 5 attempts with back-off from 30 s doubling to 1 h (or the provider's `Retry-After`), then **dead**. An expired 5-minute lease is reclaimed. `CHANNEL_SYNC_ENABLED`. |
| Billing sweep      | 15 min             | Idempotent; the next run repeats it. `BILLING_SWEEP_ENABLED`.                                                                                                        |

Tests: `channels.test.ts` (retries, back-off, dead jobs, expired leases),
`ical.test.ts` (failure keeps blocks, back-off, "Failing"), `billing.test.ts` (sweep).

## Capacity

One 2 vCPU / 4 GB server is the target for the pilot and private beta. The load test
([TESTING.md](TESTING.md)) handled 50 busy users (210 requests/s) with p95 under 420 ms
on 4 vCPUs shared by the web app, API and database.
