import { describe, expect, it } from 'vitest';
import { addDays, isDate, periodLabel, presetRange, reportQuery } from './reports';

describe('report periods', () => {
  it('works out preset ranges from today, inclusive', () => {
    expect(presetRange('this-month', '2026-02-14')).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(presetRange('this-month', '2028-02-29')).toEqual({
      from: '2028-02-01',
      to: '2028-02-29',
    });
    expect(presetRange('last-month', '2026-01-10')).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
    expect(presetRange('last-30', '2026-03-01')).toEqual({ from: '2026-01-31', to: '2026-03-01' });
    expect(presetRange('next-30', '2026-12-07')).toEqual({ from: '2026-12-07', to: '2027-01-05' });
    expect(presetRange('this-year', '2026-12-07')).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
    });
  });

  it('accepts only real dates and labels periods', () => {
    expect(isDate('2026-02-29')).toBe(false);
    expect(isDate('2028-02-29')).toBe(true);
    expect(isDate('2026-13-01')).toBe(false);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(periodLabel('2026-12')).toBe('Dec 2026');
    expect(periodLabel('2026-12-07')).toBe('7 Dec');
    expect(reportQuery({ from: '2026-01-01', propertyId: '', groupBy: 'day' })).toBe(
      '?from=2026-01-01&groupBy=day',
    );
    expect(reportQuery({})).toBe('');
  });
});
