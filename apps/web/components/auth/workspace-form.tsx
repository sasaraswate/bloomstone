'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import { COUNTRIES, CURRENCIES, timeZoneOptions } from '@/lib/locale-options';

export interface WorkspaceValues {
  name: string;
  countryCode: string;
  currency: string;
  timeZone: string;
}

const DEFAULTS: WorkspaceValues = {
  name: '',
  countryCode: 'IN',
  currency: 'INR',
  timeZone: 'Asia/Kolkata',
};

/** Business settings form: used for onboarding (create) and in Settings (update). */
export function WorkspaceForm({
  mode,
  initial = DEFAULTS,
  readOnly = false,
  onSaved,
}: {
  mode: 'create' | 'update';
  initial?: WorkspaceValues;
  readOnly?: boolean;
  onSaved?: (values: WorkspaceValues) => void;
}) {
  const router = useRouter();
  const zones = timeZoneOptions(initial.timeZone);
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const values: WorkspaceValues = {
      name: String(f.get('name')).trim(),
      countryCode: String(f.get('countryCode')),
      currency: String(f.get('currency')),
      timeZone: String(f.get('timeZone')),
    };
    setPending(true);
    setError(undefined);
    setFieldErrors({});
    setSaved(false);
    try {
      if (mode === 'create') {
        await api('/workspaces', { method: 'POST', body: values });
        router.replace('/dashboard');
        router.refresh();
        return;
      }
      await api('/workspace', { method: 'PATCH', body: values });
      setSaved(true);
      onSaved?.(values);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) setFieldErrors(err.fieldErrors);
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {saved ? <Alert variant="success">Business settings saved.</Alert> : null}
      <FormField
        id="ws-name"
        label="Business name"
        error={fieldErrors.name}
        hint="Shown to your team and on invoices."
      >
        <Input
          id="ws-name"
          name="name"
          required
          minLength={2}
          maxLength={80}
          defaultValue={initial.name}
          disabled={readOnly}
          aria-invalid={Boolean(fieldErrors.name)}
          autoFocus={mode === 'create'}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="ws-country" label="Country" error={fieldErrors.countryCode}>
          <Select
            id="ws-country"
            name="countryCode"
            defaultValue={initial.countryCode}
            disabled={readOnly}
          >
            {(COUNTRIES.some(([c]) => c === initial.countryCode)
              ? COUNTRIES
              : [[initial.countryCode, initial.countryCode] as const, ...COUNTRIES]
            ).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="ws-currency" label="Default currency" error={fieldErrors.currency}>
          <Select
            id="ws-currency"
            name="currency"
            defaultValue={initial.currency}
            disabled={readOnly}
          >
            {[...new Set([initial.currency, ...CURRENCIES])].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
      <FormField
        id="ws-tz"
        label="Time zone"
        error={fieldErrors.timeZone}
        hint="Used for check-in dates and reports. Each property can override it."
      >
        <Select id="ws-tz" name="timeZone" defaultValue={initial.timeZone} disabled={readOnly}>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </Select>
      </FormField>
      {readOnly ? null : (
        <Button type="submit" disabled={pending} className="self-start">
          {pending ? 'Saving…' : mode === 'create' ? 'Create workspace' : 'Save changes'}
        </Button>
      )}
    </form>
  );
}
