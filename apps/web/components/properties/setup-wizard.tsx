'use client';

import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import {
  formatMoney,
  generateUnits,
  MAX_UNITS_PER_BATCH,
  ratesInOrder,
  UNIT_TYPE_DEFAULTS,
  UNIT_TYPE_LABELS,
  UNIT_TYPES,
  type Amenity,
  type UnitBatch,
  type UnitDraft,
  type UnitType,
} from '@/lib/properties';
import { cn } from '@/lib/utils';
import { AmenityList, AmenityPicker } from './amenity-picker';
import {
  emptyPropertyDraft,
  propertyBody,
  PropertyFields,
  type PropertyDraft,
} from './property-fields';
import { LoadSampleButton } from './load-sample-button';
import { UnitFields } from './unit-fields';

const STEPS = ['Property', 'Stay & amenities', 'Units', 'Review'] as const;
const STEP_FIELDS: Record<number, string[]> = {
  0: [
    'name',
    'code',
    'description',
    'addressLine1',
    'addressLine2',
    'city',
    'state',
    'countryCode',
    'postalCode',
    'latitude',
    'longitude',
  ],
  1: ['timeZone', 'currency', 'checkInTime', 'checkOutTime', 'houseRules', 'amenityKeys'],
};

const defaultBatch = (): UnitBatch => ({
  count: 1,
  codePrefix: 'U-',
  startNumber: 101,
  namePrefix: 'Unit',
  unitType: '1bhk',
  ...UNIT_TYPE_DEFAULTS['1bhk'],
  baseRate: '',
  minRate: '',
  maxRate: '',
});

/**
 * Guided setup (playbook Prompt 5): property → stay settings and amenities → units in
 * bulk → review. Nothing is saved until the last step, then property and units are created
 * in one request (one transaction on the server).
 */
export function SetupWizard({
  defaults,
  amenities,
  firstProperty,
}: {
  defaults: { countryCode: string; currency: string; timeZone: string };
  amenities: Amenity[];
  firstProperty: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [property, setProperty] = useState<PropertyDraft>(() => emptyPropertyDraft(defaults));
  const [propertyAmenities, setPropertyAmenities] = useState<string[]>(['wifi']);
  const [unitAmenities, setUnitAmenities] = useState<string[]>([]);
  const [units, setUnits] = useState<UnitDraft[]>([]);
  const [batch, setBatch] = useState<UnitBatch>(defaultBatch);
  const [editing, setEditing] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  function validateStep(s: number): Record<string, string> {
    const e: Record<string, string> = {};
    if (s === 0) {
      if (property.name.trim().length < 2) e.name = 'Enter a name (at least 2 characters)';
      if (!property.city.trim()) e.city = 'Enter the city or town';
      if ((property.latitude.trim() === '') !== (property.longitude.trim() === '')) {
        e.longitude = 'Enter both latitude and longitude, or neither';
      }
    }
    if (s === 2) {
      units.forEach((u, i) => {
        if (!ratesInOrder(u.minRate, u.baseRate, u.maxRate)) {
          e[`units.${i}.baseRate`] = 'Rates must be numbers with minimum ≤ base ≤ maximum';
        }
      });
    }
    return e;
  }

  function next() {
    const e = validateStep(step);
    setErrors(e);
    setMessage(Object.keys(e).length ? 'Please fix the highlighted fields.' : undefined);
    if (Object.keys(e).length === 0) setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }

  function addBatch() {
    if (!ratesInOrder(batch.minRate, batch.baseRate, batch.maxRate)) {
      setErrors({ batch: 'Enter rates as numbers with minimum ≤ base ≤ maximum.' });
      return;
    }
    const room = MAX_UNITS_PER_BATCH - units.length;
    const created = generateUnits(
      { ...batch, count: Math.min(batch.count, room) },
      units.map((u) => u.code),
    );
    setUnits([...units, ...created]);
    setErrors({});
    setBatch({ ...batch, startNumber: batch.startNumber + created.length });
  }

  async function create() {
    setBusy(true);
    setMessage(undefined);
    setErrors({});
    try {
      const created = await api<{ id: string }>('/properties', {
        method: 'POST',
        body: {
          ...propertyBody(property, { includeCode: true }),
          amenityKeys: propertyAmenities,
          units: units.map((u) => ({ ...u, amenityKeys: unitAmenities })),
        },
      });
      router.push(`/properties/${created.id}?created=1`);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiClientError) {
        const fe = e.fieldErrors;
        if (e.code === 'CONFLICT' && (e.details as { field?: string })?.field === 'code') {
          fe.code = e.message;
        }
        setErrors(fe);
        const paths = Object.keys(fe);
        const target = paths.some((p) => STEP_FIELDS[0]!.includes(p))
          ? 0
          : paths.some((p) => STEP_FIELDS[1]!.includes(p))
            ? 1
            : paths.some((p) => p.startsWith('units'))
              ? 2
              : 3;
        setStep(target);
      }
      setMessage(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const unitError = (i: number) =>
    Object.entries(errors)
      .filter(([k]) => k.startsWith(`units.${i}.`))
      .map(([k, v]) => `${k.split('.')[2]}: ${v}`)
      .join('; ');
  const setB = <K extends keyof UnitBatch>(k: K, v: UnitBatch[K]) => setBatch({ ...batch, [k]: v });

  return (
    <div className="flex flex-col gap-6">
      {firstProperty && step === 0 ? (
        <div className="grid gap-3 rounded-lg border border-dashed p-4 sm:grid-cols-[1fr_auto] sm:items-center">
          <div>
            <p className="text-sm font-medium">Prefer to start from data?</p>
            <p className="text-sm text-muted-foreground">
              Load the sample pilot inventory (2 properties, 11 units, marked as demo and fully
              editable), or import your own CSV.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <LoadSampleButton />
            <Button asChild variant="outline" size="sm">
              <Link href="/properties/import">Import CSV</Link>
            </Button>
          </div>
        </div>
      ) : null}

      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Setup steps">
        {STEPS.map((label, i) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => i < step && setStep(i)}
              disabled={i > step}
              aria-current={i === step ? 'step' : undefined}
              className={cn(
                'flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm',
                i === step && 'border-primary bg-primary/5 font-medium',
                i < step && 'hover:bg-accent',
                i > step && 'text-muted-foreground',
              )}
            >
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full border text-xs',
                  i < step && 'border-primary bg-primary text-primary-foreground',
                )}
              >
                {i < step ? <CheckIcon className="size-3" aria-hidden="true" /> : i + 1}
              </span>
              {label}
            </button>
          </li>
        ))}
      </ol>

      {message ? <Alert variant="error">{message}</Alert> : null}

      {step === 0 ? (
        <PropertyFields
          value={property}
          onChange={setProperty}
          errors={errors}
          sections={['basics', 'location']}
        />
      ) : null}

      {step === 1 ? (
        <div className="flex flex-col gap-6">
          <PropertyFields
            value={property}
            onChange={setProperty}
            errors={errors}
            sections={['stay']}
          />
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Property amenities</h3>
            <AmenityPicker
              id="pa"
              amenities={amenities}
              value={propertyAmenities}
              onChange={setPropertyAmenities}
            />
            {errors.amenityKeys ? (
              <p className="text-xs text-destructive">{errors.amenityKeys}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="flex flex-col gap-6">
          <section aria-labelledby="batch-h" className="flex flex-col gap-4 rounded-lg border p-4">
            <div>
              <h3 id="batch-h" className="text-sm font-medium">
                Add units in bulk
              </h3>
              <p className="text-sm text-muted-foreground">
                For several similar units, e.g. 8 × 1 BHK coded D-101 to D-108. Edit any unit
                afterwards.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <FormField id="b-count" label="How many">
                <Input
                  id="b-count"
                  type="number"
                  min={1}
                  max={MAX_UNITS_PER_BATCH}
                  value={batch.count}
                  onChange={(e) => setB('count', Number(e.target.value))}
                />
              </FormField>
              <FormField id="b-prefix" label="Code prefix">
                <Input
                  id="b-prefix"
                  value={batch.codePrefix}
                  onChange={(e) => setB('codePrefix', e.target.value)}
                  maxLength={20}
                  className="uppercase"
                />
              </FormField>
              <FormField id="b-start" label="First number">
                <Input
                  id="b-start"
                  type="number"
                  min={0}
                  value={batch.startNumber}
                  onChange={(e) => setB('startNumber', Number(e.target.value))}
                />
              </FormField>
              <FormField id="b-name" label="Name prefix">
                <Input
                  id="b-name"
                  value={batch.namePrefix}
                  onChange={(e) => setB('namePrefix', e.target.value)}
                  maxLength={80}
                />
              </FormField>
              <FormField id="b-type" label="Type">
                <Select
                  id="b-type"
                  value={batch.unitType}
                  onChange={(e) => {
                    const t = e.target.value as UnitType;
                    setBatch({ ...batch, unitType: t, ...UNIT_TYPE_DEFAULTS[t] });
                  }}
                >
                  {UNIT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {UNIT_TYPE_LABELS[t]}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField id="b-bed" label="Bedrooms">
                <Input
                  id="b-bed"
                  type="number"
                  min={0}
                  value={batch.bedrooms}
                  onChange={(e) => setB('bedrooms', Number(e.target.value))}
                />
              </FormField>
              <FormField id="b-bath" label="Bathrooms">
                <Input
                  id="b-bath"
                  type="number"
                  min={0}
                  step={0.5}
                  value={batch.bathrooms}
                  onChange={(e) => setB('bathrooms', e.target.value)}
                />
              </FormField>
              <FormField id="b-guests" label="Max guests">
                <Input
                  id="b-guests"
                  type="number"
                  min={1}
                  value={batch.maxGuests}
                  onChange={(e) => setB('maxGuests', Number(e.target.value))}
                />
              </FormField>
              <FormField id="b-min" label={`Minimum rate (${property.currency})`}>
                <Input
                  id="b-min"
                  inputMode="decimal"
                  value={batch.minRate}
                  onChange={(e) => setB('minRate', e.target.value)}
                  placeholder="2500"
                />
              </FormField>
              <FormField id="b-base" label={`Base rate (${property.currency})`}>
                <Input
                  id="b-base"
                  inputMode="decimal"
                  value={batch.baseRate}
                  onChange={(e) => setB('baseRate', e.target.value)}
                  placeholder="3500"
                />
              </FormField>
              <FormField id="b-max" label={`Maximum rate (${property.currency})`}>
                <Input
                  id="b-max"
                  inputMode="decimal"
                  value={batch.maxRate}
                  onChange={(e) => setB('maxRate', e.target.value)}
                  placeholder="7000"
                />
              </FormField>
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={addBatch}
                  className="w-full"
                  disabled={units.length >= MAX_UNITS_PER_BATCH}
                >
                  <PlusIcon aria-hidden="true" /> Add{' '}
                  {batch.count === 1 ? 'unit' : `${batch.count} units`}
                </Button>
              </div>
            </div>
            {errors.batch ? <p className="text-xs text-destructive">{errors.batch}</p> : null}
          </section>

          <section aria-labelledby="units-h" className="flex flex-col gap-3">
            <h3 id="units-h" className="text-sm font-medium">
              Units to create ({units.length})
            </h3>
            {units.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No units yet. You can also add units later from the property page.
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {units.map((u, i) => (
                  <li
                    key={`${u.code}-${i}`}
                    className="flex flex-wrap items-center gap-3 p-3 text-sm"
                  >
                    <span className="w-20 font-mono text-xs">{u.code}</span>
                    <span className="min-w-0 flex-1 truncate">{u.name}</span>
                    <span className="text-muted-foreground">
                      {UNIT_TYPE_LABELS[u.unitType]} · {u.maxGuests} guests ·{' '}
                      {formatMoney(u.baseRate, property.currency)}
                    </span>
                    {unitError(i) ? (
                      <span className="w-full text-xs text-destructive">{unitError(i)}</span>
                    ) : null}
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${u.code}`}
                        onClick={() => setEditing(i)}
                      >
                        <PencilIcon />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${u.code}`}
                        onClick={() => setUnits(units.filter((_, j) => j !== i))}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Amenities in every unit</h3>
              <AmenityPicker
                id="ua"
                amenities={amenities}
                value={unitAmenities}
                onChange={setUnitAmenities}
              />
            </div>
          </section>

          <Dialog
            open={editing !== null}
            onOpenChange={(o) => !o && setEditing(null)}
            title="Edit unit"
          >
            {editing !== null && units[editing] ? (
              <div className="flex flex-col gap-4">
                <UnitFields
                  prefix="edit-unit"
                  value={units[editing]}
                  currency={property.currency}
                  onChange={(u) => setUnits(units.map((x, j) => (j === editing ? u : x)))}
                />
                <div className="flex justify-end">
                  <Button type="button" onClick={() => setEditing(null)}>
                    Done
                  </Button>
                </div>
              </div>
            ) : null}
          </Dialog>
        </div>
      ) : null}

      {step === 3 ? (
        <dl className="grid gap-4 rounded-lg border p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Property</dt>
            <dd className="font-medium">
              {property.name} {property.code ? `(${property.code.toUpperCase()})` : null}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Location</dt>
            <dd>
              {[property.addressLine1, property.city, property.state, property.countryCode]
                .filter(Boolean)
                .join(', ')}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Stay</dt>
            <dd>
              Check-in {property.checkInTime} · check-out {property.checkOutTime} ·{' '}
              {property.timeZone} · {property.currency}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Units</dt>
            <dd>
              {units.length === 0
                ? 'None yet'
                : Object.entries(
                    units.reduce<Record<string, number>>(
                      (acc, u) => ({ ...acc, [u.unitType]: (acc[u.unitType] ?? 0) + 1 }),
                      {},
                    ),
                  )
                    .map(([t, n]) => `${n} × ${UNIT_TYPE_LABELS[t as UnitType]}`)
                    .join(', ')}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="mb-1 text-muted-foreground">Property amenities</dt>
            <dd>
              <AmenityList amenities={amenities} keys={propertyAmenities} />
            </dd>
          </div>
          <div className="text-muted-foreground sm:col-span-2">
            Each unit gets a default “Standard” rate plan with manual pricing in {property.currency}
            .
          </div>
        </dl>
      ) : null}

      <div className="flex flex-wrap justify-between gap-2 border-t pt-4">
        <Button
          type="button"
          variant="outline"
          onClick={() => (step === 0 ? router.push('/properties') : setStep(step - 1))}
          disabled={busy}
        >
          {step === 0 ? 'Cancel' : 'Back'}
        </Button>
        {step < STEPS.length - 1 ? (
          <Button type="button" onClick={next}>
            Continue
          </Button>
        ) : (
          <Button type="button" onClick={create} disabled={busy}>
            {busy
              ? 'Creating…'
              : `Create property${units.length ? ` and ${units.length} unit${units.length === 1 ? '' : 's'}` : ''}`}
          </Button>
        )}
      </div>
    </div>
  );
}
