/**
 * Calendar date maths and layout (pure, tested). Semantics match the API: a stay or block
 * covers the nights [start, end). On the timeline each day has two halves; a bar starts in
 * the afternoon half of its first day (arrival) and ends in the morning half of its end day
 * (departure), so back-to-back stays share a day without overlapping.
 */
import { addDays, nightsBetween, type BookingStatus, type PaymentStatus } from './bookings';

export type CalendarView = 'month' | 'week' | 'day';
export const CALENDAR_VIEWS: CalendarView[] = ['month', 'week', 'day'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (v: string) =>
  DATE_RE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Monday of the week containing `date`. */
export function weekStart(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, -((dow + 6) % 7));
}

/** Visible range [from, to) for a view anchored on `date`, plus the prev/next anchors. */
export function rangeFor(view: CalendarView, date: string) {
  if (view === 'day') {
    return { from: date, to: addDays(date, 1), prev: addDays(date, -1), next: addDays(date, 1) };
  }
  if (view === 'week') {
    const from = weekStart(date);
    return { from, to: addDays(from, 7), prev: addDays(from, -7), next: addDays(from, 7) };
  }
  const from = `${date.slice(0, 7)}-01`;
  const d = new Date(`${from}T00:00:00Z`);
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    .toISOString()
    .slice(0, 10);
  const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 10);
  return { from, to: next, prev, next };
}

export function daysIn(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Grid columns (1-based CSS lines, two per day) for an item covering nights [start, end)
 * inside the visible range [from, to). Returns null when it is not visible.
 */
export function placement(start: string, end: string, from: string, to: string) {
  // Visible when any night is in range, or the departure morning is on the first day.
  if (!(start < to && end >= from)) return null;
  const days = nightsBetween(from, to);
  const startsBefore = start < from;
  const endsAfter = end >= to;
  const colStart = startsBefore ? 1 : 2 * nightsBetween(from, start) + 2;
  const colEnd = endsAfter ? 2 * days + 1 : 2 * nightsBetween(from, end) + 2;
  return { colStart, colEnd, startsBefore, endsAfter };
}

/** What happens to a unit on one day: used by the day view and cell labels. */
export function dayRole(
  start: string,
  end: string,
  date: string,
): 'arrives' | 'departs' | 'stays' | null {
  if (date === start) return 'arrives';
  if (date === end) return 'departs';
  if (start < date && date < end) return 'stays';
  return null;
}

export function calendarQuery(p: Record<string, string | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) sp.set(k, v);
  const s = sp.toString();
  return s ? `?${s}` : '';
}

/** Heading for the visible range, e.g. "December 2026" or "30 Nov – 6 Dec 2026". */
export function rangeLabel(view: CalendarView, from: string, to: string): string {
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-IN', { ...o, timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  if (view === 'month') return fmt(from, { month: 'long', year: 'numeric' });
  if (view === 'day')
    return fmt(from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const last = addDays(to, -1);
  return `${fmt(from, { day: 'numeric', month: 'short' })} – ${fmt(last, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

export interface CalendarUnit {
  id: string;
  code: string;
  name: string;
  status: string;
  maxGuests: number;
  propertyId: string;
  propertyName: string;
  timeZone: string;
}
export interface CalendarBooking {
  id: string;
  reference: string;
  unitId: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  channelKey: string;
  channelName: string;
  guestName: string | null;
}
export interface CalendarBlock {
  id: string;
  unitId: string;
  blockType: 'owner' | 'maintenance' | 'hold' | 'external';
  startDate: string;
  endDate: string;
  reason: string | null;
  externalSummary: string | null;
  calendarFeedId: string | null;
}
export interface CalendarConflict {
  type: 'overlap' | 'external_overlap' | 'closed_night';
  unitId: string;
  from: string;
  to: string;
  items: { kind: 'booking' | 'block'; id: string; label: string }[];
  message: string;
}
export interface CalendarFeed {
  id: string;
  unitId: string;
  label: string;
  status: string;
  lastSuccessAt: string | null;
  lastError: string | null;
  stale: boolean;
}
export interface CalendarData {
  from: string;
  to: string;
  today: string;
  units: CalendarUnit[];
  bookings: CalendarBooking[];
  blocks: CalendarBlock[];
  closed: { unitId: string; date: string }[];
  conflicts: CalendarConflict[];
  sync: { feeds: CalendarFeed[]; stale: number; failing: number };
}

export const BLOCK_LABELS: Record<CalendarBlock['blockType'], string> = {
  owner: 'Owner stay',
  maintenance: 'Maintenance',
  hold: 'Hold',
  external: 'External calendar',
};
