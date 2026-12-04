import { describe, expect, it } from 'vitest';
import {
  CsvError,
  neutralizeFormula,
  parseCsv,
  restoreFormula,
  toCsv,
} from '../../src/common/csv.js';
import { compareDecimal, normalizeDecimal, toScaled } from '../../src/common/decimal.js';
import { CSV_COLUMNS, inventoryToCsv, planImport } from '../../src/properties/inventory-csv.js';

describe('CSV reader/writer', () => {
  it('parses quotes, escaped quotes, embedded commas and newlines, CRLF and a BOM', () => {
    const text = '﻿a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n\r\n1,,3\n';
    expect(parseCsv(text)).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', 'line1\nline2'],
      ['1', '', '3'],
    ]);
  });

  it('rejects malformed quoting with a line number', () => {
    expect(() => parseCsv('a,b\n"open,1\n')).toThrow(CsvError);
    expect(() => parseCsv('a,b\nx"y,1\n')).toThrow(/unexpected quote/);
    expect(() => parseCsv('a\n"x"y\n')).toThrow(/after closing quote/);
  });

  it('round-trips values through toCsv and neutralises spreadsheet formulas', () => {
    const rows = [['=HYPERLINK("x")', '-73.5', '+91 98', 'plain, text', '@me', 'ok']];
    const csv = toCsv(rows);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(',-73.5,');
    const back = parseCsv(csv)[0]!.map(restoreFormula);
    expect(back).toEqual(rows[0]);
    expect(neutralizeFormula('-12.5')).toBe('-12.5');
    expect(neutralizeFormula('-x')).toBe("'-x");
  });
});

describe('decimal helpers', () => {
  it('compares and normalises exactly, without floats', () => {
    expect(normalizeDecimal('3500')).toBe('3500.00');
    expect(normalizeDecimal('0.1')).toBe('0.10');
    expect(normalizeDecimal('-0.5', 6)).toBe('-0.500000');
    expect(toScaled('0.10') + toScaled('0.20')).toBe(toScaled('0.30'));
    expect(compareDecimal('2500.00', '2500')).toBe(0);
    expect(compareDecimal('9999999.99', '10000000')).toBe(-1);
    expect(() => toScaled('1.234')).toThrow(/decimal places/);
    expect(() => toScaled('abc')).toThrow();
  });
});

const header = CSV_COLUMNS.join(',');
const row = (over: Record<string, string> = {}) => {
  const base: Record<string, string> = {
    property_code: 'P1',
    property_name: 'Sea View',
    city: 'Goa',
    country_code: 'IN',
    time_zone: 'Asia/Kolkata',
    currency: 'INR',
    property_amenities: 'wifi;pool',
    unit_code: 'U1',
    unit_name: 'Unit 1',
    unit_type: '1BHK',
    bedrooms: '1',
    bathrooms: '1',
    max_guests: '3',
    base_rate: '3500',
    min_rate: '2500',
    max_rate: '7000',
  };
  const v = { ...base, ...over };
  return CSV_COLUMNS.map((c) => v[c] ?? '').join(',');
};

describe('inventory CSV plan', () => {
  it('groups unit rows under their property and normalises values', () => {
    const plan = planImport(
      [header, row(), row({ unit_code: 'U2', unit_name: 'Unit 2', property_name: '' })].join('\n'),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.properties).toHaveLength(1);
    const p = plan.properties[0]!;
    expect(p.input).toMatchObject({
      code: 'P1',
      amenityKeys: ['wifi', 'pool'],
      checkInTime: '14:00',
    });
    expect(p.units.map((u) => u.input)).toMatchObject([
      { code: 'U1', unitType: '1bhk', bathrooms: '1.0', baseRate: '3500.00', status: 'active' },
      { code: 'U2' },
    ]);
  });

  it('accepts a property-only row and columns in any order', () => {
    const cols = [
      'currency',
      'time_zone',
      'country_code',
      'city',
      'property_name',
      'property_code',
    ];
    const plan = planImport(`${cols.join(',')}\nINR,Asia/Kolkata,IN,Pune,Hill House,hh-1\n`);
    expect(plan.ok && plan.properties[0]!.input.code).toBe('HH-1');
    expect(plan.ok && plan.properties[0]!.units).toEqual([]);
  });

  it('reports every problem with its row and column, and writes nothing', () => {
    const plan = planImport(
      [
        header,
        row({ base_rate: '9000' }), // base above max
        row({ unit_code: 'U2', unit_type: 'castle', max_guests: '0' }),
        row({ unit_code: 'U1', property_name: 'Different Name' }),
        row({ property_code: 'P2', time_zone: 'Mars/Base', latitude: '15.5' }),
      ].join('\n'),
    );
    expect(plan.ok).toBe(false);
    if (plan.ok) return;
    const got = plan.issues.map((i) => `${i.row}:${i.column}`);
    expect(got).toEqual(
      expect.arrayContaining([
        '2:base_rate',
        '3:unit_type',
        '3:max_guests',
        '4:property_code',
        '5:time_zone',
        '5:longitude',
      ]),
    );
  });

  it('rejects unknown or missing columns and duplicate unit codes', () => {
    const bad = planImport('property_code,colour\nP1,red\n');
    expect(!bad.ok && bad.issues.map((i) => i.column)).toEqual(
      expect.arrayContaining(['colour', 'property_name', 'city', 'currency']),
    );
    const dup = planImport([header, row(), row()].join('\n'));
    expect(!dup.ok && dup.issues[0]!.message).toMatch(/more than once/);
    expect(planImport(header).ok).toBe(false);
  });

  it('export output imports back to the same plan', () => {
    const csv = inventoryToCsv([
      {
        code: 'P1',
        name: '=Sea, "View"',
        addressLine1: 'Line 1\nLine 2',
        addressLine2: null,
        city: 'Goa',
        state: 'Goa',
        countryCode: 'IN',
        postalCode: '403001',
        latitude: '15.299300',
        longitude: '-74.124000',
        timeZone: 'Asia/Kolkata',
        currency: 'INR',
        checkInTime: '14:00:00',
        checkOutTime: '11:00:00',
        description: null,
        houseRules: 'No parties',
        amenityKeys: ['pool', 'wifi'],
        units: [
          {
            code: 'U1',
            name: 'Unit 1',
            unitType: '2bhk',
            bedrooms: 2,
            bathrooms: '1.5',
            maxGuests: 5,
            baseRate: '6500.00',
            minRate: '4500.00',
            maxRate: '14000.00',
            status: 'inactive',
            amenityKeys: [],
          },
        ],
      },
    ]);
    const plan = planImport(csv);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.properties[0]!.input).toMatchObject({
      name: '=Sea, "View"',
      addressLine1: 'Line 1\nLine 2',
      latitude: '15.299300',
      longitude: '-74.124000',
      checkInTime: '14:00',
    });
    expect(plan.properties[0]!.units[0]!.input).toMatchObject({
      status: 'inactive',
      bathrooms: '1.5',
    });
  });
});
