# Data processing checklist (for you and your lawyer)

> Not legal advice. A working list of what to confirm and document before **real guest data**
> is stored in production. Linked findings are in [SECURITY.md](../../SECURITY.md).

## Roles

| Data                                    | Bloomstone is                         | Customer is    |
| --------------------------------------- | ------------------------------------- | -------------- |
| Guest data (names, contacts, bookings)  | Data Processor                        | Data Fiduciary |
| Users' account data                     | Data Fiduciary                        | –              |
| Product usage events (no personal data) | Not personal data (lawyer to confirm) | –              |

## Before the first external customer

- [ ] **Data processing terms** (a schedule to the Terms of Service) covering:
  - [ ] processing only on the customer's instructions, for providing the Service;
  - [ ] confidentiality of our staff;
  - [ ] security measures (list below);
  - [ ] sub-processors listed, with notice of changes;
  - [ ] help with guests' rights requests (the erase function exists; access and correction are through the customer's own screens and exports);
  - [ ] breach notification to the customer **without undue delay**, with the period agreed with the lawyer, so the customer can meet its own duty to the Board and to guests;
  - [ ] deletion or return of data at the end, and the retention period after termination (draft says [90] days);
  - [ ] audits: information on request, rather than on-site audits, at this size.
- [ ] **DPDP Rules 2025:** the lawyer confirms the obligations and their **phased start dates**
      for a Data Processor and a Data Fiduciary of our size. These cover notices, consent,
      breach reporting, retention and grievance timelines.
- [ ] **CERT-In directions (2022):**
  - confirm whether they apply;
  - if so, report the listed cyber incidents within **6 hours**;
  - keep **ICT system logs for 180 days**, in India.
  - **Gap:** production log rotation keeps 5 × 20 MB per service ([OPERATIONS.md](../../OPERATIONS.md)), which may be well short of 180 days. Plan: ship logs to retained storage. That is a cost decision.
- [ ] **Grievance officer** named and published.
- [ ] **Data location:**
  - choose an India region for hosting and backups;
  - record any data that leaves India (for example an email provider's servers) and check it is permitted.
- [ ] **Sub-processor list** filled in once the providers are chosen (privacy policy table).
- [ ] **Retention decisions** ([DATABASE.md §5](../../DATABASE.md#5-deletion-soft-deletion-and-retention)):
  - [ ] guest data: anonymise automatically N months after checkout? (DECISION; not built yet)
  - [ ] logs, sync logs and webhook payloads: 90 days is proposed, but see the CERT-In point above (S-15)
  - [ ] audit and financial history: 8 years is proposed (Indian accounting records); lawyer to confirm
  - [ ] product events: 395 days (built)
  - [ ] a terminated workspace's data: [90] days, then deleted (process to be built: backlog)
- [ ] **Breach procedure** rehearsed once ([STATUS_AND_INCIDENTS.md](../STATUS_AND_INCIDENTS.md)).

## Security measures in place (for the data processing terms)

- Row-level security in PostgreSQL isolates each workspace's data. It is tested on every table.
- TLS everywhere (Caddy, HSTS).
- Passwords are hashed.
- Third-party credentials and SMTP passwords are encrypted at rest with AES-256-GCM.
- Roles with least privilege, plus separate database roles for the app, authentication and
  platform administration.
- Rate limiting; security headers; same-site cookies; cross-site request checks.
- An audit log of changes that holds no guest personal data.
- Guest erasure on request.
- Daily backups with checked restores. **Off-site copy: not yet (S-09).**
- Dependency audit and licence check in CI.

## Known gaps to close or accept in writing

| Gap                                    | Reference   |
| -------------------------------------- | ----------- |
| Off-site backups                       | S-09 (High) |
| Uptime alerting                        | S-10        |
| Log retention, purges and CERT-In logs | S-15, above |
| Automatic guest data anonymisation     | DATABASE §5 |
| Deleting a terminated workspace's data | Backlog     |
