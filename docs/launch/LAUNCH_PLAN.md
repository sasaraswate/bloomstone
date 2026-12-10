# Commercial beta launch plan

Playbook Prompt 16, written 2026-12-08. It is based only on what the product can do today,
as tested ([TESTING.md](../TESTING.md), [pilot report](../BLOOMSTONE_PILOT_REPORT.md)).

**Recommendation:** run a **small controlled beta** before any public launch.

- Five to eight hand-picked operators, invited one at a time, for 30 days.
- No public sign-up page, and no paid advertising.
- Real billing stays off.
- Success is judged by the [30-day beta metrics and go/no-go criteria](BETA_METRICS.md).

**Before the first external customer:**

- Off-site backups are on (SECURITY S-09).
- The app is deployed ([DEPLOYMENT.md](../DEPLOYMENT.md)).
- The legal drafts here have been reviewed by a lawyer.

## Contents

| Document                                                         | What it covers                                                                                                               |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| This page                                                        | Positioning, feature status, plans, pricing, beta, backlog                                                                   |
| [ONBOARDING.md](ONBOARDING.md)                                   | Onboarding journey and the demo workspace                                                                                    |
| [DATA_MIGRATION.md](DATA_MIGRATION.md), [templates/](templates/) | Moving a customer's data in                                                                                                  |
| [help/](help/README.md)                                          | Help centre articles                                                                                                         |
| [SUPPORT.md](SUPPORT.md)                                         | Support workflow                                                                                                             |
| [FEEDBACK.md](FEEDBACK.md)                                       | Collecting customer feedback                                                                                                 |
| [ANALYTICS.md](ANALYTICS.md)                                     | Product analytics events, with no personal data                                                                              |
| [BETA_METRICS.md](BETA_METRICS.md)                               | 30-day success metrics and go/no-go criteria                                                                                 |
| [STATUS_AND_INCIDENTS.md](STATUS_AND_INCIDENTS.md)               | Status page and incident response                                                                                            |
| [legal/](legal/README.md)                                        | **Drafts for legal review**: terms, privacy policy, data processing, subscription and refund terms, beta agreement checklist |

## 1. Positioning

**One line:** Bloomstone keeps an Indian short-term rental business's bookings, calendar,
housekeeping and profit in one place. It suggests prices; you approve them.

**For** owner-operators in India running 3–75 holiday homes, villas, homestays or serviced
apartments. They take bookings from Airbnb, Booking.com, MakeMyTrip and others, plus direct
and WhatsApp enquiries, and keep track of it all in spreadsheets and chat groups.

**Instead of** spreadsheets, WhatsApp groups and each OTA's extranet, Bloomstone gives one
calendar that refuses double bookings. It also gives:

- housekeeping tasks created from check-outs;
- profit per unit after OTA commission, tax and expenses;
- price suggestions based on weekends, seasons, occupancy, lead time and competitor rates you enter.

**India-first, in practice:**

- Prices are in INR, times are in India time, and the formats are Indian.
- GST lines are entered with your own rate; no rate is hard-coded.
- Emails can go from the operator's own Gmail.
- Guest data can be erased on request, as the DPDP Act requires.
- The data stays in one region, with India hosting planned.

**What we must not say** (playbook rule):

- **No "channel manager" or "connected to Airbnb/Booking.com" claims.** Two-way OTA
  connections need partner approval that we do not have. Say "calendar sync by iCal (dates
  only)".
- **No promised revenue or occupancy gains from pricing.** Say "price suggestions you review
  and approve"; never "increase revenue by X%".
- **No "automatic price updates on OTAs".** Prices are copied to OTAs by hand today.
- **No "accept payments" or "GST invoices".** Bloomstone records payments; it does not
  collect them or issue tax invoices.

### Ideal customer profile (beta)

| Trait         | Good fit                                                                                         | Poor fit (say no for now)                                                  |
| ------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Size          | 3–40 units, 1–5 locations                                                                        | 1 unit (little value) or more than 75 units                                |
| Business      | Holiday homes, villas, homestays, serviced apartments; owner-run with a small team (2–10 people) | Hotels needing a front desk, POS, GST invoicing or a channel manager today |
| Bookings      | 2+ OTAs plus direct bookings; double bookings or "who is cleaning?" are real problems            | One OTA only, happy with its extranet                                      |
| Today's tools | Spreadsheets, WhatsApp, OTA extranets                                                            | Already on a full channel manager and happy with it                        |
| Attitude      | Will give feedback weekly; accepts iCal limits; can export past bookings                         | Needs everything automated from day one                                    |

Bloomstone Stays (Dapoli 8 × 1BHK, Goa 2 × 1BHK + 1 × 2BHK) is the reference customer.

## 2. What is live, and what is not

Every capability is in exactly one state:

- **Live:** built and tested, and works with no third party.
- **Beta:** built and tested, but not yet proven with real outside services.
- **Manual:** the operator does it by hand.
- **iCal-only:** dates only.
- **Mock:** tested only with our fake connector.
- **Awaiting OTA approval.**
- **Not implemented.**

| Capability                                                                                      | State                     | Notes                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sign-up, workspaces, team and five roles                                                        | **Live**                  | Each workspace's data is isolated by the database (row-level security).                                                                                                                                                                                |
| Properties and units, CSV import/export                                                         | **Live**                  | Photos: captions only, no upload yet.                                                                                                                                                                                                                  |
| Bookings: create, edit, lifecycle, payments recorded, history                                   | **Live**                  | Double bookings are refused by the database, including under simultaneous requests.                                                                                                                                                                    |
| Import existing bookings (CSV)                                                                  | **Live**                  | Added after the pilot (D-01).                                                                                                                                                                                                                          |
| Central calendar, blocks, availability                                                          | **Live**                  |                                                                                                                                                                                                                                                        |
| iCal import/export with Airbnb, Booking.com, Vrbo and others                                    | **Beta, iCal-only**       | Tested with test feeds and failure cases, not yet with a real OTA account's feed. Dates only: no guest names, prices or messages. Imports every 30 minutes by default (15 minutes to 6 hours per feed), so a short window for double bookings remains. |
| OTA bookings                                                                                    | **Manual**                | Typed in (with the OTA reference, which prevents duplicates) or imported by CSV.                                                                                                                                                                       |
| Two-way OTA connections (Airbnb, Booking.com, Agoda, MakeMyTrip, Expedia)                       | **Awaiting OTA approval** | Placeholders only. Each needs partner approval ([CHANNELS.md](../CHANNELS.md)).                                                                                                                                                                        |
| Channel connector framework (queue, retries, webhooks, mapping)                                 | **Mock**                  | Works end to end with the mock connector only. Not available to customers in production.                                                                                                                                                               |
| Price suggestions (rules, occupancy, lead time, competitor rates), approval, overrides, history | **Live**                  | Assisted mode: a person approves.                                                                                                                                                                                                                      |
| Publishing prices to OTAs                                                                       | **Manual**                | "Automated" mode is refused until a real connector is tested with authorised credentials.                                                                                                                                                              |
| Competitor rates                                                                                | **Manual**                | Entered or imported by CSV from what the operator saw publicly. No scraping and no data provider.                                                                                                                                                      |
| Reports (revenue, occupancy, ADR, RevPAR, channel mix, profit), expenses, CSV export            | **Live**                  |                                                                                                                                                                                                                                                        |
| Housekeeping tasks from check-outs, maintenance requests                                        | **Live**                  |                                                                                                                                                                                                                                                        |
| Email (invitations, password reset) via SMTP                                                    | **Beta**                  | Tested against a local mail server only, not yet a real Gmail or Zoho account.                                                                                                                                                                         |
| Plans, limits, trial, read-only after lapse, super-admin console                                | **Live**                  |                                                                                                                                                                                                                                                        |
| Subscription payments (Razorpay)                                                                | **Mock (test mode)**      | **Real billing is off** until payment, tax and legal setup is reviewed (§4). The beta is free or invoiced offline.                                                                                                                                     |
| In-app feedback, product analytics, beta metrics                                                | **Live**                  | Added in Prompt 16.                                                                                                                                                                                                                                    |
| Guest data erasure                                                                              | **Live**                  |                                                                                                                                                                                                                                                        |
| Guest messaging (WhatsApp, email to guests)                                                     | **Not implemented**       |                                                                                                                                                                                                                                                        |
| Guest invoices, receipts, GST invoices                                                          | **Not implemented**       |                                                                                                                                                                                                                                                        |
| Collecting payments from guests                                                                 | **Not implemented**       |                                                                                                                                                                                                                                                        |
| Owner statements (for managers who run other owners' homes)                                     | **Not implemented**       |                                                                                                                                                                                                                                                        |
| Mobile app                                                                                      | **Not implemented**       | The web app works on phones (tested at Pixel 7 size).                                                                                                                                                                                                  |
| Automatic market data                                                                           | **Not implemented**       | Paid providers; needs a cost decision.                                                                                                                                                                                                                 |
| Hosting, uptime alerts, off-site backups                                                        | **Not done**              | Need your decisions on providers and cost.                                                                                                                                                                                                             |

## 3. Plans

The three plans are editable in **Admin → Plans**. The limits below are the current seed
values; they are assumptions to test during the beta, not final.

| Feature                                                             | Starter                 | Professional                       | Business                   |
| ------------------------------------------------------------------- | ----------------------- | ---------------------------------- | -------------------------- |
| Properties                                                          | 5                       | 20                                 | 75                         |
| Units                                                               | Unlimited               | Unlimited                          | Unlimited                  |
| Team members                                                        | 3                       | 10                                 | 30                         |
| Bookings, calendar, double-booking protection, CSV imports          | ✓                       | ✓                                  | ✓                          |
| iCal calendar sync (dates only)                                     | ✓                       | ✓                                  | ✓                          |
| Price suggestions with approval                                     | ✓                       | ✓                                  | ✓                          |
| Reports, expenses, profit                                           | ✓                       | ✓                                  | ✓                          |
| Housekeeping and maintenance                                        | ✓                       | ✓                                  | ✓                          |
| Competitor rates (market intelligence)                              | –                       | ✓                                  | ✓                          |
| Channel connections (when an OTA connector exists; none does today) | –                       | ✓                                  | ✓                          |
| Support                                                             | Email, next working day | Email + WhatsApp, same working day | Same, plus a named contact |
| Price per month                                                     | **Not set (D-08)**      | **Not set**                        | **Not set**                |

**Be careful with the "channel connections" row.** Today it unlocks only the connection
screens. Do not sell Professional on channel connections until one exists. Sell it on
competitor rates, team size and property count.

## 4. Pricing assumptions and cost-to-serve

Prices are **your decision (D-08)**. These are assumptions to check during the beta, not prices.

### Cost to serve

| Cost                                       | Lean (VPS + PostgreSQL on it)                                      | Safer (managed PostgreSQL) | Source                                                              |
| ------------------------------------------ | ------------------------------------------------------------------ | -------------------------- | ------------------------------------------------------------------- |
| Fixed hosting, domain, backups (per month) | ₹1,000–2,100                                                       | ₹2,300–4,700               | [ARCHITECTURE §3](../ARCHITECTURE.md#3-estimated-monthly-costs-inr) |
| Uptime monitor and status page             | ₹0 (free tier)                                                     | ₹0                         | [STATUS_AND_INCIDENTS.md](STATUS_AND_INCIDENTS.md)                  |
| Email                                      | ₹0 (customer's or your own SMTP)                                   | ₹0                         | [EMAIL.md](../EMAIL.md)                                             |
| Payment fee per subscription payment       | Razorpay's fee (around 2%, verify) plus 18% GST on the fee         | same                       | Razorpay price list                                                 |
| Support and onboarding time                | Assumed 2–3 hours to onboard, then about 1 hour/month per customer | same                       | Assumption: measure during beta                                     |

The load test showed one small server serves tens of workspaces comfortably
([TESTING.md](../TESTING.md#load-test)). **Hosting is almost a fixed cost.** The cost that
grows with each customer is your time.

**Example, lean hosting, ₹1,500/month in round numbers. Support valued at ₹500/hour
(assumption).**

| Customers | Hosting per customer | Support per customer (1 h) | Cost to serve per customer per month |
| --------- | -------------------- | -------------------------- | ------------------------------------ |
| 5         | ₹300                 | ₹500                       | **≈ ₹800**                           |
| 20        | ₹75                  | ₹500                       | **≈ ₹575**                           |
| 50        | ₹30                  | ₹500                       | **≈ ₹530**                           |

### Pricing assumptions to test

1. **Value anchor.** For a 10-unit operator, one avoided double booking (a refund, plus a
   penalty or ranking hit) or one extra night sold each month is worth more than a few
   thousand rupees. Ask beta customers what a double booking cost them last time.
2. **Charge by property band, not by unit.** This keeps it simple and matches the plan limits.
3. **Annual prepay discount:** about 2 months free, which helps cash flow.
4. **GST.** Decide whether prices are shown including or excluding 18% GST, with your CA
   (§ legal). B2B customers usually expect prices excluding GST, with a GST invoice.
5. **What to measure in the beta:**
   - hours spent per customer;
   - which features they used (see [BETA_METRICS.md](BETA_METRICS.md));
   - willingness to pay: ask "would you pay ₹X/month?" at the day-25 interview, with three price points per plan.

**Before turning on real billing** (all are needed; playbook rule):

- [ ] Prices decided, entered in Admin → Plans, and Razorpay live plans created to match.
- [ ] Business entity, GST registration and invoicing set up with a CA. Razorpay
      subscriptions do not issue GST tax invoices by themselves.
- [ ] Terms of service, privacy policy and subscription and refund terms reviewed by a lawyer
      ([legal/](legal/README.md)).
- [ ] Razorpay live account KYC complete; live keys stored as secrets, never in source code.
- [ ] One real payment and one refund tested end to end with your own card in live mode,
      then refunded.

## 5. Controlled beta

| Item          | Plan                                                                                                                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who           | Bloomstone Stays plus 5–8 operators matching the ideal customer profile, from your network. Prefer a mix of Konkan, Goa and one hill-station operator.                                                                       |
| How they join | You send each one the sign-up link. The sign-up page is open but not advertised (it can be closed to invited people only with `SIGNUP_MODE=invite_only`, DEPLOYMENT.md). You set their plan (Professional) by hand in Admin. |
| Price         | Free for 60 days (30-day beta plus 30 days to decide), then the founding-customer price you choose. No card details are collected.                                                                                           |
| Agreement     | The [beta agreement checklist](legal/BETA_AGREEMENT_CHECKLIST.md) is signed before any real guest data is imported.                                                                                                          |
| Onboarding    | A 45-minute call ([ONBOARDING.md](ONBOARDING.md)): import inventory, import bookings, add iCal feeds, invite team.                                                                                                           |
| Support       | WhatsApp group per customer plus email ([SUPPORT.md](SUPPORT.md)); a weekly 15-minute check-in.                                                                                                                              |
| Feedback      | The in-app Feedback button, the weekly check-in, and a day-25 interview ([FEEDBACK.md](FEEDBACK.md)).                                                                                                                        |
| Decision      | Day 30: go/no-go against [BETA_METRICS.md](BETA_METRICS.md).                                                                                                                                                                 |

**Before inviting the first external operator:**

1. Hosting chosen and the app deployed; release checklist passed ([DEPLOYMENT.md](../DEPLOYMENT.md)).
2. Off-site backups on and a restore tested (S-09).
3. Uptime monitor and status page set up (S-10, [STATUS_AND_INCIDENTS.md](STATUS_AND_INCIDENTS.md)).
4. System email sending from a real account tested.
5. Legal drafts reviewed; privacy policy and terms published at the app's address.
6. One real OTA iCal feed per OTA checked with Bloomstone Stays' own listings (import and export).
7. Bloomstone Stays' real data imported (Prompt 15 U-3), and the pilot scenarios re-run.

## 6. Launch backlog

Ranked by **customer value** (V), **risk** if left undone (R) and **cost** (C: ₹ per month and
build effort), each 1–3. Priority is roughly V + R − C. "Needs you" means a decision or an
account only you can make.

| #   | Item                                                                            | V   | R   | C   | Why / notes                                                                         | Needs you          |
| --- | ------------------------------------------------------------------------------- | --- | --- | --- | ----------------------------------------------------------------------------------- | ------------------ |
| 1   | Off-site backups (S-09)                                                         | 2   | 3   | 1   | Losing the server must not lose customer data. ₹0–200/month.                        | Provider           |
| 2   | Deploy: VPS, domain, TLS                                                        | 3   | 3   | 2   | Nothing works for customers without it. ₹1,000–2,100/month lean.                    | Provider, domain   |
| 3   | Uptime monitor and status page (S-10)                                           | 2   | 3   | 1   | Know about outages before customers do. Free tier.                                  | Account            |
| 4   | Legal review of terms, privacy, data processing, subscription terms             | 2   | 3   | 2   | Required before real guest data and before billing. Lawyer's fee is one-off.        | Lawyer             |
| 5   | Verify iCal with real Airbnb, Booking.com and MakeMyTrip feeds                  | 3   | 3   | 1   | The core promise for every customer. Uses Bloomstone Stays' own listings.           | Access to listings |
| 6   | Real system email account tested (invites, password reset)                      | 2   | 2   | 1   | Customers cannot invite staff or reset passwords otherwise.                         | Account            |
| 7   | Publish the help centre (static pages on the app domain)                        | 2   | 1   | 1   | The articles are written; they need to be reachable without a GitHub account.       | –                  |
| 8   | Refresh a unit's iCal feeds automatically before confirming a booking           | 3   | 2   | 1   | Narrows the double-booking window, which is the biggest risk customers carry today. | –                  |
| 9   | Guest booking confirmation and receipt (PDF/email)                              | 3   | 1   | 2   | Frequently expected by direct-booking guests.                                       | –                  |
| 10  | Live billing (after the checklist in §4)                                        | 2   | 2   | 2   | Revenue. Razorpay fee per payment.                                                  | Prices, CA, KYC    |
| 11  | Photo upload                                                                    | 1   | 1   | 2   | Needs object storage (small monthly cost).                                          | Provider           |
| 12  | WhatsApp notifications (arrivals, housekeeping)                                 | 3   | 1   | 3   | High value in India; Meta charges per message and needs a business account.         | Cost approval      |
| 13  | Automatic anonymisation of old guest data; log retention purge (S-15)           | 1   | 2   | 1   | DPDP: keep personal data no longer than needed.                                     | Retention period   |
| 14  | First OTA connector (apply for partner programmes now; build when approved)     | 3   | 1   | 3   | Biggest feature gap, but blocked on OTA approval, often months.                     | Applications       |
| 15  | Owner statements for property managers                                          | 2   | 1   | 2   | Opens a second customer segment.                                                    | –                  |
| 16  | Market data provider integration                                                | 2   | 1   | 3   | Paid per listing or market.                                                         | Cost approval      |
| 17  | ~~Invite-only sign-up switch for the beta~~ **Done 2026-12-10 (`SIGNUP_MODE`)** | 1   | 2   | 1   | Stops strangers from creating trial workspaces before support is ready.             | –                  |

**Order:**

1. Items 1–6 before the first external beta customer.
2. Items 7, 8 and 17 during the beta (17 first if strangers start signing up).
3. Item 10 after the go decision.
4. The rest is ordered by what beta customers ask for most.
