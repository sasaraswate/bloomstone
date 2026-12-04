import { describe, expect, it } from 'vitest';
import { dayRole, daysIn, isDate, placement, rangeFor, rangeLabel, weekStart } from './calendar';

describe('calendar helpers', () => {
  it('computes view ranges', () => {
    expect(rangeFor('month', '2026-12-17')).toEqual({
      from: '2026-12-01',
      to: '2027-01-01',
      prev: '2026-11-01',
      next: '2027-01-01',
    });
    expect(weekStart('2026-12-06')).toBe('2026-11-30'); // Sunday → Monday before
    expect(weekStart('2026-11-30')).toBe('2026-11-30');
    expect(rangeFor('week', '2026-12-04')).toMatchObject({
      from: '2026-11-30',
      to: '2026-12-07',
      prev: '2026-11-23',
    });
    expect(rangeFor('day', '2026-12-31')).toEqual({
      from: '2026-12-31',
      to: '2027-01-01',
      prev: '2026-12-30',
      next: '2027-01-01',
    });
    expect(daysIn('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01']);
    expect(isDate('2026-02-30')).toBe(false);
    expect(rangeLabel('month', '2026-12-01', '2027-01-01')).toBe('December 2026');
  });

  it('places stays from the arrival afternoon to the departure morning', () => {
    // range 1–8 Dec (7 days → 14 half-columns, lines 1..15)
    expect(placement('2026-12-02', '2026-12-04', '2026-12-01', '2026-12-08')).toEqual({
      colStart: 4,
      colEnd: 8,
      startsBefore: false,
      endsAfter: false,
    });
    // back-to-back: the next stay starts on the line the first ends on, no overlap
    expect(placement('2026-12-04', '2026-12-05', '2026-12-01', '2026-12-08')).toMatchObject({
      colStart: 8,
      colEnd: 10,
    });
    // clipped at both edges
    expect(placement('2026-11-28', '2026-12-10', '2026-12-01', '2026-12-08')).toEqual({
      colStart: 1,
      colEnd: 15,
      startsBefore: true,
      endsAfter: true,
    });
    // departs on the first visible day: the morning half is still shown
    expect(placement('2026-11-29', '2026-12-01', '2026-12-01', '2026-12-08')).toMatchObject({
      colStart: 1,
      colEnd: 2,
    });
    expect(placement('2026-11-20', '2026-11-30', '2026-12-01', '2026-12-08')).toBeNull();
    expect(placement('2026-12-08', '2026-12-09', '2026-12-01', '2026-12-08')).toBeNull();
  });

  it('names what happens on a day', () => {
    expect(dayRole('2026-12-02', '2026-12-04', '2026-12-02')).toBe('arrives');
    expect(dayRole('2026-12-02', '2026-12-04', '2026-12-03')).toBe('stays');
    expect(dayRole('2026-12-02', '2026-12-04', '2026-12-04')).toBe('departs');
    expect(dayRole('2026-12-02', '2026-12-04', '2026-12-05')).toBeNull();
  });
});
