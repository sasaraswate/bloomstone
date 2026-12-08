# Support workflow

Playbook Prompt 16. Who answers what, how fast, and with which tools, during the controlled
beta. One person (you) is assumed. The process should still work with two.

## Channels

| Channel                                      | Use for                                                                     | Hours (India time)                                    |
| -------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------- |
| **WhatsApp group per beta customer**         | Quick questions, urgent problems, outage messages                           | 09:00–19:00 Mon–Sat; P1 alerts any time you are awake |
| **Support email** (a mailbox on your domain) | Anything needing a record: data requests, billing, privacy, written answers | Same                                                  |
| **In-app Feedback button**                   | Ideas, problems, praise ([FEEDBACK.md](FEEDBACK.md))                        | Read daily                                            |
| **Help centre** ([help/](help/README.md))    | Self-service                                                                | Always                                                |

**Never ask for passwords, full card numbers or OTP codes, and refuse them if offered.** If a
customer sends guest data you do not need, such as a passport photo, delete it and tell them.

## Triage

1. **Read and reproduce.** Ask for the page, what they did, what they expected, and the
   **request id**. Error messages show it; every API response has an `X-Request-Id` header.
   Find it in the logs ([OPERATIONS.md](../OPERATIONS.md#monitoring)).
2. **Classify:**
   - **Severity:** P1, P2 or P3 ([STATUS_AND_INCIDENTS.md](STATUS_AND_INCIDENTS.md#severity)).
     A P1 starts the incident procedure.
   - **Type:** _bug_ (product wrong), _question_ (product right but unclear: improve the help
     article), _data_ (their data wrong: fix with them), _idea_ (backlog).
3. **Answer** within the first-response time for the severity, even if only to say "looking
   into it".
4. **Fix:**
   - **Bugs:** a test first, then the fix, through the normal pull request and CI, with a
     release note.
   - **Data problems:** fix through the app, as the customer would, wherever possible.
     **Never edit production data by hand without a backup and a written note**
     ([STATUS_AND_INCIDENTS.md](STATUS_AND_INCIDENTS.md#incident-procedure)).
5. **Close the loop:** tell the customer, add a note to their in-app feedback if it came from
   there, and update the help article if the question will come again.

## Access to customer data

- **Super-admin console (Admin):** workspaces, plans, subscriptions, feedback, beta metrics.
  It does **not** show bookings or guests.
- **Seeing a customer's bookings to debug:** ask them to share their screen, or to invite you
  to their workspace as **Read-only** for the duration and remove you afterwards. Their audit
  log records both. Do not read their data directly in the database.
- **Requests about personal data:**
  - **A guest asks a customer to erase their data:** the customer does it themselves (booking
    page → **Erase guest’s personal data**, owners and admins).
  - **A guest writes to us directly:** forward them to the customer, who is the business that
    holds the relationship ([legal/DATA_PROCESSING_CHECKLIST.md](legal/DATA_PROCESSING_CHECKLIST.md)).

## Targets (beta)

| Severity | First response           | Fix target    |
| -------- | ------------------------ | ------------- |
| P1       | 30 minutes (08:00–23:00) | Same day      |
| P2       | 2 working hours          | 1 working day |
| P3       | 1 working day            | Next release  |
| Question | 1 working day            | –             |

These are internal targets, not contractual promises; the beta agreement says "best effort".

## Weekly routine

- [ ] Monday: Admin → Feedback (new items); Admin → Beta metrics (anyone inactive for 3+ days gets a message).
- [ ] Check iCal feeds marked **Failing** across beta customers (ask them to check the link).
- [ ] Check the backup report and uptime history ([OPERATIONS.md](../OPERATIONS.md)).
- [ ] 15-minute check-in with each beta customer ([FEEDBACK.md](FEEDBACK.md)).
- [ ] Update the help centre with anything asked twice.
