# 30-day beta: success metrics and go/no-go

Playbook Prompt 16. The beta runs for 30 days from the day the last beta customer finishes
onboarding.

**Sources:**

- **Admin → Beta metrics**: product events, last 30 days, per workspace ([ANALYTICS.md](ANALYTICS.md)).
- **Admin → Feedback.**
- **Your weekly check-in notes and the day-25 interviews** ([FEEDBACK.md](FEEDBACK.md)).
- **The status page history** ([STATUS_AND_INCIDENTS.md](STATUS_AND_INCIDENTS.md)).

## Metrics

| #   | Metric                          | Definition                                                                                                                                  | Target (go)                                        | Source                                                                                         |
| --- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | **Activation**                  | All units set up, existing bookings imported, at least one iCal feed syncing, and a booking created in Bloomstone, within 7 days of sign-up | ≥ 80% of beta customers                            | Beta metrics (`bookings.imported`, `ical_feed.added`, `booking.created`) plus a calendar check |
| 2   | **Weekly use**                  | Active on 4 or more days in each of the last 3 weeks                                                                                        | ≥ 70% of activated customers                       | Beta metrics, active days; check week by week                                                  |
| 3   | **Bookings kept in Bloomstone** | New bookings recorded in Bloomstone ÷ new bookings the customer took (asked at check-in)                                                    | ≥ 80%                                              | `booking.created` count vs customer's own count                                                |
| 4   | **Double bookings**             | Stays sold twice for the same night that reached a guest                                                                                    | **0 caused by Bloomstone**; every one investigated | Support log, interviews                                                                        |
| 5   | **Data incidents**              | Data lost, or shown to the wrong workspace                                                                                                  | **0**                                              | Incident log                                                                                   |
| 6   | **Availability**                | Uptime of the app (status page)                                                                                                             | ≥ 99.5% over 30 days (about 3.6 hours down)        | Uptime monitor                                                                                 |
| 7   | **Critical bugs open**          | P1/P2 problems not fixed within their target ([SUPPORT.md](SUPPORT.md))                                                                     | 0 at day 30                                        | Feedback and support tracker                                                                   |
| 8   | **Value**                       | "Very disappointed" if Bloomstone disappeared (day-25 question 5)                                                                           | ≥ 40% of customers                                 | Interviews                                                                                     |
| 9   | **Willingness to pay**          | Would pay at least the lowest price point tested                                                                                            | ≥ 60% of customers                                 | Interviews                                                                                     |
| 10  | **Support load**                | Your hours per customer per month after onboarding                                                                                          | ≤ 2 hours                                          | Your time log                                                                                  |
| 11  | **Pricing used**                | Customers who approved prices at least once (`pricing.applied`)                                                                             | Learning only, no target                           | Beta metrics                                                                                   |

## Go/no-go at day 30

**Go to a wider launch** (more customers by invitation, then real billing after the
[billing checklist](LAUNCH_PLAN.md#4-pricing-assumptions-and-cost-to-serve)) if:

- metrics **4 and 5 are met** (no exceptions); **and**
- metric **7** is met; **and**
- at least **5 of metrics 1, 2, 3, 6, 8, 9, 10** are met.

**Extend the beta by 30 days**, fixing the top problems and adding no new customers, if 4, 5 and 7 are met but fewer than five of the others.

**No-go** (stop onboarding and fix before anything else) if:

- any data incident happens (metric 5); **or**
- a double booking is caused by Bloomstone and its cause cannot be fixed (metric 4); **or**
- availability is below 99% (metric 6).

Write the decision in a short report like [the pilot report](../BLOOMSTONE_PILOT_REPORT.md):
results per metric, evidence, open issues and the decision.

## How to read "Admin → Beta metrics"

- **Active days:** distinct days (India time) with at least one request in the workspace.
- The event columns count events in the last 30 days. Zero for `ical_feed.added` after the
  onboarding week is normal: feeds are added once.
- The numbers describe workspaces, not people. There are no per-user figures, by design.
