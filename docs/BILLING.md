# SaaS plans, limits and billing

Playbook Prompt 13. Code: `apps/api/src/billing/` (workspace billing, payment provider,
webhooks, sweep) and `apps/api/src/platform/` (super-admin). Database: migration
`0010_platform_billing.sql`. Screens: **Settings → Billing** (`/settings/billing`) and
**Admin** (`/admin`, super-admins only).

> **Razorpay runs in test mode only and has not been tested against Razorpay's servers.** It
> was tested with a local stand-in for the Razorpay API and webhooks signed locally with the
> same algorithm. No real charge can be made: live keys are refused at start-up. Paid plans
> stay off until prices are decided (PRD D-08) and test-mode keys are verified.

## Plans

Plans are a global catalogue that a super-admin edits in **Admin → Plans**. The seed adds
three examples. Every value can be changed:

| Plan         | Properties | Users | Units     | Market intelligence | Channel manager |
| ------------ | ---------- | ----- | --------- | ------------------- | --------------- |
| Starter      | 5          | 3     | unlimited | –                   | –               |
| Professional | 20         | 10    | unlimited | ✓                   | ✓               |
| Business     | 75         | 30    | unlimited | ✓                   | ✓               |

- **Prices are not set** (PRD D-08). The billing page shows "Price to be announced". Monthly
  and annual prices are separate optional fields, in the plan's currency (INR).
- **Provider plan ids** (`provider_plan_ids`, for example `{"razorpay": {"monthly": "plan_…",
"annual": "plan_…"}}`) link a plan and interval to the plan created in the Razorpay
  dashboard. Without one, that interval cannot be bought online.
- A plan can be made inactive: it is hidden from new choices, and workspaces already on it
  keep it.
- User limits are placeholders until the pilot shows real team sizes.

## Subscription status and access

Every workspace has at most one live subscription. A new workspace starts a **free trial on
Starter** (`TRIAL_DAYS`, default 30). Migration 0010 gave existing workspaces without a subscription the same
trial, and the demo workspace trials Business.

| Status      | Meaning                                     | Access                                         |
| ----------- | ------------------------------------------- | ---------------------------------------------- |
| `trialing`  | Free trial                                  | Full until `trial_ends_at`, then read-only     |
| `active`    | Paid and current                            | Full                                           |
| `past_due`  | A renewal payment failed                    | Full until `grace_until` (grace period)        |
| `cancelled` | Cancelled; runs to the end of what was paid | Full until `current_period_end` (or trial end) |
| `expired`   | Trial or grace over, or subscription ended  | **Read-only**                                  |

Access is decided from the **effective** status at the time of each request, so a trial
that ended a minute ago is read-only straight away. A background **sweep** (every 15 minutes,
`BILLING_SWEEP_ENABLED`) writes the stored status to match:

- a trial past its end becomes `expired`;
- `past_due` past its grace becomes `expired`;
- an `active` subscription managed by hand (no provider) past its period end becomes
  `past_due` with a grace period;
- checkouts left unfinished for 2 days are marked expired.

**Read-only workspace:** everyone can still sign in, see and export their data, an admin
can open Billing, and the owner can subscribe. Every other change is refused with
`402 SUBSCRIPTION_INACTIVE`. A banner on every page says why and links to Billing. Nothing
is deleted.

**Grace period:** `BILLING_GRACE_DAYS` (default 7, at most 30). The banner warns during the
grace period with the date access becomes read-only.

## Limits and features

- **Properties, units and users** are checked **in the database** by a trigger
  (`app_enforce_plan_limits`) on creating a property or unit, reactivating an archived one,
  and adding a member. A per-workspace advisory lock makes concurrent requests safe: two
  requests cannot both take the last place. Archived properties and units do not count.
  Users count members plus open invitations (checked by the API when inviting).
- Going over a limit is refused with `403 PLAN_LIMIT_REACHED` and a plain message such as
  "Your Starter plan allows 5 properties. Upgrade the plan or archive a property first." A
  CSV import reports it on the row that would go over.
- **Features** (`market_intelligence`, `channel_manager`) are checked by the API
  (`@RequireFeature`, `403 FEATURE_NOT_IN_PLAN`). The pages show an upgrade notice instead of
  the screen.
- **Downgrading** to a plan smaller than current usage is refused. The billing page shows
  "Too small for this workspace" with what is in use.

## Changing plan

| When                 | How                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| During the trial     | **Switch to this plan**: immediate, no payment; the trial end date stays the same                                                     |
| After the trial      | **Subscribe**: Bloomstone creates a Razorpay subscription and sends the owner to Razorpay's hosted payment page                       |
| Changing a paid plan | A new checkout; when it is paid the old Razorpay subscription is cancelled. Unused time is not credited (no proration)                |
| Returning from pay   | Nothing changes until Razorpay's **signed webhook** confirms the payment; the browser redirect alone never activates a plan           |
| Cancel               | Access continues to the end of the trial or paid period; a cancelled trial can be resumed until its end date                          |
| By a super-admin     | **Admin → workspace**: change plan, status, dates and notes (for manual or offline billing); every change is written to the audit log |

Only the owner can change billing (`billing.manage`); admins can see it (`billing.read`).

## Payment provider and webhooks

The `PaymentProvider` interface (`billing/providers/provider.ts`) is the only place that
knows a provider. Razorpay (`providers/razorpay.ts`) implements it with Razorpay
Subscriptions. Another provider can be added the same way.

- **Card details never reach Bloomstone.** Payment happens on Razorpay's own page. Bloomstone
  stores ids, statuses, amounts and dates only.
- **Webhooks** arrive at `POST /api/v1/billing/webhooks/razorpay`:
  1. The `X-Razorpay-Signature` header must equal the HMAC-SHA256 of the **raw body** with
     the webhook secret (compared in constant time). Anything else is refused (400) and not
     stored.
  2. The event id (`x-razorpay-event-id`) is stored with a unique `(provider, event_id)`
     index. A repeat delivery answers 200 `duplicate` and changes nothing.
  3. Events older than the last one applied to the subscription are recorded but ignored.
  4. `subscription.activated` / `charged` → `active` with the new period;
     `pending` / `halted` → `past_due` with grace; `cancelled` → `cancelled`;
     `completed` → `expired`. A payment is written to **billing history** as an invoice record
     (`RZP-…`, or `RZP-F-…` for a failed payment).
- Every event is kept in `payment_events` with its outcome, for support.

## Razorpay test-mode setup

Cost: **₹0**. Test mode is free and moves no money.

1. In the Razorpay dashboard, switch to **Test mode** and create API keys
   (`rzp_test_…`).
2. **Subscriptions → Plans:** create a plan for each plan and interval you want to sell, and
   note each `plan_…` id.
3. **Webhooks:** add `https://<your API host>/api/v1/billing/webhooks/razorpay` with a
   secret, and select the `subscription.*` events (activated, charged, pending, halted,
   cancelled, completed).
4. Set these in the API's environment (never in source code):

   ```bash
   RAZORPAY_KEY_ID=rzp_test_xxxxxxxx
   RAZORPAY_KEY_SECRET=...
   RAZORPAY_WEBHOOK_SECRET=...
   ```

   All three or none. A key that does not start with `rzp_test_` stops the API from
   starting.

5. As a super-admin, open **Admin → Plans** and enter the Razorpay plan ids.
6. On a workspace whose trial has ended, **Subscribe** and pay with one of Razorpay's
   published test cards. Then check that the webhook arrives and the workspace becomes Active.

To reach a local API from Razorpay, a tunnel is needed. That is not set up here.

## Super-admin

Super-admins are listed in the `platform_admins` table. Nobody is one by default. There is
no sign-up path to become one; only the CLI grants it:

```bash
pnpm --filter @bloomstone/api platform:admin list
pnpm --filter @bloomstone/api platform:admin grant someone@example.com "note"
pnpm --filter @bloomstone/api platform:admin revoke someone@example.com
```

The CLI uses `DATABASE_MIGRATION_URL`. **Admin** in the user menu then shows every workspace
with its plan, status and usage, the plans editor, and per-workspace subscription changes.
Other users get 404 for `/admin` and 403 from `/api/v1/platform/*`.

## Database role

Billing rows are written only by a separate role, `bloomstone_platform`
(`PLATFORM_DATABASE_URL`). The request-serving app role can read a workspace's own
subscription and invoices, and has **no** access to `payment_events`, `billing_checkouts` or
`platform_admins`. Create the role by re-running `scripts/db/bootstrap.sql` (with
`platform_password`) **before** applying migration 0010; the migration stops if the role is
missing. Without `PLATFORM_DATABASE_URL`, billing and super-admin answer 503 and the rest of
the app works.

## Costs

| Cost                    | Who pays                         | Amount                                                                                                                              |
| ----------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Building and test mode  | –                                | ₹0, no new dependencies or services                                                                                                 |
| Bloomstone subscription | The customer, to Bloomstone      | Not set (D-08)                                                                                                                      |
| Razorpay fees           | Deducted from payments received  | Razorpay's fee per successful payment plus GST on the fee, per its price list; only once paid plans go live                         |
| Third-party costs       | The customer, to the third party | Shown on the billing page **separately**: OTA commission, the customer's own email provider, market-data providers (none connected) |

## API

| Method | Path                                         | Who                        |
| ------ | -------------------------------------------- | -------------------------- |
| GET    | `/api/v1/billing`                            | Owner, admin               |
| POST   | `/api/v1/billing/plan` (during trial)        | Owner                      |
| POST   | `/api/v1/billing/checkout`                   | Owner                      |
| POST   | `/api/v1/billing/cancel`, `/billing/resume`  | Owner                      |
| POST   | `/api/v1/billing/webhooks/:provider`         | Public, signature required |
| GET    | `/api/v1/platform/tenants[/:id]`             | Super-admin                |
| PATCH  | `/api/v1/platform/tenants/:id/subscription`  | Super-admin                |
| GET    | `/api/v1/platform/plans`                     | Super-admin                |
| POST   | `/api/v1/platform/plans`, PATCH `/plans/:id` | Super-admin                |

## Tests

- `test/billing/billing-logic.test.ts`: standing for every status, allowed admin
  transitions, provider events (including out-of-order and repeat), signature checks, and
  amount conversion.
- `test/billing/billing.test.ts` (PostgreSQL): property, unit and user limits, including
  concurrent requests; feature gates; read-only after the trial; plan switching and refused
  downgrades; checkout against a local Razorpay stand-in; signed, unsigned, duplicate and
  stale webhooks; the sweep; and super-admin access and edits.
- `test/db/all-tables-isolation.test.ts`: the app role has no privileges on the platform
  tables.
- `apps/web/lib/billing.test.ts`: banner messages and limit hints.
