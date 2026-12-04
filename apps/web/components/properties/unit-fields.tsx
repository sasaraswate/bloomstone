'use client';

import { FormField } from '@/components/form-field';
import { Input, Select } from '@/components/ui/input';
import {
  UNIT_TYPE_DEFAULTS,
  UNIT_TYPE_LABELS,
  UNIT_TYPES,
  type UnitDraft,
  type UnitType,
} from '@/lib/properties';

/** Inputs for one unit (name, code, type, sizes, rates). `prefix` keeps element ids unique. */
export function UnitFields({
  prefix,
  value,
  onChange,
  errors = {},
  currency,
  showCode = true,
}: {
  prefix: string;
  value: UnitDraft;
  onChange: (next: UnitDraft) => void;
  errors?: Record<string, string>;
  currency: string;
  showCode?: boolean;
}) {
  const id = (k: string) => `${prefix}-${k}`;
  const text = (k: keyof UnitDraft) => (e: { target: { value: string } }) =>
    onChange({ ...value, [k]: e.target.value });
  const num = (k: 'bedrooms' | 'maxGuests') => (e: { target: { value: string } }) =>
    onChange({ ...value, [k]: e.target.value === '' ? 0 : Number(e.target.value) });
  const inv = (k: string) => (errors[k] ? true : undefined);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField id={id('name')} label="Unit name" error={errors.name}>
        <Input
          id={id('name')}
          value={value.name}
          onChange={text('name')}
          required
          maxLength={120}
          aria-invalid={inv('name')}
        />
      </FormField>
      {showCode ? (
        <FormField
          id={id('code')}
          label="Unit code"
          hint="Unique within the property, e.g. D-101"
          error={errors.code}
        >
          <Input
            id={id('code')}
            value={value.code}
            onChange={text('code')}
            required
            maxLength={32}
            aria-invalid={inv('code')}
            className="uppercase"
          />
        </FormField>
      ) : null}
      <FormField id={id('type')} label="Type" error={errors.unitType}>
        <Select
          id={id('type')}
          value={value.unitType}
          onChange={(e) => {
            const t = e.target.value as UnitType;
            onChange({ ...value, unitType: t, ...UNIT_TYPE_DEFAULTS[t] });
          }}
        >
          {UNIT_TYPES.map((t) => (
            <option key={t} value={t}>
              {UNIT_TYPE_LABELS[t]}
            </option>
          ))}
        </Select>
      </FormField>
      <div className="grid grid-cols-3 gap-3">
        <FormField id={id('bedrooms')} label="Bedrooms" error={errors.bedrooms}>
          <Input
            id={id('bedrooms')}
            type="number"
            min={0}
            max={50}
            value={value.bedrooms}
            onChange={num('bedrooms')}
            aria-invalid={inv('bedrooms')}
          />
        </FormField>
        <FormField id={id('bathrooms')} label="Baths" error={errors.bathrooms}>
          <Input
            id={id('bathrooms')}
            type="number"
            min={0}
            max={50}
            step={0.5}
            value={value.bathrooms}
            onChange={text('bathrooms')}
            aria-invalid={inv('bathrooms')}
          />
        </FormField>
        <FormField id={id('guests')} label="Guests" error={errors.maxGuests}>
          <Input
            id={id('guests')}
            type="number"
            min={1}
            max={100}
            value={value.maxGuests}
            onChange={num('maxGuests')}
            aria-invalid={inv('maxGuests')}
          />
        </FormField>
      </div>
      <div className="grid grid-cols-3 gap-3 sm:col-span-2">
        <FormField id={id('min')} label={`Minimum rate (${currency})`} error={errors.minRate}>
          <Input
            id={id('min')}
            inputMode="decimal"
            value={value.minRate}
            onChange={text('minRate')}
            required
            aria-invalid={inv('minRate')}
          />
        </FormField>
        <FormField id={id('base')} label={`Base rate (${currency})`} error={errors.baseRate}>
          <Input
            id={id('base')}
            inputMode="decimal"
            value={value.baseRate}
            onChange={text('baseRate')}
            required
            aria-invalid={inv('baseRate')}
          />
        </FormField>
        <FormField id={id('max')} label={`Maximum rate (${currency})`} error={errors.maxRate}>
          <Input
            id={id('max')}
            inputMode="decimal"
            value={value.maxRate}
            onChange={text('maxRate')}
            required
            aria-invalid={inv('maxRate')}
          />
        </FormField>
      </div>
    </div>
  );
}
