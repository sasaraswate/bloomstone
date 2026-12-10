# Deployment: staging, production, releases and rollback

Playbook Prompt 14. Hosting chosen on 2026-12-10 (DECISIONS row 95): **one OVHcloud VPS-1
in Singapore** (2 vCore, 4 GB, 40 GB NVMe, Ubuntu 24.04, about ₹504 a month before GST).
OVHcloud offers no VPS in India; Singapore is the nearest region. The first real deployment
uses the one-command install below. CI builds and starts both images on every push.

| File                             | Purpose                                                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------- |
| `deploy/api.Dockerfile`          | API image (Node 22, runs as `node`, health check on `/health/ready`)                         |
| `deploy/web.Dockerfile`          | Web image (Next.js standalone server)                                                        |
| `deploy/docker-compose.prod.yml` | Caddy + web + API + PostgreSQL, and a `backup` service. Only ports 80 and 443 are published. |
| `deploy/Caddyfile`               | HTTPS with automatic Let's Encrypt certificates, HSTS, 5 MB body limit, proxy to the web app |
| `deploy/compose.env.example`     | Settings Compose reads (domain, database admin password, backups). Not passed to containers. |
| `deploy/api.env.example`         | The API's settings (the checklist below)                                                     |
| `scripts/ops/install-server.sh`  | One-command install and update on a fresh Ubuntu server (below)                              |

## One-command install

On a fresh Ubuntu 24.04 server, as root (for example in the provider's web console):

```bash
apt-get update && apt-get install -y git && git clone https://github.com/sasaraswate/bloomstone /opt/bloomstone
bash /opt/bloomstone/scripts/ops/install-server.sh --email you@example.com
```

Add `--domain app.example.in` once a DNS `A` record points at the server. Without it, the
script uses `<ip-with-dashes>.sslip.io`, a free name that resolves to the server's IP, so
HTTPS works before you own a domain. The script:

1. installs Docker, Compose, git and a firewall that allows SSH, HTTP and HTTPS only;
2. adds 2 GB of swap (the image build needs more than 4 GB at peak);
3. creates every password and key **on the server** with `openssl` and writes them to
   `deploy/.env` and `deploy/api.env` (mode 600). Nothing secret passes through chat, email
   or GitHub. Existing files are never overwritten;
4. creates the four database roles, builds the images, applies migrations, loads the plan
   catalogue and starts Caddy, the web app, the API and PostgreSQL;
5. adds the daily local backup (02:15, kept 14 days) and checks `https://<domain>/health/ready`.

Then:

- Create your owner account at `https://<domain>/signup`.
- Close sign-up to strangers: `bash /opt/bloomstone/scripts/ops/install-server.sh --close-signup`
  (`SIGNUP_MODE=invite_only`). People you invite can still create their account from the
  invitation link; nobody else can.
- **Update** to the newest code: run the install command again. It fetches `main` (or
  `--ref <tag>`), rebuilds, migrates and restarts, keeping the settings and data.
- Email starts as `EMAIL_TRANSPORT=none` (no password-reset emails). Add SMTP in
  `deploy/api.env` ([EMAIL.md](EMAIL.md)) and run the script again.
- **Off-site backups are still required before real guest data** (SECURITY.md S-09).

## Staging

Staging is a second, smaller copy of production on its own server or its own Compose
project. It has **its own domain, database, secrets and Razorpay test keys**, and never
real guest data or real OTA credentials.

1. Get a server: 2 vCPU / 4 GB, Ubuntu 24.04, India region. Point a DNS name at it (for
   example `staging.example.in`). Open ports 22, 80 and 443 only.
2. Install Docker Engine and the Compose plugin. Then:
   ```bash
   git clone https://github.com/sasaraswate/bloomstone /opt/bloomstone && cd /opt/bloomstone
   ```
3. Check out the release tag you are testing.
4. Fill in the settings (checklist below):
   ```bash
   cp deploy/compose.env.example deploy/.env && cp deploy/api.env.example deploy/api.env
   ```
   Then edit both files and `chmod 600 deploy/.env deploy/api.env`.
5. Start the database and create the roles with strong passwords, the same ones as in
   `api.env`:
   ```bash
   docker compose -f deploy/docker-compose.prod.yml up -d postgres
   # bootstrap.sql creates the four roles and the database (owned by bloomstone_owner).
   docker compose -f deploy/docker-compose.prod.yml exec postgres psql -U postgres \
     -v owner_password=... -v app_password=... -v auth_password=... -v platform_password=... \
     -v db_name=bloomstone -f /bootstrap/bootstrap.sql
   ```
6. Build the images, apply migrations and load the plan catalogue. The seed also creates a
   demo workspace; delete it later if you don't want it.
   ```bash
   docker compose -f deploy/docker-compose.prod.yml build
   docker compose -f deploy/docker-compose.prod.yml run --rm api node dist/db/migrate.js
   docker compose -f deploy/docker-compose.prod.yml run --rm api node dist/db/seed.js
   ```
7. Start everything:
   ```bash
   docker compose -f deploy/docker-compose.prod.yml up -d
   ```
   Caddy obtains the certificate on first request. Check
   `curl -sI https://staging.example.in/login` (CSP and HSTS headers present) and
   `https://staging.example.in/health/ready`.
8. Grant yourself super-admin:
   ```bash
   docker compose -f deploy/docker-compose.prod.yml run --rm api node dist/db/platform-admin.js grant you@example.in
   ```
9. Add the backup cron line ([OPERATIONS.md](OPERATIONS.md#backups)) and an uptime check.
10. Run the end-to-end suite against staging. It creates test accounts, so **staging only,
    never production**:
    ```bash
    E2E_BASE_URL=https://staging.example.in pnpm e2e
    ```

Production is the same, with production secrets, the production domain and no e2e run.

## Environment checklist (API)

`NODE_ENV=production` turns on the strict checks. The API **refuses to start** when a check
marked ✋ fails.

| Variable                                                                                   | Required           | Notes                                                                                                                                                    |
| ------------------------------------------------------------------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                             | ✋                 | `bloomstone_app` role: request handling, subject to row-level security                                                                                   |
| `AUTH_DATABASE_URL`                                                                        | ✋                 | `bloomstone_auth` role: sign-in tables only                                                                                                              |
| `PLATFORM_DATABASE_URL`                                                                    | yes                | `bloomstone_platform` role: billing and super-admin. Without it those answer 503.                                                                        |
| `DATABASE_MIGRATION_URL`                                                                   | for tasks          | `bloomstone_owner`: migrations, seed, super-admin CLI, backups. **Not** needed by the running API; keep it out of `api.env` if you run tasks separately. |
| `APP_PUBLIC_URL`                                                                           | ✋ https           | The public address, e.g. `https://app.example.in`                                                                                                        |
| `WEB_ORIGINS`                                                                              | yes                | Same as `APP_PUBLIC_URL` (comma-separated if several). Used for CORS and the cross-site check.                                                           |
| `AUTH_SECRET`                                                                              | ✋ not placeholder | 32+ random bytes (`openssl rand -base64 48`). Changing it signs everyone out.                                                                            |
| `SECRETS_ENCRYPTION_KEY`                                                                   | ✋ not placeholder | Encrypts channel credentials and SMTP passwords. **Changing it makes stored secrets unreadable.** Keep a copy in your password manager.                  |
| `EMAIL_TRANSPORT`, `SMTP_*`, `EMAIL_FROM`                                                  | for email          | `smtp` with `starttls` or `tls` (✋ unencrypted is refused; `log` is refused). Without email, password reset emails are not sent.                        |
| `TRUST_PROXY`                                                                              | set by Compose     | `1`: Caddy is the one trusted hop. Wrong values break rate limiting.                                                                                     |
| `RAZORPAY_KEY_ID` / `_SECRET` / `_WEBHOOK_SECRET`                                          | optional           | ✋ `rzp_test_` keys only, all three or none ([BILLING.md](BILLING.md))                                                                                   |
| `RAZORPAY_API_URL`                                                                         | leave unset        | ✋ cannot be changed in production                                                                                                                       |
| `ICAL_ALLOW_PRIVATE_NETWORK`                                                               | leave unset        | ✋ refused in production (SSRF)                                                                                                                          |
| `CHANNEL_MOCK_ENABLED`                                                                     | leave unset        | ✋ refused in production                                                                                                                                 |
| `LOG_LEVEL`                                                                                | `info`             | `LOG_PRETTY` off in production                                                                                                                           |
| `PRODUCT_ANALYTICS_ENABLED`                                                                | default on         | Usage events without personal data ([launch/ANALYTICS.md](launch/ANALYTICS.md)); `false` records nothing                                                 |
| `SIGNUP_MODE`                                                                              | default `open`     | `invite_only`: only someone with a pending invitation for that email can create an account. Set after the first owner signs up.                          |
| `TRIAL_DAYS`, `BILLING_GRACE_DAYS`                                                         | defaults 30 / 7    |                                                                                                                                                          |
| `RATE_LIMIT_ENABLED`, `ICAL_SYNC_ENABLED`, `CHANNEL_SYNC_ENABLED`, `BILLING_SWEEP_ENABLED` | default on         | Leave on                                                                                                                                                 |

Web: `API_INTERNAL_URL=http://api:4000` (set by Compose).

**Secrets handling.**

- Secrets live only in `deploy/api.env` and `deploy/.env` on the server (mode 600, ignored
  by git) and in your password manager.
- Never commit them, and never put them in chat, tickets or screenshots.
- Rotating `AUTH_SECRET` signs users out. Rotating database passwords needs a matching
  `ALTER ROLE` first.

## SSL

Caddy gets and renews Let's Encrypt certificates automatically (₹0). It needs the DNS
record pointing at the server and ports 80 and 443 open. Its certificates are kept in the
`caddy_data` volume. HSTS is sent for one year. Do not add a domain to the HSTS preload
list until you are sure every subdomain will always use HTTPS.

## Migrations: forward-only, expand then contract

- Migrations are SQL files in `apps/api/drizzle/`, applied in order by
  `node dist/db/migrate.js` as the owner role. All pending migrations run in **one**
  transaction, so either all of them apply or none do. Drizzle records
  them in `drizzle.__drizzle_migrations`, so running it twice does nothing.
- **There are no down-migrations.** The way back from a bad schema change is to restore the
  backup taken just before it. Every release therefore takes a backup first, and a restore
  check is rehearsed monthly.
- To make rollback of the **code** safe without touching the database, changes are made in
  two releases:
  1. **Expand:** add new tables or columns as nullable or with defaults. Both the old and
     the new code work with this schema.
  2. **Contract:** remove what is no longer used, one release later, once the expand
     release is known good.
- Releases so far: migrations 0000–0011. 0011 adds a nullable `guests.erased_at`, which is
  safe for the previous release. Migration 0010 needs the `bloomstone_platform` role
  (re-run `bootstrap.sql` first).
- Destructive steps (dropping columns or tables, rewriting data) are called out in the PR
  and the release notes, and need your explicit go-ahead.

## Release checklist

Before:

- [ ] PR merged to `main`, CI green (checks, images, end-to-end, backup/restore).
- [ ] Release notes written: features, migrations (and whether any is destructive), new
      environment variables, known risks.
- [ ] Tag the commit (`git tag v0.x.y && git push origin v0.x.y`).
- [ ] Deployed to **staging** first. Migrations applied, the e2e suite passes against
      staging, and you clicked through the changed screens.

Production:

- [ ] Announce a short window if a migration is large. Releases so far take seconds.
- [ ] Back up: `docker compose -f deploy/docker-compose.prod.yml run --rm backup`. Note the
      file name.
- [ ] `git fetch && git checkout v0.x.y`, then set `RELEASE=v0.x.y` in `deploy/.env`.
- [ ] `docker compose -f deploy/docker-compose.prod.yml build`
- [ ] `docker compose -f deploy/docker-compose.prod.yml run --rm api node dist/db/migrate.js`
- [ ] `docker compose -f deploy/docker-compose.prod.yml up -d`
- [ ] Smoke test: - `/health/ready` is OK; - sign in, open Bookings, Calendar and Reports; - make one change and undo it; - check the logs for errors for 10 minutes.
- [ ] Keep the previous images (`bloomstone-api:v0.x.(y-1)`, `bloomstone-web:…`) until the
      next release.

## Rollback plan

| What went wrong                             | Do this                                                                                                                                                                                                                                      |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New code misbehaves, migration was additive | Set `RELEASE` back to the previous tag, then `docker compose -f deploy/docker-compose.prod.yml up -d` (the old images are kept). Minutes, no data loss. The extra columns are ignored by the old code.                                       |
| A migration failed part-way                 | Pending migrations run in one transaction, so a failure leaves nothing behind. Fix it and run it again, or roll the code back as above.                                                                                                      |
| A migration succeeded but damaged data      | Stop `api` and `web`. Restore the pre-release backup into a new database ([OPERATIONS.md](OPERATIONS.md#restore)). Switch the connection strings, then start the previous release. Data written since the backup is lost, so decide quickly. |
| Server lost                                 | New server, then follow the staging steps with the production settings. Restore the latest **off-site** backup, then move DNS. Only possible once off-site backups exist (S-09).                                                             |
| Bad configuration (env)                     | Fix `deploy/api.env`, then `docker compose -f deploy/docker-compose.prod.yml up -d api`. The API refuses to start rather than run with unsafe settings.                                                                                      |

## Costs

Chosen hosting (2026-12-10): OVHcloud VPS-1, Singapore, ₹504 a month before GST (≈₹595
with 18% GST), no commitment. The provider's automated backup option was included free as a
promotion; it may later cost about ₹40 a month and can be switched off. Planning ranges:

| Item                          | Monthly (INR)                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| Server (2 vCPU / 4 GB, India) | ~900–1,800                                                                                      |
| Off-site backup storage       | ~0–200                                                                                          |
| Uptime monitor                | ₹0 (free tier)                                                                                  |
| TLS certificates              | ₹0                                                                                              |
| CI (GitHub Actions)           | ₹0 at this usage on the free allowance; the new e2e and image jobs add about 10 minutes per run |

Details: [ARCHITECTURE.md](ARCHITECTURE.md).
