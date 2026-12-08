/**
 * Product analytics allow-list (playbook Prompt 16, docs/launch/ANALYTICS.md).
 *
 * An event is recorded only when a request to one of these routes succeeds. Nothing else is
 * recorded. Properties are built from the request and response by the functions below. They
 * return only counts, booleans or short codes (a channel key, a plan code, a role). They never
 * return names, emails, phone numbers, free text, ids, IP addresses or user agents.
 * The workspace is the only identifier stored. There is no user id, so events cannot be
 * tied to a person.
 */
export type EventProps = Record<string, string | number | boolean>;

interface Ctx {
  body: unknown;
  query: Record<string, unknown>;
  result: unknown;
}

export interface EventRule {
  name: string;
  props?: (c: Ctx) => EventProps | null; // null: do not record (e.g. a preview)
}

const obj = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const code = (v: unknown): string | undefined =>
  typeof v === 'string' && /^[a-z0-9_]{1,40}$/.test(v) ? v : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
/** Drop undefined values. */
const clean = (p: Record<string, string | number | boolean | undefined>): EventProps =>
  Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as EventProps;
const isDryRun = (q: Record<string, unknown>) => q.dryRun === 'true' || q.dryRun === '1';
/** Imports: record only a real (not preview) import that succeeded. */
const imported = (c: Ctx, summaryKeys: string[]): EventProps | null => {
  const r = obj(c.result);
  if (isDryRun(c.query) || r.ok !== true) return null;
  const s = obj(r.summary);
  return clean(Object.fromEntries(summaryKeys.map((k) => [k, num(s[k])])));
};

/** `METHOD /path` as declared in the controllers (without the /api/v1 prefix) → event. */
export const PRODUCT_EVENTS: Record<string, EventRule> = {
  'POST /workspaces': { name: 'workspace.created' },
  'POST /properties': {
    name: 'property.created',
    props: (c) =>
      clean({
        units: Array.isArray(obj(c.body).units) ? (obj(c.body).units as unknown[]).length : 0,
      }),
  },
  'POST /properties/import': {
    name: 'inventory.imported',
    props: (c) => imported(c, ['propertiesCreated', 'unitsCreated']),
  },
  'POST /bookings': {
    name: 'booking.created',
    props: (c) =>
      clean({ channel: code(obj(c.result).channelKey), status: code(obj(c.result).status) }),
  },
  'POST /bookings/import': {
    name: 'bookings.imported',
    props: (c) => imported(c, ['rows', 'created', 'unchanged']),
  },
  'POST /bookings/:id/cancel': { name: 'booking.cancelled' },
  'POST /properties/sample': { name: 'sample_data.loaded', props: () => ({ kind: 'properties' }) },
  'POST /bookings/sample': { name: 'sample_data.loaded', props: () => ({ kind: 'bookings' }) },
  'POST /pricing/sample': { name: 'sample_data.loaded', props: () => ({ kind: 'pricing' }) },
  'POST /expenses/sample': { name: 'sample_data.loaded', props: () => ({ kind: 'expenses' }) },
  'POST /calendar-feeds/import': {
    name: 'ical_feed.added',
    props: () => ({ direction: 'import' }),
  },
  'POST /calendar-feeds/export': {
    name: 'ical_feed.added',
    props: () => ({ direction: 'export' }),
  },
  'POST /channels/accounts': {
    name: 'channel.added',
    props: (c) => clean({ channel: code(obj(c.body).channelKey) }),
  },
  'POST /pricing/apply': { name: 'pricing.applied' },
  'POST /market/rates/import': {
    name: 'market.rates_imported',
    props: (c) => (isDryRun(c.query) || obj(c.result).ok === false ? null : {}),
  },
  'GET /reports': { name: 'report.viewed' },
  'GET /reports/export': { name: 'report.exported' },
  'POST /invitations': {
    name: 'member.invited',
    props: (c) => clean({ role: code(obj(c.body).role) }),
  },
  'POST /billing/plan': {
    name: 'plan.changed',
    props: (c) => clean({ plan: code(obj(c.body).planCode) }),
  },
  'POST /feedback': {
    name: 'feedback.sent',
    props: (c) => clean({ kind: code(obj(c.body).kind) }),
  },
};

/** Recorded at most once a day per workspace, on its first successful request that day. */
export const ACTIVE_EVENT = 'workspace.active';
