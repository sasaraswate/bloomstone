import { describe, expect, it } from 'vitest';
import {
  cleanPublicUrl,
  isCurrency,
  isIsoDate,
  parseCapturedAt,
  parseCompetitorCsv,
} from '../../src/market/competitor-csv.js';
import {
  checkObservation,
  MARKET_PROVIDERS,
  ProvenanceError,
  type MarketDataProvider,
  type MarketObservation,
} from '../../src/market/providers/provider.js';

const opts = {
  today: '2026-12-07',
  timeZone: 'Asia/Kolkata',
  now: new Date('2026-12-07T12:00:00Z'),
};
const HEADER = 'competitor_name,city,stay_date,nightly_rate,currency,min_stay,captured_at,source';

describe('competitor rates CSV', () => {
  it('parses a full row with provenance', () => {
    const r = parseCompetitorCsv(
      `${HEADER},locality,property_type,bedrooms,public_url,extra\n` +
        'Sea Shell,Goa,2027-01-15,"₹4,500",inr,2,2026-12-02T10:30,Checked listing by hand,Candolim,Homestay,1,https://example.com/l/1,x\n',
      opts,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ignoredColumns).toEqual(['extra']);
    expect(r.rows[0]).toEqual({
      row: 2,
      name: 'Sea Shell',
      city: 'Goa',
      stayDate: '2027-01-15',
      nightlyRate: '4500.00',
      currency: 'INR',
      minStay: 2,
      capturedAt: new Date('2026-12-02T05:00:00.000Z'), // 10:30 IST
      source: 'Checked listing by hand',
      locality: 'Candolim',
      propertyType: 'homestay',
      bedrooms: 1,
      publicUrl: 'https://example.com/l/1',
    });
  });

  it('defaults currency, capture time and source', () => {
    const r = parseCompetitorCsv(
      'competitor_name,city,stay_date,nightly_rate\nA,Goa,2027-01-01,4000\n',
      opts,
    );
    expect(r.ok && r.rows[0]).toMatchObject({
      currency: 'INR',
      capturedAt: opts.now,
      source: 'CSV import',
      minStay: null,
    });
  });

  it('reports every bad cell (dates, currency, future capture, limits) and saves nothing', () => {
    const r = parseCompetitorCsv(
      `${HEADER},public_url\n` +
        ',Goa,2027-02-30,0,XYZ,0,2027-01-01,ok,ftp://x\n' +
        'B,Goa,2030-01-01,100,INR,,2026-12-01,ok,\n' +
        'C,Goa,2025-01-01,100,INR,,not a date,ok,\n',
      opts,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.map((i) => `${i.row}:${i.column}`)).toEqual([
      '2:competitor_name',
      '2:stay_date',
      '2:nightly_rate',
      '2:currency',
      '2:captured_at',
      '2:min_stay',
      '2:public_url',
      '3:stay_date',
      '4:stay_date',
      '4:captured_at',
    ]);
  });

  it('flags duplicate rows within the file and missing or repeated columns', () => {
    const dup = parseCompetitorCsv(
      'competitor_name,city,stay_date,nightly_rate,captured_at\nA,Goa,2027-01-01,1,2026-12-01\na,GOA,2027-01-01,2,2026-12-01\n',
      opts,
    );
    expect(!dup.ok && dup.issues[0]!.message).toBe(
      'same listing, night, capture time and source as row 2',
    );
    const cols = parseCompetitorCsv(
      'competitor_name,city,city,stay_date\nA,B,C,2027-01-01\n',
      opts,
    );
    expect(!cols.ok && cols.issues.map((i) => `${i.column}: ${i.message}`)).toEqual([
      'nightly_rate: missing column',
      'city: column appears twice',
    ]);
  });

  it('validates helpers', () => {
    expect(isIsoDate('2027-13-01')).toBe(false);
    expect(isIsoDate('2027-02-29')).toBe(false);
    expect(isIsoDate('2028-02-29')).toBe(true);
    expect(isCurrency('INR')).toBe(true);
    expect(isCurrency('ABC')).toBe(false);
    expect(cleanPublicUrl('https://user:pw@example.com')).toBeNull();
    expect(cleanPublicUrl('javascript:alert(1)')).toBeNull();
    expect(parseCapturedAt('2026-12-01T08:00Z', 'Asia/Kolkata')?.toISOString()).toBe(
      '2026-12-01T08:00:00.000Z',
    );
    expect(parseCapturedAt('2026-12-01', 'Asia/Kolkata')?.toISOString()).toBe(
      '2026-11-30T18:30:00.000Z',
    );
    expect(parseCapturedAt('2026-12-01T25:00', 'Asia/Kolkata')).toBeNull();
  });
});

describe('market data provider contract', () => {
  // A test double only: no real provider is implemented or contacted.
  const fake: MarketDataProvider = {
    key: 'fake',
    name: 'Fake provider',
    documentationUrl: 'https://example.com/docs',
    metrics: ['adr'],
    fetchMetrics: async () => [],
  };
  const obs = (over: Partial<MarketObservation> = {}): MarketObservation => ({
    marketKey: 'goa',
    metric: 'adr',
    periodDate: '2026-12-01',
    value: '5123.50',
    currency: 'INR',
    fetchedAt: new Date(),
    provenance: {
      provider: 'fake',
      endpoint: '/v1/adr',
      licence: 'contract-123',
      retrievedAt: new Date().toISOString(),
    },
    ...over,
  });

  it('has no provider registered (none has authorised access)', () => {
    expect(MARKET_PROVIDERS).toHaveLength(0);
  });

  it('accepts reported values with full provenance only', () => {
    expect(() => checkObservation(obs(), fake)).not.toThrow();
    const p = obs().provenance;
    expect(() => checkObservation(obs({ provenance: { ...p, licence: '' } }), fake)).toThrow(
      ProvenanceError,
    );
    expect(() => checkObservation(obs({ provenance: { ...p, provider: 'other' } }), fake)).toThrow(
      /name the provider/,
    );
    expect(() => checkObservation(obs({ metric: 'occupancy_rate' }), fake)).toThrow(/not offered/);
    expect(() => checkObservation(obs({ value: 'about 60%' }), fake)).toThrow(/reported decimal/);
  });
});
