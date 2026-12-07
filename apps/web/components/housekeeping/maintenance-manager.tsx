'use client';

import { PlusIcon, WrenchIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import {
  dueLabel,
  MAINTENANCE_ACTIONS,
  MAINTENANCE_STATUS_LABELS,
  PRIORITY_LABELS,
  PRIORITY_VARIANTS,
  type MaintenanceList,
  type MaintenanceRequest,
} from '@/lib/housekeeping';

interface Props {
  list: MaintenanceList;
  today: string;
  canWrite: boolean;
  properties: { id: string; name: string }[];
  units: { id: string; code: string; name: string; propertyId: string }[];
}

export function MaintenanceManager({ list, today, canWrite, properties, units }: Props) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const update = async (m: MaintenanceRequest, body: object) => {
    setBusy(m.id);
    setError(undefined);
    try {
      await api(`/maintenance/${m.id}`, { method: 'PATCH', body });
      router.refresh();
    } catch (e) {
      setError(`${m.title}: ${errorMessage(e)}`);
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section aria-labelledby="mt-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="mt-heading" className="text-lg font-semibold">
          {list.items.length} request{list.items.length === 1 ? '' : 's'}
        </h2>
        {canWrite ? (
          <Button
            type="button"
            size="sm"
            onClick={() => setAdding(true)}
            disabled={!properties.length}
          >
            <PlusIcon aria-hidden="true" /> Report a problem
          </Button>
        ) : null}
      </div>
      {error ? <Alert variant="error">{error}</Alert> : null}
      {list.items.length === 0 ? (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          No maintenance requests. Report broken fittings, leaks or repairs here so nothing is
          forgotten.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {list.items.map((m) => (
            <li
              key={m.id}
              className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <WrenchIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span className="font-medium">{m.title}</span>
                  <Badge variant={PRIORITY_VARIANTS[m.priority]}>
                    {PRIORITY_LABELS[m.priority]}
                  </Badge>
                  <Badge
                    variant={
                      m.status === 'resolved'
                        ? 'success'
                        : m.status === 'cancelled'
                          ? 'outline'
                          : 'primary'
                    }
                  >
                    {MAINTENANCE_STATUS_LABELS[m.status]}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  {m.propertyName}
                  {m.unitCode ? ` · ${m.unitCode}` : ' · whole property'}
                  {m.dueDate ? ` · due ${dueLabel(m.dueDate, today)}` : ''}
                  {m.reportedByName ? ` · reported by ${m.reportedByName}` : ''}
                </p>
                {m.description ? <p className="text-sm">{m.description}</p> : null}
              </div>
              {canWrite ? (
                <div className="flex flex-wrap items-center gap-2 md:justify-end">
                  {m.status === 'open' || m.status === 'in_progress' ? (
                    <>
                      <label htmlFor={`mw-${m.id}`} className="sr-only">
                        Who handles {m.title}
                      </label>
                      <Select
                        id={`mw-${m.id}`}
                        className="w-40"
                        value={m.assignedToUserId ?? ''}
                        disabled={busy === m.id}
                        onChange={(e) => update(m, { assignedToUserId: e.target.value || null })}
                      >
                        <option value="">Not assigned</option>
                        {list.assignees.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </Select>
                    </>
                  ) : null}
                  {(list.transitions[m.status] ?? []).map((to) => (
                    <Button
                      key={to}
                      type="button"
                      size="sm"
                      variant={to === 'cancelled' || to === 'open' ? 'ghost' : 'outline'}
                      disabled={busy === m.id}
                      onClick={() => update(m, { status: to })}
                      aria-label={`${MAINTENANCE_ACTIONS[to]}: ${m.title}`}
                    >
                      {m.status === 'in_progress' && to === 'open'
                        ? 'Pause'
                        : MAINTENANCE_ACTIONS[to]}
                    </Button>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <NewRequestDialog
          today={today}
          properties={properties}
          units={units}
          assignees={list.assignees}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

function NewRequestDialog({
  today,
  properties,
  units,
  assignees,
  onClose,
  onSaved,
}: {
  today: string;
  properties: Props['properties'];
  units: Props['units'];
  assignees: MaintenanceList['assignees'];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [propertyId, setPropertyId] = useState(properties[0]?.id ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim();
    setBusy(true);
    setErrors({});
    setError(undefined);
    try {
      await api('/maintenance', {
        method: 'POST',
        body: {
          propertyId,
          unitId: text('unitId') || null,
          title: text('title'),
          description: text('description'),
          priority: text('priority'),
          dueDate: text('dueDate') || null,
          assignedToUserId: text('assignedToUserId') || null,
        },
      });
      onSaved();
    } catch (e) {
      if (e instanceof ApiClientError && Object.keys(e.fieldErrors).length)
        setErrors(e.fieldErrors);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Report a problem">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2">
          <FormField id="mr-title" label="What needs fixing" error={errors.title}>
            <Input
              id="mr-title"
              name="title"
              maxLength={160}
              required
              placeholder="Geyser not heating"
            />
          </FormField>
        </div>
        <FormField id="mr-property" label="Property" error={errors.propertyId}>
          <Select
            id="mr-property"
            value={propertyId}
            onChange={(e) => setPropertyId(e.target.value)}
          >
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="mr-unit" label="Unit (optional)" error={errors.unitId}>
          <Select id="mr-unit" name="unitId" key={propertyId} defaultValue="">
            <option value="">Whole property</option>
            {units
              .filter((u) => u.propertyId === propertyId)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.code} · {u.name}
                </option>
              ))}
          </Select>
        </FormField>
        <FormField id="mr-priority" label="Priority" error={errors.priority}>
          <Select id="mr-priority" name="priority" defaultValue="medium">
            {Object.entries(PRIORITY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="mr-due" label="Fix by (optional)" error={errors.dueDate}>
          <Input id="mr-due" name="dueDate" type="date" min={today} />
        </FormField>
        <FormField id="mr-who" label="Who (optional)" error={errors.assignedToUserId}>
          <Select id="mr-who" name="assignedToUserId" defaultValue="">
            <option value="">Not assigned</option>
            {assignees.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </FormField>
        <div className="sm:col-span-2">
          <FormField id="mr-desc" label="Details (optional)" error={errors.description}>
            <Textarea id="mr-desc" name="description" rows={3} maxLength={2000} />
          </FormField>
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-2">
          To stop the unit being booked while it is repaired, add a maintenance block in the
          Calendar.
        </p>
        {error ? (
          <div className="sm:col-span-2">
            <Alert variant="error">{error}</Alert>
          </div>
        ) : null}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Add request'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
