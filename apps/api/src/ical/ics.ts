/**
 * Minimal iCalendar (RFC 5545) reader and writer for availability feeds. Written in-house
 * (no dependency): OTA feeds use a small subset — VEVENT with UID, DTSTART, DTEND or
 * DURATION, SUMMARY and sometimes STATUS — and we only need dates.
 *
 * Date semantics (docs/CALENDAR.md): an event becomes the nights [startDate, endDate) in the
 * property's local time zone. All-day values (VALUE=DATE) are used as-is; DTEND is exclusive.
 * Date-times are converted to the property's local date.
 */

export interface IcsEvent {
  uid: string;
  startDate: string;
  endDate: string;
  summary: string | null;
  cancelled: boolean;
}

export interface ParseResult {
  events: IcsEvent[];
  /** Events we could not use, with a short reason (no event content). */
  skipped: { uid: string | null; reason: string }[];
}

export class IcsParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IcsParseError';
  }
}

export const MAX_EVENTS = 5000;
const MAX_UID = 255;
const MAX_SUMMARY = 120;

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

/** Undo RFC 5545 line folding (CRLF or LF followed by a space or tab). */
export function unfold(text: string): string[] {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n|\r/g, '\n')
    .replace(/\n[ \t]/g, '')
    .split('\n');
}

function parseLine(line: string): Prop | null {
  // NAME;PARAM=VALUE;PARAM="quoted:value":VALUE — the first colon outside quotes ends params.
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon <= 0) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts = head.match(/(?:[^;"]|"[^"]*")+/g) ?? [];
  const name = (parts.shift() ?? '').toUpperCase();
  const params: Record<string, string> = {};
  for (const p of parts) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name, params, value };
}

function unescapeText(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? ' ' : c));
}

const pad = (n: number) => String(n).padStart(2, '0');
const DATE_RE = /^(\d{4})(\d{2})(\d{2})$/;
const DATETIME_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/;

function validDate(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Calendar date of an instant in a time zone. */
export function localDateOf(instantMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(instantMs));
}

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** UTC instant of a wall-clock time in `timeZone` (two-pass offset correction). */
function zonedToInstant(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
  timeZone: string,
) {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  const offsetAt = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(new Date(ms));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    return (
      Date.UTC(
        get('year'),
        get('month') - 1,
        get('day'),
        get('hour'),
        get('minute'),
        get('second'),
      ) - ms
    );
  };
  let guess = asUtc - offsetAt(asUtc);
  guess = asUtc - offsetAt(guess);
  return guess;
}

/**
 * Convert a DTSTART/DTEND property to a local date in `propertyTz`.
 * Returns `{ date, allDay }` or null when the value is not a valid date.
 */
export function toLocalDate(
  prop: Prop,
  propertyTz: string,
): { date: string; allDay: boolean; midnight: boolean } | null {
  const v = prop.value.trim();
  const isDateValue = prop.params.VALUE?.toUpperCase() === 'DATE' || DATE_RE.test(v);
  if (isDateValue) {
    const m = DATE_RE.exec(v);
    if (!m) return null;
    const date = validDate(Number(m[1]), Number(m[2]), Number(m[3]));
    return date ? { date, allDay: true, midnight: true } : null;
  }
  const m = DATETIME_RE.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (!validDate(y, mo, d) || h > 23 || mi > 59 || s > 60) return null;
  let instant: number;
  if (m[7] === 'Z') instant = Date.UTC(y, mo - 1, d, h, mi, s);
  else {
    const tz = prop.params.TZID && isTimeZone(prop.params.TZID) ? prop.params.TZID : propertyTz;
    instant = zonedToInstant(y, mo, d, h, mi, s, tz);
  }
  const date = localDateOf(instant, propertyTz);
  // "Midnight" in property time means the night before has ended exactly at the date.
  const localTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: propertyTz,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(instant));
  return { date, allDay: false, midnight: localTime === '00:00:00' };
}

export function addDaysIso(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Days in an RFC 5545 duration (P1D, P2W, PT36H rounded up to whole days); null if invalid. */
export function durationDays(v: string): number | null {
  const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m || v.trim() === 'P' || v.trim() === 'PT') return null;
  const [w, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0)) as number[];
  const seconds = ((w! * 7 + d!) * 24 + h!) * 3600 + mi! * 60 + s!;
  return Math.ceil(seconds / 86_400);
}

/**
 * Parse an ICS document into per-night events in the property's time zone.
 * Throws IcsParseError when the text is not an iCalendar at all (e.g. an HTML login page),
 * so a broken download never removes existing blocks.
 */
export function parseIcs(text: string, propertyTz: string): ParseResult {
  const lines = unfold(text);
  const first = lines.find((l) => l.trim() !== '');
  if (!first || first.trim().toUpperCase() !== 'BEGIN:VCALENDAR') {
    throw new IcsParseError(
      'The response is not an iCalendar file (it does not start with BEGIN:VCALENDAR).',
    );
  }
  if (!lines.some((l) => l.trim().toUpperCase() === 'END:VCALENDAR')) {
    throw new IcsParseError('The iCalendar file is incomplete (no END:VCALENDAR).');
  }

  const events: IcsEvent[] = [];
  const skipped: ParseResult['skipped'] = [];
  let calendarCancel = false;
  let cur: Prop[] | null = null;
  let depth = 0; // nested components inside a VEVENT (VALARM) are ignored

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (cur === null) {
      if (upper === 'BEGIN:VEVENT') {
        cur = [];
        depth = 0;
      } else if (upper === 'METHOD:CANCEL') calendarCancel = true;
      continue;
    }
    if (upper.startsWith('BEGIN:')) {
      depth++;
      continue;
    }
    if (upper.startsWith('END:')) {
      if (depth > 0) {
        depth--;
        continue;
      }
      if (upper === 'END:VEVENT') {
        if (events.length + skipped.length >= MAX_EVENTS) {
          throw new IcsParseError(`The calendar has more than ${MAX_EVENTS} events.`);
        }
        const r = toEvent(cur, propertyTz, calendarCancel);
        if ('reason' in r) skipped.push(r);
        else events.push(r);
        cur = null;
      }
      continue;
    }
    if (depth > 0) continue;
    const p = parseLine(line);
    if (p) cur.push(p);
  }
  return { events, skipped };
}

function toEvent(
  props: Prop[],
  propertyTz: string,
  calendarCancel: boolean,
): IcsEvent | { uid: string | null; reason: string } {
  const get = (n: string) => props.find((p) => p.name === n);
  const rawUid = get('UID')?.value.trim() ?? '';
  const uid = rawUid ? rawUid.slice(0, MAX_UID) : null;
  if (!uid) return { uid: null, reason: 'missing UID' };
  if (get('RRULE')) return { uid, reason: 'repeating events are not supported' };
  const dtStart = get('DTSTART');
  if (!dtStart) return { uid, reason: 'missing DTSTART' };
  const start = toLocalDate(dtStart, propertyTz);
  if (!start) return { uid, reason: 'invalid DTSTART' };

  let endDate: string;
  const dtEnd = get('DTEND');
  const duration = get('DURATION');
  if (dtEnd) {
    const end = toLocalDate(dtEnd, propertyTz);
    if (!end) return { uid, reason: 'invalid DTEND' };
    endDate = end.date;
    // A timed event ending after midnight still blocks the night it ends in only if it
    // started earlier; same-day timed events block that one night.
    if (!end.allDay && !end.midnight && endDate === start.date) endDate = addDaysIso(start.date, 1);
  } else if (duration) {
    const days = durationDays(duration.value);
    if (days === null) return { uid, reason: 'invalid DURATION' };
    endDate = addDaysIso(start.date, Math.max(1, days));
  } else {
    // RFC 5545: an all-day event without DTEND lasts one day.
    endDate = addDaysIso(start.date, 1);
  }
  if (endDate <= start.date) return { uid, reason: 'ends before it starts' };

  const status = get('STATUS')?.value.trim().toUpperCase();
  const summaryRaw = get('SUMMARY')?.value;
  const summary = summaryRaw ? unescapeText(summaryRaw).trim().slice(0, MAX_SUMMARY) || null : null;
  return {
    uid,
    startDate: start.date,
    endDate,
    summary,
    cancelled: calendarCancel || status === 'CANCELLED',
  };
}

// ---------------------------------------------------------------- writer

export interface ExportEvent {
  uid: string;
  startDate: string;
  endDate: string;
  summary: string;
  lastModified?: Date | null;
}

const icsDate = (d: string) => d.replaceAll('-', '');
const icsStamp = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

function escapeText(v: string): string {
  return v.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');
}

/** Fold a content line at 75 octets (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let chunk = '';
  let size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (size + n > (out.length === 0 ? 75 : 74)) {
      out.push(chunk);
      chunk = '';
      size = 0;
    }
    chunk += ch;
    size += n;
  }
  out.push(chunk);
  return out.join('\r\n ');
}

/** Availability feed: all-day events with exclusive DTEND and no personal data. */
export function buildIcs(calendarName: string, events: ExportEvent[], now = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Bloomstone//Availability//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(calendarName)}`,
  ];
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${icsStamp(now)}`,
      `DTSTART;VALUE=DATE:${icsDate(e.startDate)}`,
      `DTEND;VALUE=DATE:${icsDate(e.endDate)}`,
      `SUMMARY:${escapeText(e.summary)}`,
      'TRANSP:OPAQUE',
      'STATUS:CONFIRMED',
    );
    if (e.lastModified) lines.push(`LAST-MODIFIED:${icsStamp(e.lastModified)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
