import { describe, expect, it } from 'vitest';
import {
  dateRange,
  describeRule,
  heatLegend,
  heatStep,
  heatText,
  rupees,
  weekGrid,
  type PricingRule,
} from './pricing';

const rule = (over: Partial<PricingRule>): PricingRule => ({
  id: 'r',
  name: 'R',
  scope: 'tenant',
  propertyId: null,
  unitId: null,
  propertyName: null,
  unitCode: null,
  ruleType: 'weekday_weekend',
  priority: 100,
  adjustmentType: 'percent',
  adjustmentValue: '20',
  conditions: { weekdays: [5, 6] },
  startDate: null,
  endDate: null,
  isActive: true,
  ...over,
});

describe('pricing display helpers', () => {
  it('formats rupees in the Indian style', () => {
    expect(rupees('125000.00')).toBe('₹1,25,000');
    expect(rupees('4750.50')).toBe('₹4,750.50');
    expect(rupees(null)).toBe('—');
  });

  it('maps prices onto seven heat steps between min and max', () => {
    expect(heatStep('3000.00', '3000', '9000')).toBe(0);
    expect(heatStep('9000.00', '3000', '9000')).toBe(6);
    expect(heatStep('6000.00', '3000', '9000')).toBe(3);
    expect(heatStep('100.00', '3000', '9000')).toBe(0);
    expect(heatText(1)).toBe('#191919');
    expect(heatText(5)).toBe('#ffffff');
    expect(heatLegend('3000', '10000')[0]).toEqual({ step: 0, from: 3000, to: 4000 });
  });

  it('lays days out in Monday-first weeks', () => {
    const days = ['2026-12-09', '2026-12-10'].map((date, i) => ({ date, weekday: 3 + i }));
    const g = weekGrid(days);
    expect(g).toHaveLength(1);
    expect(g[0]!.slice(0, 3)).toEqual([null, null, days[0]]);
    expect(g[0]).toHaveLength(7);
  });

  it('expands ranges either way round', () => {
    expect(dateRange('2026-12-31', '2026-12-29')).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]);
  });

  it('describes rules in plain words', () => {
    expect(describeRule(rule({}))).toBe('Fri, Sat: +20%');
    expect(
      describeRule(
        rule({ ruleType: 'lead_time', adjustmentValue: '-10', conditions: { maxDays: 3 } }),
      ),
    ).toBe('0–3 days ahead: −10%');
    expect(
      describeRule(
        rule({
          ruleType: 'min_stay',
          adjustmentType: 'restriction',
          adjustmentValue: null,
          conditions: { minNights: 2 },
        }),
      ),
    ).toBe('every day: at least 2 nights');
    expect(
      describeRule(
        rule({
          ruleType: 'competitor',
          adjustmentValue: '15',
          conditions: { weightPercent: 50, offsetPercent: -5 },
        }),
      ),
    ).toBe(
      'competitor rates under 7 days old: move 50% of the way to the market median −5%, at most ±15%',
    );
  });
});
