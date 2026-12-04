'use client';

import { FormField } from '@/components/form-field';
import { Input, Select } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { COUNTRIES, CURRENCIES, timeZoneOptions } from '@/lib/locale-options';

/** Property values as edited in forms (strings; '' means empty). */
export interface PropertyDraft {
  name: string;
  code: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  countryCode: string;
  postalCode: string;
  latitude: string;
  longitude: string;
  timeZone: string;
  currency: string;
  checkInTime: string;
  checkOutTime: string;
  description: string;
  houseRules: string;
}

export const emptyPropertyDraft = (defaults: {
  countryCode: string;
  currency: string;
  timeZone: string;
}): PropertyDraft => ({
  name: '',
  code: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  latitude: '',
  longitude: '',
  checkInTime: '14:00',
  checkOutTime: '11:00',
  description: '',
  houseRules: '',
  ...defaults,
});

export function draftFromProperty(p: {
  [K in keyof PropertyDraft]: string | null;
}): PropertyDraft {
  const out = {} as PropertyDraft;
  for (const k of Object.keys(p) as (keyof PropertyDraft)[]) out[k] = p[k] ?? '';
  return out;
}

/** API body from a draft: blanks become null, coordinates stay strings (exact decimals). */
export function propertyBody(d: PropertyDraft, opts: { includeCode: boolean }) {
  const blank = (v: string) => (v.trim() === '' ? null : v.trim());
  return {
    name: d.name.trim(),
    ...(opts.includeCode && d.code.trim() ? { code: d.code.trim() } : {}),
    addressLine1: blank(d.addressLine1),
    addressLine2: blank(d.addressLine2),
    city: d.city.trim(),
    state: blank(d.state),
    countryCode: d.countryCode,
    postalCode: blank(d.postalCode),
    latitude: blank(d.latitude),
    longitude: blank(d.longitude),
    timeZone: d.timeZone,
    currency: d.currency,
    checkInTime: d.checkInTime,
    checkOutTime: d.checkOutTime,
    description: blank(d.description),
    houseRules: blank(d.houseRules),
  };
}

type Section = 'basics' | 'location' | 'stay';

/** Property inputs, grouped so the guided setup can show one group per step. */
export function PropertyFields({
  value,
  onChange,
  errors,
  sections = ['basics', 'location', 'stay'],
  codeHint = 'Optional. Generated from the name if left blank.',
  disabled,
}: {
  value: PropertyDraft;
  onChange: (next: PropertyDraft) => void;
  errors: Record<string, string>;
  sections?: Section[];
  codeHint?: string;
  disabled?: boolean;
}) {
  const set = (k: keyof PropertyDraft) => (e: { target: { value: string } }) =>
    onChange({ ...value, [k]: e.target.value });
  const err = (k: string) => errors[k];
  const inv = (k: string) => (errors[k] ? true : undefined);
  const countries = COUNTRIES.some(([c]) => c === value.countryCode)
    ? COUNTRIES
    : [...COUNTRIES, [value.countryCode, value.countryCode] as const];
  const currencies = (CURRENCIES as readonly string[]).includes(value.currency)
    ? CURRENCIES
    : [...CURRENCIES, value.currency];

  return (
    <fieldset disabled={disabled} className="flex flex-col gap-6">
      {sections.includes('basics') ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="p-name" label="Property name" error={err('name')}>
            <Input
              id="p-name"
              value={value.name}
              onChange={set('name')}
              required
              maxLength={120}
              aria-invalid={inv('name')}
              placeholder="e.g. Dapoli Villas"
            />
          </FormField>
          <FormField id="p-code" label="Property code" hint={codeHint} error={err('code')}>
            <Input
              id="p-code"
              value={value.code}
              onChange={set('code')}
              maxLength={32}
              aria-invalid={inv('code')}
              placeholder="e.g. DAPOLI"
              className="uppercase"
            />
          </FormField>
          <div className="sm:col-span-2">
            <FormField
              id="p-description"
              label="Description"
              hint="Shown to your team; used in listings later."
              error={err('description')}
            >
              <Textarea
                id="p-description"
                value={value.description}
                onChange={set('description')}
                maxLength={5000}
                aria-invalid={inv('description')}
              />
            </FormField>
          </div>
        </div>
      ) : null}

      {sections.includes('location') ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="p-address1" label="Address line 1" error={err('addressLine1')}>
            <Input
              id="p-address1"
              value={value.addressLine1}
              onChange={set('addressLine1')}
              maxLength={200}
              autoComplete="address-line1"
            />
          </FormField>
          <FormField id="p-address2" label="Address line 2" error={err('addressLine2')}>
            <Input
              id="p-address2"
              value={value.addressLine2}
              onChange={set('addressLine2')}
              maxLength={200}
              autoComplete="address-line2"
            />
          </FormField>
          <FormField id="p-city" label="City / town" error={err('city')}>
            <Input
              id="p-city"
              value={value.city}
              onChange={set('city')}
              required
              maxLength={100}
              aria-invalid={inv('city')}
              autoComplete="address-level2"
            />
          </FormField>
          <FormField id="p-state" label="State" error={err('state')}>
            <Input
              id="p-state"
              value={value.state}
              onChange={set('state')}
              maxLength={100}
              autoComplete="address-level1"
            />
          </FormField>
          <FormField id="p-country" label="Country" error={err('countryCode')}>
            <Select id="p-country" value={value.countryCode} onChange={set('countryCode')}>
              {countries.map(([c, label]) => (
                <option key={c} value={c}>
                  {label}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="p-postal" label="PIN / postal code" error={err('postalCode')}>
            <Input
              id="p-postal"
              value={value.postalCode}
              onChange={set('postalCode')}
              maxLength={20}
              aria-invalid={inv('postalCode')}
              autoComplete="postal-code"
            />
          </FormField>
          <FormField
            id="p-lat"
            label="Latitude"
            hint="Optional, e.g. 17.7589"
            error={err('latitude')}
          >
            <Input
              id="p-lat"
              value={value.latitude}
              onChange={set('latitude')}
              inputMode="decimal"
              aria-invalid={inv('latitude')}
            />
          </FormField>
          <FormField
            id="p-lng"
            label="Longitude"
            hint="Optional, e.g. 73.1856"
            error={err('longitude')}
          >
            <Input
              id="p-lng"
              value={value.longitude}
              onChange={set('longitude')}
              inputMode="decimal"
              aria-invalid={inv('longitude')}
            />
          </FormField>
        </div>
      ) : null}

      {sections.includes('stay') ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id="p-tz"
            label="Time zone"
            hint="Check-in dates and calendars use this zone."
            error={err('timeZone')}
          >
            <Select id="p-tz" value={value.timeZone} onChange={set('timeZone')}>
              {timeZoneOptions(value.timeZone).map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="p-currency" label="Currency" error={err('currency')}>
            <Select id="p-currency" value={value.currency} onChange={set('currency')}>
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField id="p-checkin" label="Check-in time" error={err('checkInTime')}>
            <Input
              id="p-checkin"
              type="time"
              value={value.checkInTime}
              onChange={set('checkInTime')}
              required
              aria-invalid={inv('checkInTime')}
            />
          </FormField>
          <FormField id="p-checkout" label="Check-out time" error={err('checkOutTime')}>
            <Input
              id="p-checkout"
              type="time"
              value={value.checkOutTime}
              onChange={set('checkOutTime')}
              required
              aria-invalid={inv('checkOutTime')}
            />
          </FormField>
          <div className="sm:col-span-2">
            <FormField id="p-rules" label="House rules" error={err('houseRules')}>
              <Textarea
                id="p-rules"
                value={value.houseRules}
                onChange={set('houseRules')}
                maxLength={5000}
                placeholder="e.g. No smoking indoors. Quiet hours 10 pm – 7 am."
              />
            </FormField>
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}
