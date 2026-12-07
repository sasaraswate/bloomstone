/**
 * Seed data. Everything here is SAMPLE data for development and the pilot demo: editable in
 * the app, never referenced by application logic, and flagged with is_demo where applicable.
 * Rates are placeholders, not recommendations.
 */

import { ADAPTERS } from '../channels/registry.js';

export const PLAN_SEED = [
  // Initial examples from playbook Prompt 13, editable by a super-admin. Prices are
  // undecided (PRD D-08) so left empty; user limits are placeholders too.
  {
    code: 'starter',
    name: 'Starter',
    description: 'For a single owner with a few homes.',
    maxProperties: 5,
    maxUsers: 3,
    features: { market_intelligence: false, channel_manager: false },
    sortOrder: 1,
  },
  {
    code: 'professional',
    name: 'Professional',
    description: 'For growing operators with a small team.',
    maxProperties: 20,
    maxUsers: 10,
    features: { market_intelligence: true, channel_manager: true },
    sortOrder: 2,
  },
  {
    code: 'business',
    name: 'Business',
    description: 'For management companies with larger portfolios.',
    maxProperties: 75,
    maxUsers: 30,
    features: { market_intelligence: true, channel_manager: true },
    sortOrder: 3,
  },
] as const;

const SORT_ORDER: Record<string, number> = {
  direct: 1,
  manual: 2,
  ical: 3,
  airbnb: 10,
  booking_com: 11,
  agoda: 12,
  makemytrip: 13,
  expedia: 14,
  mock: 99,
};

/**
 * Channel registry rows, generated from the adapter registry (the source of truth for
 * capabilities). OTA rows declare NO capabilities until a provider approves access.
 */
export const CHANNEL_SEED = ADAPTERS.map((a) => ({
  key: a.key,
  name: a.name,
  kind: a.kind,
  integrationStatus: a.status,
  capabilities: { ...a.capabilities },
  sortOrder: SORT_ORDER[a.key] ?? 50,
}));

export const AMENITY_SEED = [
  { key: 'wifi', label: 'Wi-Fi', category: 'connectivity' },
  { key: 'air_conditioning', label: 'Air conditioning', category: 'comfort' },
  { key: 'kitchen', label: 'Kitchen', category: 'kitchen' },
  { key: 'hot_water', label: 'Hot water', category: 'bathroom' },
  { key: 'power_backup', label: 'Power backup', category: 'utilities' },
  { key: 'parking', label: 'Parking', category: 'outdoor' },
  { key: 'pool', label: 'Swimming pool', category: 'outdoor' },
  { key: 'tv', label: 'TV', category: 'entertainment' },
  { key: 'washing_machine', label: 'Washing machine', category: 'utilities' },
  { key: 'workspace', label: 'Dedicated workspace', category: 'work' },
] as const;

type UnitSeed = {
  code: string;
  name: string;
  unitType: '1bhk' | '2bhk';
  bedrooms: number;
  bathrooms: string;
  maxGuests: number;
  baseRate: string;
  minRate: string;
  maxRate: string;
};

const oneBhk = (code: string, name: string, base: string, min: string, max: string): UnitSeed => ({
  code,
  name,
  unitType: '1bhk',
  bedrooms: 1,
  bathrooms: '1.0',
  maxGuests: 3,
  baseRate: base,
  minRate: min,
  maxRate: max,
});

/**
 * Bloomstone pilot inventory: 8 Dapoli 1BHK, 2 Goa 1BHK, 1 Goa 2BHK (PRD CON-06).
 * Sample DATA only: used by the demo seed, the "load sample" setup option and the CSV
 * template. No application logic depends on these codes or names.
 */
export const PROPERTY_SEED = [
  {
    code: 'DEMO-DAPOLI',
    name: 'Dapoli Villas (Demo)',
    city: 'Dapoli',
    state: 'Maharashtra',
    countryCode: 'IN',
    timeZone: 'Asia/Kolkata',
    currency: 'INR',
    description:
      'DEMO DATA. Sample property for the Bloomstone pilot; edit to match the real property.',
    amenities: ['wifi', 'air_conditioning', 'kitchen', 'hot_water', 'power_backup', 'parking'],
    unitAmenities: ['wifi', 'air_conditioning', 'kitchen'],
    units: Array.from({ length: 8 }, (_, i) =>
      oneBhk(`D-${101 + i}`, `Dapoli Villa ${i + 1} (1BHK)`, '3500.00', '2500.00', '7000.00'),
    ),
  },
  {
    code: 'DEMO-GOA',
    name: 'Goa Stays (Demo)',
    city: 'Goa',
    state: 'Goa',
    countryCode: 'IN',
    timeZone: 'Asia/Kolkata',
    currency: 'INR',
    description:
      'DEMO DATA. Sample property for the Bloomstone pilot; edit to match the real property.',
    amenities: ['wifi', 'air_conditioning', 'kitchen', 'hot_water', 'power_backup', 'pool'],
    unitAmenities: ['wifi', 'air_conditioning', 'kitchen'],
    units: [
      oneBhk('G-101', 'Goa Apartment 101 (1BHK)', '4000.00', '3000.00', '9000.00'),
      oneBhk('G-102', 'Goa Apartment 102 (1BHK)', '4000.00', '3000.00', '9000.00'),
      {
        code: 'G-201',
        name: 'Goa Apartment 201 (2BHK)',
        unitType: '2bhk',
        bedrooms: 2,
        bathrooms: '2.0',
        maxGuests: 5,
        baseRate: '6500.00',
        minRate: '4500.00',
        maxRate: '14000.00',
      } satisfies UnitSeed,
    ],
  },
] as const;

type DemoBookingSeed = {
  reference: string;
  unitCode: string;
  /** Days from today (property time zone): negative = in the past. */
  checkInOffset: number;
  nights: number;
  status:
    'inquiry' | 'pending' | 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show';
  channelKey: string;
  externalBookingId?: string;
  guest: { fullName: string; email?: string; phone?: string; countryCode?: string };
  adults: number;
  children?: number;
  nightlyRate: string;
  cleaningFee?: string;
  discount?: string;
  /** Example rate only: GST on accommodation depends on the tariff and changes; edit per booking. */
  gstPercent?: string;
  /** Commission as a percent of the gross amount (example figures, not OTA terms). */
  commissionPercent?: string;
  /** Payments received, as a share of gross in percent, with method and day offset. */
  payments?: {
    percent: number;
    method: 'cash' | 'upi' | 'bank_transfer' | 'card' | 'ota_payout';
    dayOffset: number;
  }[];
  cancellationReason?: string;
  notes?: string;
};

/**
 * Demo reservations for the sample units: one of every status, several sources, dates
 * relative to today so the demo always looks current. Sample DATA (editable and cancellable
 * like any booking); guests are fictional and use example.com addresses.
 */
export const DEMO_BOOKING_SEED: DemoBookingSeed[] = [
  {
    reference: 'DEMO-1001',
    unitCode: 'D-101',
    checkInOffset: -10,
    nights: 3,
    status: 'checked_out',
    channelKey: 'airbnb',
    externalBookingId: 'HM-DEMO-1001',
    guest: { fullName: 'Aarav Mehta (Demo)', email: 'aarav.demo@example.com', countryCode: 'IN' },
    adults: 2,
    nightlyRate: '3500.00',
    cleaningFee: '500.00',
    gstPercent: '5',
    commissionPercent: '15',
    payments: [{ percent: 100, method: 'ota_payout', dayOffset: -6 }],
  },
  {
    reference: 'DEMO-1002',
    unitCode: 'D-101',
    checkInOffset: -2,
    nights: 4,
    status: 'checked_in',
    channelKey: 'direct',
    guest: { fullName: 'Priya Nair (Demo)', phone: '+919800000002', countryCode: 'IN' },
    adults: 2,
    children: 1,
    nightlyRate: '3200.00',
    cleaningFee: '500.00',
    gstPercent: '5',
    payments: [{ percent: 50, method: 'upi', dayOffset: -9 }],
    notes: 'Late check-out requested (demo note).',
  },
  {
    reference: 'DEMO-1003',
    unitCode: 'D-102',
    checkInOffset: 0,
    nights: 2,
    status: 'confirmed',
    channelKey: 'booking_com',
    externalBookingId: '4100000001',
    guest: {
      fullName: 'Rohan Kulkarni (Demo)',
      email: 'rohan.demo@example.com',
      countryCode: 'IN',
    },
    adults: 2,
    nightlyRate: '3800.00',
    gstPercent: '5',
    commissionPercent: '18',
  },
  {
    reference: 'DEMO-1004',
    unitCode: 'D-103',
    checkInOffset: -1,
    nights: 1,
    status: 'checked_in',
    channelKey: 'manual',
    guest: { fullName: 'Sneha Patil (Demo)', phone: '+919800000004' },
    adults: 1,
    nightlyRate: '3500.00',
    payments: [{ percent: 100, method: 'cash', dayOffset: -1 }],
  },
  {
    reference: 'DEMO-1005',
    unitCode: 'G-101',
    checkInOffset: 3,
    nights: 5,
    status: 'confirmed',
    channelKey: 'makemytrip',
    externalBookingId: 'NH-DEMO-1005',
    guest: { fullName: 'Kabir Singh (Demo)', email: 'kabir.demo@example.com', countryCode: 'IN' },
    adults: 3,
    nightlyRate: '4500.00',
    cleaningFee: '700.00',
    gstPercent: '5',
    commissionPercent: '20',
  },
  {
    reference: 'DEMO-1006',
    unitCode: 'G-201',
    checkInOffset: 7,
    nights: 3,
    status: 'confirmed',
    channelKey: 'direct',
    guest: { fullName: 'Emma Wilson (Demo)', email: 'emma.demo@example.com', countryCode: 'GB' },
    adults: 4,
    children: 1,
    nightlyRate: '7500.00',
    cleaningFee: '1000.00',
    discount: '1500.00',
    gstPercent: '5',
    payments: [{ percent: 50, method: 'bank_transfer', dayOffset: -3 }],
  },
  {
    reference: 'DEMO-1007',
    unitCode: 'G-102',
    checkInOffset: 12,
    nights: 2,
    status: 'pending',
    channelKey: 'direct',
    guest: { fullName: 'Ananya Rao (Demo)', phone: '+919800000007' },
    adults: 2,
    nightlyRate: '4000.00',
    gstPercent: '5',
    notes: 'Waiting for the advance payment (demo note).',
  },
  {
    reference: 'DEMO-1008',
    unitCode: 'D-104',
    checkInOffset: 20,
    nights: 3,
    status: 'inquiry',
    channelKey: 'manual',
    guest: { fullName: 'Vikram Joshi (Demo)', phone: '+919800000008' },
    adults: 2,
    children: 2,
    nightlyRate: '3500.00',
  },
  {
    reference: 'DEMO-1009',
    unitCode: 'D-105',
    checkInOffset: 5,
    nights: 2,
    status: 'cancelled',
    channelKey: 'airbnb',
    externalBookingId: 'HM-DEMO-1009',
    guest: { fullName: 'Meera Iyer (Demo)', email: 'meera.demo@example.com' },
    adults: 2,
    nightlyRate: '3500.00',
    gstPercent: '5',
    commissionPercent: '15',
    cancellationReason: 'Guest changed travel plans (demo).',
  },
  {
    reference: 'DEMO-1010',
    unitCode: 'D-106',
    checkInOffset: -6,
    nights: 2,
    status: 'no_show',
    channelKey: 'booking_com',
    externalBookingId: '4100000010',
    guest: { fullName: 'Arjun Desai (Demo)' },
    adults: 2,
    nightlyRate: '3500.00',
    gstPercent: '5',
    commissionPercent: '18',
  },
  {
    reference: 'DEMO-1011',
    unitCode: 'G-101',
    checkInOffset: -15,
    nights: 4,
    status: 'checked_out',
    channelKey: 'agoda',
    externalBookingId: 'AG-DEMO-1011',
    guest: { fullName: 'Liam Chen (Demo)', email: 'liam.demo@example.com', countryCode: 'SG' },
    adults: 2,
    nightlyRate: '4200.00',
    cleaningFee: '700.00',
    gstPercent: '5',
    commissionPercent: '17',
    payments: [{ percent: 100, method: 'ota_payout', dayOffset: -8 }],
  },
  {
    reference: 'DEMO-1012',
    unitCode: 'D-102',
    checkInOffset: 14,
    nights: 7,
    status: 'confirmed',
    channelKey: 'direct',
    guest: { fullName: 'Fatima Shaikh (Demo)', phone: '+919800000012', countryCode: 'IN' },
    adults: 2,
    children: 1,
    nightlyRate: '3000.00',
    cleaningFee: '500.00',
    discount: '2100.00',
    gstPercent: '5',
    payments: [{ percent: 30, method: 'upi', dayOffset: -2 }],
  },
];

/**
 * Demo pricing rules (editable workspace data, loaded with "Load demo pricing" or the seed).
 * Event dates are relative to the day they are loaded. Values are illustrative, not advice.
 */
export interface DemoPricingRuleSeed {
  key: string;
  name: string;
  ruleType:
    | 'weekday_weekend'
    | 'season'
    | 'date_range'
    | 'event'
    | 'occupancy'
    | 'lead_time'
    | 'competitor'
    | 'min_stay'
    | 'gap_night';
  priority: number;
  adjustmentType: 'percent' | 'fixed' | 'set_price' | 'restriction';
  adjustmentValue: string | null;
  conditions: Record<string, unknown>;
  /** For events/date ranges: nights relative to the load date, inclusive. */
  relativeDates?: [number, number];
}

export const DEMO_PRICING_RULES: DemoPricingRuleSeed[] = [
  {
    key: 'weekend',
    name: 'Weekend nights (Fri, Sat)',
    ruleType: 'weekday_weekend',
    priority: 100,
    adjustmentType: 'percent',
    adjustmentValue: '20',
    conditions: { weekdays: [5, 6] },
  },
  {
    key: 'peak',
    name: 'Peak season (15 Dec – 5 Jan)',
    ruleType: 'season',
    priority: 100,
    adjustmentType: 'percent',
    adjustmentValue: '30',
    conditions: { from: '12-15', to: '01-05' },
  },
  {
    key: 'monsoon',
    name: 'Monsoon (15 Jun – 15 Sep)',
    ruleType: 'season',
    priority: 100,
    adjustmentType: 'percent',
    adjustmentValue: '-20',
    conditions: { from: '06-15', to: '09-15' },
  },
  {
    key: 'event',
    name: 'Local festival (demo)',
    ruleType: 'event',
    priority: 100,
    adjustmentType: 'percent',
    adjustmentValue: '25',
    conditions: {},
    relativeDates: [24, 26],
  },
  {
    key: 'occ-low',
    name: 'Low occupancy (0–30%)',
    ruleType: 'occupancy',
    priority: 100,
    adjustmentType: 'percent',
    adjustmentValue: '-10',
    conditions: { minPercent: 0, maxPercent: 30 },
  },
  {
    key: 'occ-high',
    name: 'High occupancy (70–100%)',
    ruleType: 'occupancy',
    priority: 100,
    adjustmentType: 'percent',
    adjustmentValue: '15',
    conditions: { minPercent: 70, maxPercent: 100 },
  },
  {
    key: 'last-minute',
    name: 'Last minute (0–3 days ahead)',
    ruleType: 'lead_time',
    priority: 100,
    adjustmentType: 'percent',
    adjustmentValue: '-10',
    conditions: { maxDays: 3 },
  },
  {
    key: 'far-ahead',
    name: 'Far ahead (60+ days)',
    ruleType: 'lead_time',
    priority: 100,
    adjustmentType: 'percent',
    adjustmentValue: '5',
    conditions: { minDays: 60 },
  },
  {
    key: 'market',
    name: 'Follow imported competitor rates',
    ruleType: 'competitor',
    priority: 100,
    adjustmentType: 'percent',
    adjustmentValue: '15',
    conditions: { weightPercent: 50, offsetPercent: -5, maxAgeDays: 7 },
  },
  {
    key: 'min-weekend',
    name: 'Weekend minimum stay',
    ruleType: 'min_stay',
    priority: 100,
    adjustmentType: 'restriction',
    adjustmentValue: null,
    conditions: { minNights: 2, weekdays: [5, 6] },
  },
  {
    key: 'gap',
    name: 'Fill short gaps',
    ruleType: 'gap_night',
    priority: 100,
    adjustmentType: 'restriction',
    adjustmentValue: null,
    conditions: { maxGapNights: 2 },
  },
];

/** Demo competitor listings (fictional) with a rate pattern; city must match a demo property. */
export const DEMO_COMPETITORS: {
  name: string;
  city: string;
  locality: string;
  propertyType: 'apartment' | 'villa' | 'homestay' | 'cottage';
  bedrooms: number;
  baseRate: number;
  weekendUplift: number;
  /** How long ago the example rates were "captured" (older than 7 days shows as stale). */
  capturedDaysAgo: number;
}[] = [
  {
    name: 'Seaside Homestay (demo)',
    city: 'Goa',
    locality: 'Candolim',
    propertyType: 'homestay',
    bedrooms: 1,
    baseRate: 3800,
    weekendUplift: 25,
    capturedDaysAgo: 0,
  },
  {
    name: 'Palm Grove Apartments (demo)',
    city: 'Goa',
    locality: 'Calangute',
    propertyType: 'apartment',
    bedrooms: 1,
    baseRate: 4600,
    weekendUplift: 15,
    capturedDaysAgo: 1,
  },
  {
    name: 'Baga Beach Studio (demo)',
    city: 'Goa',
    locality: 'Baga',
    propertyType: 'apartment',
    bedrooms: 2,
    baseRate: 4200,
    weekendUplift: 20,
    capturedDaysAgo: 2,
  },
  {
    name: 'Konkan Cottages (demo)',
    city: 'Dapoli',
    locality: 'Ladghar',
    propertyType: 'cottage',
    bedrooms: 1,
    baseRate: 3200,
    weekendUplift: 30,
    capturedDaysAgo: 10,
  },
];

/**
 * Demo expenses (playbook Prompt 12): fictional, editable examples for the demo properties so
 * reports show operating profit. Dates are days relative to today; amounts are placeholders,
 * not real Bloomstone Stays costs.
 */
export interface DemoExpenseSeed {
  propertyCode: string;
  unitCode?: string;
  category:
    | 'rent'
    | 'utilities'
    | 'cleaning'
    | 'toiletries'
    | 'marketing'
    | 'maintenance'
    | 'commissions'
    | 'other';
  amount: string;
  dayOffset: number;
  vendor: string;
  notes: string;
}

export const DEMO_EXPENSE_SEED: DemoExpenseSeed[] = [
  {
    propertyCode: 'DEMO-DAPOLI',
    category: 'rent',
    amount: '45000.00',
    dayOffset: -30,
    vendor: 'Demo landlord',
    notes: 'Demo: monthly lease',
  },
  {
    propertyCode: 'DEMO-DAPOLI',
    category: 'rent',
    amount: '45000.00',
    dayOffset: 0,
    vendor: 'Demo landlord',
    notes: 'Demo: monthly lease',
  },
  {
    propertyCode: 'DEMO-DAPOLI',
    category: 'utilities',
    amount: '6200.00',
    dayOffset: -20,
    vendor: 'Demo electricity board',
    notes: 'Demo: electricity',
  },
  {
    propertyCode: 'DEMO-DAPOLI',
    category: 'cleaning',
    amount: '1500.00',
    dayOffset: -7,
    vendor: 'Demo cleaning crew',
    unitCode: 'D-101',
    notes: 'Demo: checkout cleans',
  },
  {
    propertyCode: 'DEMO-DAPOLI',
    category: 'toiletries',
    amount: '2350.50',
    dayOffset: -12,
    vendor: 'Demo wholesaler',
    notes: 'Demo: soaps, shampoo, tissue',
  },
  {
    propertyCode: 'DEMO-DAPOLI',
    category: 'maintenance',
    amount: '3800.00',
    dayOffset: -4,
    vendor: 'Demo plumber',
    unitCode: 'D-103',
    notes: 'Demo: geyser repair',
  },
  {
    propertyCode: 'DEMO-GOA',
    category: 'rent',
    amount: '60000.00',
    dayOffset: -30,
    vendor: 'Demo landlord',
    notes: 'Demo: monthly lease',
  },
  {
    propertyCode: 'DEMO-GOA',
    category: 'rent',
    amount: '60000.00',
    dayOffset: 0,
    vendor: 'Demo landlord',
    notes: 'Demo: monthly lease',
  },
  {
    propertyCode: 'DEMO-GOA',
    category: 'utilities',
    amount: '8400.00',
    dayOffset: -18,
    vendor: 'Demo electricity board',
    notes: 'Demo: electricity and water',
  },
  {
    propertyCode: 'DEMO-GOA',
    category: 'marketing',
    amount: '5000.00',
    dayOffset: -10,
    vendor: 'Demo photographer',
    notes: 'Demo: listing photos',
  },
  {
    propertyCode: 'DEMO-GOA',
    category: 'cleaning',
    amount: '2000.00',
    dayOffset: -3,
    vendor: 'Demo cleaning crew',
    unitCode: 'G-101',
    notes: 'Demo: deep clean',
  },
  {
    propertyCode: 'DEMO-GOA',
    category: 'commissions',
    amount: '1200.00',
    dayOffset: -9,
    vendor: 'Demo travel agent',
    notes: 'Demo: agent referral (not OTA commission)',
  },
];
