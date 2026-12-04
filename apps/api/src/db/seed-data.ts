/**
 * Seed data. Everything here is SAMPLE data for development and the pilot demo: editable in
 * the app, never referenced by application logic, and flagged with is_demo where applicable.
 * Rates are placeholders, not recommendations.
 */

export const PLAN_SEED = [
  // Initial examples from playbook Prompt 13; prices undecided (PRD D-08) so left null.
  { code: 'starter', name: 'Starter', maxProperties: 5, maxUsers: 3, sortOrder: 1 },
  { code: 'professional', name: 'Professional', maxProperties: 20, maxUsers: 10, sortOrder: 2 },
  { code: 'business', name: 'Business', maxProperties: 75, maxUsers: 30, sortOrder: 3 },
] as const;

const NONE = {
  importReservations: false,
  receiveWebhooks: false,
  readAvailability: false,
  writeAvailability: false,
  readRates: false,
  writeRates: false,
  readRestrictions: false,
  writeRestrictions: false,
  messaging: false,
};

/** Channel registry. OTA rows declare NO capabilities until a provider approves access. */
export const CHANNEL_SEED = [
  {
    key: 'direct',
    name: 'Direct',
    kind: 'direct',
    integrationStatus: 'available',
    capabilities: NONE,
    sortOrder: 1,
  },
  {
    key: 'manual',
    name: 'Manual entry',
    kind: 'manual',
    integrationStatus: 'available',
    capabilities: NONE,
    sortOrder: 2,
  },
  {
    key: 'ical',
    name: 'iCal (calendar-only)',
    kind: 'ical',
    integrationStatus: 'calendar_only',
    capabilities: { ...NONE, readAvailability: true, writeAvailability: true },
    sortOrder: 3,
  },
  {
    key: 'mock',
    name: 'Mock connector (development only)',
    kind: 'mock',
    integrationStatus: 'dev_only',
    capabilities: {
      ...NONE,
      importReservations: true,
      receiveWebhooks: true,
      readAvailability: true,
      writeAvailability: true,
      readRates: true,
      writeRates: true,
      readRestrictions: true,
      writeRestrictions: true,
    },
    sortOrder: 99,
  },
  {
    key: 'airbnb',
    name: 'Airbnb',
    kind: 'ota_api',
    integrationStatus: 'awaiting_partner_approval',
    capabilities: NONE,
    sortOrder: 10,
  },
  {
    key: 'booking_com',
    name: 'Booking.com',
    kind: 'ota_api',
    integrationStatus: 'awaiting_partner_approval',
    capabilities: NONE,
    sortOrder: 11,
  },
  {
    key: 'agoda',
    name: 'Agoda',
    kind: 'ota_api',
    integrationStatus: 'awaiting_partner_approval',
    capabilities: NONE,
    sortOrder: 12,
  },
  {
    key: 'makemytrip',
    name: 'MakeMyTrip',
    kind: 'ota_api',
    integrationStatus: 'awaiting_partner_approval',
    capabilities: NONE,
    sortOrder: 13,
  },
  {
    key: 'expedia',
    name: 'Expedia',
    kind: 'ota_api',
    integrationStatus: 'awaiting_partner_approval',
    capabilities: NONE,
    sortOrder: 14,
  },
] as const;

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
