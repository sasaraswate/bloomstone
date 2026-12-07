# Housekeeping and maintenance

Playbook Prompt 12. Code: `apps/api/src/operations/`; database trigger in migration
`0009_finance_housekeeping.sql`. Screens: **Housekeeping** (`/housekeeping`) and
**Housekeeping → Maintenance** (`/housekeeping/maintenance`).

## Checkout cleans are created from bookings

A database trigger on `bookings` (`app_booking_checkout_clean`) runs inside the same
transaction as every booking write: the API, channel imports, webhooks and the demo seed. No
code path can forget it.

| Booking becomes                      | Checkout clean                                                                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| confirmed / checked in / checked out | One task, due on the check-out date, for the booking's unit                                          |
| dates or unit changed                | A task nobody has started (to do / assigned) moves with it; started or finished tasks are left alone |
| cancelled / no-show                  | A task nobody has started is cancelled                                                               |
| confirmed again after a cancellation | The cancelled task is reopened                                                                       |
| inquiry / pending                    | No task                                                                                              |

**No duplicates:** a partial unique index allows exactly one `checkout_clean` per booking. A
check constraint requires every checkout clean to have a booking. Repeated webhooks, replayed
status writes and concurrent requests all update the same task; a second insert is refused
by the database. Stays that ended more than a day before today (history imports) get no new
task. When the migration ran, existing confirmed and checked-in stays were given their task
once.

## Task flow

`To do (pending)` → `Assigned` (when someone is chosen) → `In progress` → `Done (completed)`
→ `Inspected`. Any unfinished task can be cancelled, and a cancelled task reopened.

- Choosing a person marks a to-do task as assigned. Clearing the person puts it back to to-do.
- **Inspection** (and undoing one) is for owners, admins and managers. Done tasks stay on the
  default list until they are inspected.
- A checkout clean's due date follows the booking. Change the booking, not the task.
- The list shows the booking, the guest, and the **next arrival** on the unit. A clean whose
  next guest arrives the same day is flagged "Guest arrives same day".
- Unfinished tasks from earlier days appear under **Overdue**.
- **Manual tasks:** deep clean, inspection, other, with a unit, due date, notes and optional
  assignee.

## Maintenance requests

Each request has a property, an optional unit, a title, details, a priority
(low / medium / high / urgent), a due date and an assignee. Its status runs
`Open` → `In progress` → `Resolved`, or `Cancelled`; resolved and cancelled requests can be
reopened. Requests are sorted most urgent first. To stop a unit being booked during a repair,
add a maintenance block in the Calendar; requests do not block inventory by themselves.

## Permissions

Everyone in the workspace can view. Owners, admins, managers and operations staff
(`operations.write`) can create, assign and update. Only people with `operations.write` can
be assigned.

## API

| Method     | Path                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------ |
| GET        | `/api/v1/housekeeping/tasks?from&to[&status=open\|all\|<status>][&assignee=me\|none\|<id>][&propertyId][&overdue]` |
| POST       | `/api/v1/housekeeping/tasks`: manual task                                                                          |
| PATCH      | `/api/v1/housekeeping/tasks/:id`: notes, due date (manual tasks only), assignee                                    |
| POST       | `/api/v1/housekeeping/tasks/:id/status`                                                                            |
| GET / POST | `/api/v1/maintenance`                                                                                              |
| PATCH      | `/api/v1/maintenance/:id`: fields and status                                                                       |

Every change is written to the audit log.
