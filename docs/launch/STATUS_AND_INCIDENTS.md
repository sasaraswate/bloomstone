# Status page and incident response

Playbook Prompt 16. Works with [OPERATIONS.md](../OPERATIONS.md), which covers health checks,
backups and restore, and [DEPLOYMENT.md](../DEPLOYMENT.md), which covers rollback.

## Status page

**Recommendation:** a hosted uptime monitor with a public status page on its **free tier**.
Several providers offer one. **This needs your account and approval** (S-10). It costs ₹0 at
this size; check the free tier's limits before choosing.

- **Why hosted:** it must keep working when our server is down, so it cannot run on our server.
- **What it watches:**
  1. `https://<app domain>/login`: the web app answers.
  2. `https://<app domain>/health/ready`: the API and database answer. Caddy sends this one
     path straight to the API (`deploy/Caddyfile`); it returns `{"status":"ok"}` or HTTP 503.
  3. Optionally, a keyword check that the login page contains "Bloomstone".
- **How often:** every 5 minutes. Alert after 2 failures, to you by email and by the
  provider's mobile app or SMS if offered free.
- **Address:** `status.<app domain>` (a DNS CNAME), linked from the login page footer and the
  help centre.
- **Planned maintenance:** announce on the status page and to beta customers on WhatsApp
  **48 hours ahead**. Prefer 23:00–06:00 India time on a weekday; avoid Friday and Saturday
  evenings, when check-ins peak.

## Severity

| Level  | Meaning                                                        | Examples                                                                         | First response                                   | Update every | Target fix    |
| ------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------ | ------------ | ------------- |
| **P1** | Down, data at risk, or one workspace's data visible to another | Site down; database lost; cross-workspace data; double bookings created by a bug | 30 min (08:00–23:00), else next morning by 08:00 | 1 hour       | Same day      |
| **P2** | A core flow broken for some customers, with no workaround      | Cannot create bookings; iCal sync failing for everyone; sign-in broken           | 2 hours (working hours)                          | 4 hours      | 1 working day |
| **P3** | Broken with a workaround, or cosmetic                          | A report figure wrong; one CSV import edge case; a page slow                     | 1 working day                                    | When fixed   | Next release  |

During the beta, "working hours" means 09:00–19:00 India time, Monday to Saturday. The beta
agreement says so; do not promise round-the-clock cover.

## Incident procedure

1. **Detect.** Uptime alert, customer report or error log.
2. **Acknowledge.** Set the status page to _Investigating_ with one plain sentence. Message
   affected beta customers on WhatsApp. Start an incident note: time, what was seen, who is
   affected.
3. **Contain.**
   - A bad release: roll back ([DEPLOYMENT.md](../DEPLOYMENT.md#rollback)).
   - Data at risk: stop writes by stopping the API container, and **take a backup before
     anything else** ([OPERATIONS.md](../OPERATIONS.md)).
   - Cross-workspace exposure: take the app offline first, then investigate.
   - Never fix data by hand in production without a backup taken first and a written note
     of the exact statement run.
4. **Fix and verify.** Health checks green; the affected flow tested by hand; the status page
   set to _Monitoring_.
5. **Resolve.** The status page shows _Resolved_, with the duration and a one-line cause.
6. **Tell affected customers what happened**, especially for a P1 involving personal data.
   - **Personal data breach:** under the DPDP Act and Rules, the affected customers and the
     Data Protection Board must be informed within the required time.
   - **Cyber incidents:** CERT-In's directions require certain incidents to be reported within
     6 hours.
   - Confirm both obligations and their timings with your lawyer **now**, not during an
     incident ([legal/DATA_PROCESSING_CHECKLIST.md](legal/DATA_PROCESSING_CHECKLIST.md)).
7. **Review within 3 working days.** A short blameless write-up covering:
   - the timeline;
   - the cause;
   - what limited the damage;
   - actions, each with an owner and a date;
   - a test or alert that would catch it next time.
     Keep write-ups in a private folder, not in this repository if they contain customer details.

## Customer message templates

**Investigating:**

> We're looking into a problem with [Bloomstone / calendar sync / sign-in] since [time]. Your
> data is safe. We'll update you by [time].

Leave out "Your data is safe" unless you know it.

**Resolved:**

> Fixed at [time]. [One sentence: what happened and what we changed.] Down for about [N]
> minutes. Sorry for the trouble.

**If OTA calendars may have drifted** (an iCal outage):

> While calendar sync was down from [time] to [time], bookings made on other sites may not
> have blocked Bloomstone, and the other way round. Please check [units] for those dates.
> Bloomstone flags any overlaps on the Calendar page.
