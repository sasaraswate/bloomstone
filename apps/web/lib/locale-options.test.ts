import { describe, expect, it } from 'vitest';
import { COUNTRIES, CURRENCIES, TIME_ZONES, timeZoneOptions } from './locale-options';

describe('form options', () => {
  it('offers Asia/Kolkata first (Intl lists it as Asia/Calcutta in some runtimes)', () => {
    expect(timeZoneOptions()[0]).toBe('Asia/Kolkata');
    expect(timeZoneOptions('Asia/Kolkata')).toEqual([...TIME_ZONES]);
  });

  it('always includes the saved value so a form never silently changes it', () => {
    expect(timeZoneOptions('America/Sao_Paulo')[0]).toBe('America/Sao_Paulo');
  });

  it('every offered zone, currency and country is valid', () => {
    for (const tz of TIME_ZONES)
      expect(() => new Intl.DateTimeFormat('en', { timeZone: tz })).not.toThrow();
    const currencies = new Set(Intl.supportedValuesOf('currency'));
    for (const c of CURRENCIES) expect(currencies.has(c), c).toBe(true);
    for (const [code] of COUNTRIES) expect(code).toMatch(/^[A-Z]{2}$/);
    expect(COUNTRIES[0][0]).toBe('IN');
  });
});
