/** Choices offered in forms. The API accepts any valid ISO/IANA value; these are shortcuts. */
export const COUNTRIES = [
  ['IN', 'India'],
  ['AE', 'United Arab Emirates'],
  ['AU', 'Australia'],
  ['GB', 'United Kingdom'],
  ['ID', 'Indonesia'],
  ['LK', 'Sri Lanka'],
  ['MY', 'Malaysia'],
  ['NP', 'Nepal'],
  ['SG', 'Singapore'],
  ['TH', 'Thailand'],
  ['US', 'United States'],
] as const;

export const CURRENCIES = [
  'INR',
  'USD',
  'EUR',
  'GBP',
  'AED',
  'AUD',
  'IDR',
  'LKR',
  'MYR',
  'NPR',
  'SGD',
  'THB',
] as const;

/**
 * Time zones offered in forms. A fixed list (not Intl.supportedValuesOf): runtimes disagree
 * on names (Chromium and Node list India as the legacy alias "Asia/Calcutta"), and the server
 * and browser must render identical options. The saved value is always included.
 */
export const TIME_ZONES = [
  'Asia/Kolkata',
  'Asia/Colombo',
  'Asia/Kathmandu',
  'Asia/Dhaka',
  'Asia/Karachi',
  'Asia/Dubai',
  'Asia/Riyadh',
  'Asia/Bangkok',
  'Asia/Jakarta',
  'Asia/Makassar',
  'Asia/Kuala_Lumpur',
  'Asia/Singapore',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Indian/Maldives',
  'Indian/Mauritius',
  'Africa/Nairobi',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Australia/Perth',
  'Australia/Sydney',
  'Pacific/Auckland',
  'UTC',
] as const;

export function timeZoneOptions(current?: string): string[] {
  const list: string[] = [...TIME_ZONES];
  if (current && !list.includes(current)) list.unshift(current);
  return list;
}
