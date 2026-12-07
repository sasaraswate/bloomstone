import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../src/common/csv.js';
import { sampleCalendar } from '../../src/pricing/sample-calendar.js';
import { zonedMidnight } from '../../src/pricing/pricing.service.js';

describe('sample 90-day calendar', () => {
  it('is deterministic, complete and stays within the unit min/max', () => {
    const a = sampleCalendar('2026-12-07');
    expect(sampleCalendar('2026-12-07')).toBe(a);
    const rows = parseCsv(a)
      .slice(1)
      .filter((r) => r.length > 1);
    expect(rows).toHaveLength(90);
    for (const r of rows) {
      const p = Number(r[2]);
      expect(p).toBeGreaterThanOrEqual(3000);
      expect(p).toBeLessThanOrEqual(9000);
      expect(p % 50).toBe(0);
      expect(r[8]).toMatch(/^Base ₹4,000/);
    }
    const fri = rows.find((r) => r[0] === '2026-12-18')!;
    expect(fri[4]).toBe('2'); // weekend minimum stay
    expect(fri[8]).toContain('Weekend nights');
  });
});

describe('override expiry', () => {
  it('ends at local midnight after the last night', () => {
    expect(zonedMidnight('2026-12-08', 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-07T18:30:00.000Z',
    );
    expect(zonedMidnight('2026-07-01', 'Europe/London').toISOString()).toBe(
      '2026-06-30T23:00:00.000Z',
    );
  });
});
