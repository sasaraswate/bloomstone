# Product analytics

Playbook Prompt 16: "product analytics events that avoid unnecessary personal data".

## Design

- **First-party, server-side only.** Events are written to our own database, in the table
  `product_events` (migration 0012), when an API request succeeds.
  - No tracking script, no cookies, no browser fingerprinting, no third-party analytics service.
  - Cost: ₹0.
- **Allow-list.** Only the routes in `apps/api/src/analytics/events.ts` produce events, and each
  rule decides exactly which properties are kept. Anything not listed is not recorded.
- **What is never stored:**
  - user ids, names, emails or phone numbers;
  - IP addresses or user agents;
  - guest data, free text, record ids or URLs with query strings.
    The workspace is the only identifier. The table has five columns: `id`, `tenant_id`, `name`, `props`, `occurred_at`.
- **Properties are small:** counts, booleans or short codes (a channel key, a plan code, a role). The
  database refuses property sets over 1 KB and event names outside `area.action` form.
- **Append-only.** An update is refused by a trigger.
- **Retention:** 395 days (about 13 months), deleted by a daily job (`BetaService.purgeOldEvents`).
- **Off switch:** set `PRODUCT_ANALYTICS_ENABLED=false` to record nothing.
- **Never in the way.** Recording happens after the response and never fails a request. A
  failure is logged as a warning.
- **Isolation:** the table has row-level security per workspace. The Bloomstone team reads it
  through the platform role, for beta metrics.
- **Tests:** `apps/api/test/feedback/feedback.test.ts` checks the following:
  - the expected events appear;
  - a preview import records nothing;
  - `workspace.active` is recorded once a day;
  - no guest name, email, phone or property name appears in any event;
  - the column list is exactly these five;
  - the off switch works;
  - retention deletes only old events.

## Events

| Event                   | When (successful request)                                 | Properties                          |
| ----------------------- | --------------------------------------------------------- | ----------------------------------- |
| `workspace.active`      | First request of the day (per API process) in a workspace | –                                   |
| `workspace.created`     | Workspace created                                         | –                                   |
| `property.created`      | Property added in the app                                 | `units` (count)                     |
| `inventory.imported`    | Inventory CSV imported (not a preview)                    | `propertiesCreated`, `unitsCreated` |
| `booking.created`       | Booking created                                           | `channel` (e.g. `airbnb`), `status` |
| `bookings.imported`     | Booking CSV imported (not a preview)                      | `rows`, `created`, `unchanged`      |
| `booking.cancelled`     | Booking cancelled                                         | –                                   |
| `sample_data.loaded`    | Sample inventory, bookings, rules or expenses             | `kind`                              |
| `ical_feed.added`       | iCal import or export link added                          | `direction`                         |
| `channel.added`         | Channel connection added                                  | `channel`                           |
| `pricing.applied`       | Prices approved or set                                    | –                                   |
| `market.rates_imported` | Competitor rates imported (not a preview)                 | –                                   |
| `report.viewed`         | Reports opened                                            | –                                   |
| `report.exported`       | Report CSV downloaded                                     | –                                   |
| `member.invited`        | Team member invited                                       | `role`                              |
| `plan.changed`          | Plan switched during the trial                            | `plan`                              |
| `feedback.sent`         | Feedback sent                                             | `kind`                              |

To add an event, add one line to the allow-list with its property function, add it here,
and extend the test.

## Privacy note

Events describe how a **workspace** (a business) uses the product. They hold no personal
data about guests or team members. The privacy policy draft still mentions them
([legal/PRIVACY_POLICY_DRAFT.md](legal/PRIVACY_POLICY_DRAFT.md)), as good practice.
