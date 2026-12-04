# ADR 0006: Authentication, roles and tenant access

- Status: Accepted
- Date: 2026-12-04
- Resolves: PRD decision D-01

## Context

Playbook Prompt 4 needs sign-up, login, logout, password reset, sessions, onboarding,
team invitations, five roles and server-side authorization on every tenant route. The
playbook forbids writing password storage ourselves. Options were Better Auth (self-hosted
library, MIT, ₹0) and Supabase Auth (managed, free tier).

## Decision

**Better Auth 1.7, self-hosted inside the API**, storing users and sessions in our own
PostgreSQL. Email + password only for now.

### How a request is authenticated and authorized

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Web (Next.js)
  participant A as API (NestJS)
  participant DB as PostgreSQL
  B->>W: POST /api/v1/workspace (cookies: session, workspace)
  W->>A: same request (proxied, same origin for the browser)
  A->>A: AccessGuard: reject cross-site Origin / Sec-Fetch-Site
  A->>DB: Better Auth: look up session token (auth role)
  A->>A: requested workspace = X-Tenant-Id header, else workspace cookie, else the only one
  A->>DB: membership role for (workspace, user), inside RLS context (app role)
  A->>A: role has the route's permission? else 403
  A->>DB: handler runs in withTenant(workspace) (RLS)
```

- **Sessions**: opaque random token in an `HttpOnly`, `SameSite=Lax` cookie
  (`Secure` when `APP_PUBLIC_URL` is https), stored in `auth_sessions`, 7-day expiry,
  refreshed daily. Signing out or resetting a password deletes sessions server-side.
- **Passwords**: hashed by Better Auth (scrypt). 10–128 characters. We store no plain
  password and write no hashing code.
- **Same-origin API**: the browser calls `/api/v1/*` on the web app, which proxies to the
  API at runtime (`app/api/v1/[...path]/route.ts`). Cookies are first-party and never sent
  to a third-party host.
- **Workspace selection is a request, not a credential**: the browser may name a workspace
  (header or `bloomstone.tenant` cookie), but the API checks membership in the database on
  every request. A wrong or forged id gets the same `403` whether or not the workspace
  exists.
- **Roles and permissions**: `apps/api/src/auth/permissions.ts` is the single matrix
  (owner, admin, manager, operations, read_only). Routes declare
  `@RequirePermission('…')`; the web app only hides actions using the permissions the API
  returns from `/me`.
- **Owner protections**: only owners grant or change the owner role; nobody changes their own
  role; the last owner cannot be demoted, removed or leave (owner rows are locked during the
  check so concurrent requests cannot both succeed).
- **Invitations**: random 256-bit token, only its SHA-256 hash stored, 7-day expiry,
  single use, bound to the invited email, never grants owner. The inviter sees a copyable
  link once, so invitations work without an email provider.

### Database roles

| Role               | Can access                                                           |
| ------------------ | -------------------------------------------------------------------- |
| `bloomstone_app`   | Tenant data through RLS; **no** access to `auth_*` tables            |
| `bloomstone_auth`  | `users`, `auth_sessions`, `auth_accounts`, `auth_verifications` only |
| `bloomstone_owner` | Everything (migrations, seed); never used to serve requests          |

Three operations legitimately cross tenants and are SECURITY DEFINER functions callable
only by the app role, with the user id taken from the verified session:
`app_user_tenants` (workspace list), `app_create_tenant` (onboarding: tenant, owner
membership, trial subscription, audit row; max 10 owned workspaces per user),
`app_invitation_preview` / `app_accept_invitation`.

### Abuse protection

- Better Auth rate limits per client IP: sign-in 5/min, sign-up 10/h, password reset
  request 5/h, reset 10/h, everything else 100/min.
- General API limit: 300 requests/min per signed-in user (per IP when anonymous),
  `@nestjs/throttler`.
- Client IP = Express `req.ip` with `TRUST_PROXY` hops trusted; the API overwrites the header
  Better Auth reads, so clients cannot choose their own IP. Production must run behind a
  reverse proxy (Caddy) that sets `X-Forwarded-For`.
- CSRF: `SameSite=Lax` cookies, Better Auth's own origin checks, and the API rejects
  state-changing requests whose `Origin` is not an allowed origin or whose
  `Sec-Fetch-Site` is `cross-site`.
- Password-reset requests answer the same whether or not the email exists.

## Consequences

- No vendor lock-in or extra monthly cost; user data stays in our database (DPDP Act).
- We own upgrades and security patches for the library (`pnpm audit`, pinned version).
- No email provider yet: in development auth emails are written to the API log; in
  production password-reset emails are **not sent** until a provider is chosen
  (notifications milestone). Email verification is therefore not enforced yet.
- Rate-limit counters are in memory: they reset on restart and are per API instance. Fine
  for the single-server MVP; move to database or Redis storage before running several
  instances.
- Social login, two-factor authentication and email change are not built; Better Auth
  supports them as plugins if needed later.
- Telemetry in Better Auth is explicitly disabled.
