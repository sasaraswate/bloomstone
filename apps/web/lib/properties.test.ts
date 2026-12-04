import { describe, expect, it } from 'vitest';
import { describeHistory, formatMoney, generateUnits, listQuery, ratesInOrder } from './properties';

const batch = {
  count: 8,
  codePrefix: 'd-',
  startNumber: 101,
  namePrefix: 'Dapoli Villa',
  unitType: '1bhk' as const,
  bedrooms: 1,
  bathrooms: '1',
  maxGuests: 3,
  baseRate: '3500',
  minRate: '2500',
  maxRate: '7000',
};

describe('generateUnits', () => {
  it('creates a numbered run of identical units', () => {
    const units = generateUnits(batch);
    expect(units).toHaveLength(8);
    expect(units.map((u) => u.code)).toEqual([
      'D-101',
      'D-102',
      'D-103',
      'D-104',
      'D-105',
      'D-106',
      'D-107',
      'D-108',
    ]);
    expect(units[0]).toMatchObject({
      name: 'Dapoli Villa D-101',
      unitType: '1bhk',
      baseRate: '3500',
    });
  });

  it('skips codes already taken and caps the batch size', () => {
    expect(generateUnits({ ...batch, count: 3 }, ['d-102']).map((u) => u.code)).toEqual([
      'D-101',
      'D-103',
      'D-104',
    ]);
    expect(generateUnits({ ...batch, count: 5000 })).toHaveLength(200);
    expect(generateUnits({ ...batch, count: -1 })).toEqual([]);
  });
});

describe('helpers', () => {
  it('checks rate order exactly', () => {
    expect(ratesInOrder('2500', '3500', '7000')).toBe(true);
    expect(ratesInOrder('2500.01', '2500', '7000')).toBe(false);
    expect(ratesInOrder('0.1', '0.10', '0.10')).toBe(true);
    expect(ratesInOrder('', '1', '2')).toBe(false);
  });

  it('builds short list URLs', () => {
    expect(listQuery({ status: 'active', page: 1 })).toBe('');
    expect(listQuery({ q: 'goa villa', status: 'archived', city: 'Goa', page: 3 })).toBe(
      '?q=goa+villa&status=archived&city=Goa&page=3',
    );
  });

  it('formats money without float arithmetic', () => {
    expect(formatMoney('3500.00', 'INR')).toBe('₹3,500');
    expect(formatMoney('3500.50', 'INR')).toBe('₹3,500.50');
    expect(formatMoney('12', 'XXX!')).toBe('XXX! 12');
  });

  it('describes history entries', () => {
    expect(
      describeHistory({
        id: '1',
        action: 'unit.updated',
        entityType: 'unit',
        before: {},
        after: { propertyId: 'p', code: 'D-101', baseRate: '4000.00', status: 'inactive' },
        createdAt: '',
        actorName: null,
      }),
    ).toBe('Unit edited (D-101): baseRate, status');
  });
});
