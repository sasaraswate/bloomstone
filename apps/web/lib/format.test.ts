import { describe, expect, it } from 'vitest';
import { formatDate, formatInr } from './format';

describe('formatInr', () => {
  it('uses Indian digit grouping (lakh/crore)', () => {
    expect(formatInr('1234567.50')).toBe('₹12,34,567.50');
  });

  it('does not lose precision on large values', () => {
    expect(formatInr('90071992547409.99')).toBe('₹9,00,71,99,25,47,409.99');
  });

  it('rejects non-decimal input', () => {
    expect(() => formatInr('12.345')).toThrow();
    expect(() => formatInr('abc')).toThrow();
  });
});

describe('formatDate', () => {
  it('formats in the given time zone (late UTC evening is the next day in India)', () => {
    expect(formatDate('2026-12-03T20:00:00Z')).toBe('4 Dec 2026');
    expect(formatDate('2026-12-03T20:00:00Z', 'UTC')).toBe('3 Dec 2026');
    expect(formatDate('not a date')).toBe('—');
  });
});
