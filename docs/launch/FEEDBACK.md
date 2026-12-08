# Customer feedback

Playbook Prompt 16.

## In the app

Every signed-in user has a **Feedback** button in the header.

- **What they send:** a type (problem, idea, question, praise), an optional 1–5 rating and a message of up to 2,000 characters.
- **What is attached automatically:** the page path only, with no query string. The form asks people not to include guest names, phone numbers or payment details.
- **Who sees it:**
  - Owners and admins see their workspace's feedback, with the team's reply, under **Settings → Feedback sent**.
  - The Bloomstone team sees all feedback under **Admin → Feedback**. It moves each item through _New → Reviewed → Closed_ and can add a note, which the customer's owners and admins see.
- **Read-only workspaces** can still send feedback.

**API:**

| Route                                                                     | Who               |
| ------------------------------------------------------------------------- | ----------------- |
| `POST /api/v1/feedback`                                                   | Any member        |
| `GET /api/v1/feedback`                                                    | Owners and admins |
| `GET /api/v1/platform/feedback` and `PATCH /api/v1/platform/feedback/:id` | Super-admins      |

**Data:** table `feedback` (migration 0012), with row-level security per workspace. Retention:
deleted with the workspace's data on termination ([legal/DATA_PROCESSING_CHECKLIST.md](legal/DATA_PROCESSING_CHECKLIST.md)).

## Outside the app (beta)

| When     | What                                                                                                      | Record in                                        |
| -------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Weekly   | 15-minute check-in: what worked, what was annoying, anything done outside Bloomstone that should be in it | A row per customer per week in your beta tracker |
| Day 25   | 30-minute interview (questions below)                                                                     | Interview notes                                  |
| Any time | WhatsApp or email support threads ([SUPPORT.md](SUPPORT.md)) tagged _bug_, _idea_ or _question_           | Same tracker                                     |

**Day-25 interview questions:**

1. What did you stop doing (spreadsheet, WhatsApp group, extranet checks) because of Bloomstone?
2. Did Bloomstone prevent or catch a double booking? Did one get through?
3. Which screen do you open first every day? Which one never?
4. Did you use the price suggestions? Why or why not?
5. If Bloomstone disappeared tomorrow, how disappointed would you be: very, somewhat or not?
6. What is missing that would make you recommend it to another operator?
7. Pricing: "Would you pay ₹A / ₹B / ₹C per month for your plan?" Ask about each figure in turn, and do not suggest an answer.

## Triage

Weekly, in **Admin → Feedback**:

- **Problems:** reproduce, then follow the [support workflow](SUPPORT.md). A problem affecting data or bookings is a P1 or P2 incident ([STATUS_AND_INCIDENTS.md](STATUS_AND_INCIDENTS.md)).
- **Ideas:** add to the [launch backlog](LAUNCH_PLAN.md#6-launch-backlog), counting how many customers asked.
- **Close the loop:** add a note when something ships, so the customer sees it in Settings.
