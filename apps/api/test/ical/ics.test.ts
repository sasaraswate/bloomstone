import { describe, expect, it } from 'vitest';
import { buildIcs, durationDays, IcsParseError, parseIcs, unfold } from '../../src/ical/ics.js';
import { day, fixture, TZ } from './fixtures.js';

describe('iCalendar parser', () => {
  it('reads an Airbnb-style feed: all-day dates, exclusive DTEND, folded lines', () => {
    const { events, skipped } = parseIcs(fixture('airbnb.ics'), TZ);
    expect(skipped).toEqual([]);
    expect(events).toEqual([
      {
        uid: '1418fb94e984-a1@airbnb.fixture',
        startDate: day(5),
        endDate: day(8),
        summary: 'Reserved',
        cancelled: false,
      },
      {
        uid: '1418fb94e984-a2@airbnb.fixture',
        startDate: day(10),
        endDate: day(12),
        summary: 'Airbnb (Not available)',
        cancelled: false,
      },
      {
        uid: '1418fb94e984-past@airbnb.fixture',
        startDate: day(-5),
        endDate: day(-2),
        summary: 'Reserved',
        cancelled: false,
      },
    ]);
  });

  it('reads timed events in the property time zone, durations, cancellations and skips what it cannot use', () => {
    const { events, skipped } = parseIcs(fixture('booking.ics'), TZ);
    const byUid = Object.fromEntries(events.map((e) => [e.uid, e]));
    // 14:00 → 11:00 two days later, local time: nights [D+20, D+22)
    expect(byUid['bdc-timed-1']).toMatchObject({
      startDate: day(20),
      endDate: day(22),
      summary: 'CLOSED - Not available',
    });
    // 20:00Z = 01:30 IST next day; 05:30Z = 11:00 IST: one night [D+30, D+31)
    expect(byUid['bdc-utc-2']).toMatchObject({
      startDate: day(30),
      endDate: day(31),
      summary: 'Blocked, owner',
    });
    expect(byUid['bdc-duration-3']).toMatchObject({ startDate: day(40), endDate: day(43) });
    // All-day event without DTEND lasts one day.
    expect(byUid['bdc-oneday-4']).toMatchObject({ startDate: day(45), endDate: day(46) });
    expect(byUid['bdc-cancelled-5']).toMatchObject({ cancelled: true });
    expect(skipped).toEqual([
      { uid: 'bdc-repeat-6', reason: 'repeating events are not supported' },
      { uid: null, reason: 'missing UID' },
    ]);
  });

  it('the same instant lands on a different local date in another property time zone', () => {
    const { events } = parseIcs(fixture('booking.ics'), 'Europe/London');
    const e = events.find((x) => x.uid === 'bdc-utc-2')!;
    // 20:00Z and 05:30Z in London: nights [D+29, D+31)
    expect(e).toMatchObject({ startDate: day(29), endDate: day(31) });
  });

  it('treats METHOD:CANCEL as cancelling every event', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'METHOD:CANCEL',
      'BEGIN:VEVENT',
      'UID:x',
      'DTSTART;VALUE=DATE:20270101',
      'DTEND;VALUE=DATE:20270103',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\n');
    expect(parseIcs(ics, TZ).events[0]!.cancelled).toBe(true);
  });

  it('refuses something that is not an iCalendar (so existing blocks are kept)', () => {
    expect(() => parseIcs(fixture('login-page.html'), TZ)).toThrow(IcsParseError);
    expect(() => parseIcs('', TZ)).toThrow(IcsParseError);
    expect(() => parseIcs('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n', TZ)).toThrow(/incomplete/);
  });

  it('rejects impossible dates and events that end before they start', () => {
    const ics = (s: string, e: string) =>
      `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:u\nDTSTART;VALUE=DATE:${s}\nDTEND;VALUE=DATE:${e}\nEND:VEVENT\nEND:VCALENDAR`;
    expect(parseIcs(ics('20270231', '20270302'), TZ).skipped[0]!.reason).toBe('invalid DTSTART');
    expect(parseIcs(ics('20270305', '20270302'), TZ).skipped[0]!.reason).toBe(
      'ends before it starts',
    );
    expect(parseIcs(ics('20270305', '20270305'), TZ).skipped[0]!.reason).toBe(
      'ends before it starts',
    );
  });

  it('unfolds lines and parses durations', () => {
    expect(unfold('A:1\r\n 2\r\n\t3\r\nB:4')).toEqual(['A:123', 'B:4']);
    expect(durationDays('P2W')).toBe(14);
    expect(durationDays('PT36H')).toBe(2);
    expect(durationDays('P')).toBeNull();
  });
});

describe('iCalendar writer', () => {
  const ics = buildIcs(
    'G-102 availability',
    [
      {
        uid: 'stay-1@bloomstone',
        startDate: '2027-01-10',
        endDate: '2027-01-12',
        summary: 'Not available',
      },
    ],
    new Date('2026-12-07T10:00:00Z'),
  );

  it('writes all-day events with an exclusive DTEND and CRLF line endings', () => {
    expect(ics).toContain('DTSTART;VALUE=DATE:20270110\r\nDTEND;VALUE=DATE:20270112\r\n');
    expect(ics).toContain('UID:stay-1@bloomstone');
    expect(ics).toContain('DTSTAMP:20261207T100000Z');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  });

  it('round-trips through the parser', () => {
    expect(parseIcs(ics, TZ).events).toEqual([
      {
        uid: 'stay-1@bloomstone',
        startDate: '2027-01-10',
        endDate: '2027-01-12',
        summary: 'Not available',
        cancelled: false,
      },
    ]);
  });

  it('folds long lines and escapes text', () => {
    const long = buildIcs('x'.repeat(200) + ', ;', []);
    expect(long.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(unfold(long).find((l) => l.startsWith('X-WR-CALNAME'))).toBe(
      `X-WR-CALNAME:${'x'.repeat(200)}` + String.raw`\, \;`,
    );
  });
});
