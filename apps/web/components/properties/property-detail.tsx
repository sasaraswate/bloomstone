'use client';

import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ImageIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import {
  formatMoney,
  generateUnits,
  ratesInOrder,
  UNIT_TYPE_DEFAULTS,
  UNIT_TYPE_LABELS,
  type Amenity,
  type Photo,
  type PropertyDetail,
  type Unit,
  type UnitDraft,
} from '@/lib/properties';
import { AmenityPicker } from './amenity-picker';
import {
  draftFromProperty,
  propertyBody,
  PropertyFields,
  type PropertyDraft,
} from './property-fields';
import { UnitFields } from './unit-fields';

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  async function run(fn: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setError(undefined);
    setFieldErrors({});
    try {
      await fn();
      after?.();
      router.refresh();
      return true;
    } catch (e) {
      if (e instanceof ApiClientError) {
        const fe = e.fieldErrors;
        if (e.code === 'CONFLICT' && (e.details as { field?: string })?.field) {
          fe[(e.details as { field: string }).field] = e.message;
        }
        setFieldErrors(fe);
      }
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, fieldErrors, run, setError };
}

// ------------------------------------------------------------------ property

export function PropertyActions({
  property,
  amenities,
}: {
  property: PropertyDetail;
  amenities: Amenity[];
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<PropertyDraft>(() => draftFromProperty(property));
  const [amenityKeys, setAmenityKeys] = useState(property.amenityKeys);
  const { busy, error, fieldErrors, run } = useAction();
  const archived = property.status === 'archived';

  function openEdit() {
    setDraft(draftFromProperty(property));
    setAmenityKeys(property.amenityKeys);
    setOpen(true);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    await run(
      () =>
        api(`/properties/${property.id}`, {
          method: 'PATCH',
          body: { ...propertyBody(draft, { includeCode: false }), code: draft.code, amenityKeys },
        }),
      () => setOpen(false),
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap gap-2">
        {archived ? (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => run(() => api(`/properties/${property.id}/restore`, { method: 'POST' }))}
          >
            <ArchiveRestoreIcon aria-hidden="true" /> Restore
          </Button>
        ) : (
          <>
            <Button variant="outline" size="sm" onClick={openEdit}>
              <PencilIcon aria-hidden="true" /> Edit
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    `Archive ${property.name} and its units? It will be hidden from lists and new bookings. You can restore it later.`,
                  )
                ) {
                  void run(() => api(`/properties/${property.id}/archive`, { method: 'POST' }));
                }
              }}
            >
              <ArchiveIcon aria-hidden="true" /> Archive
            </Button>
          </>
        )}
      </div>
      {error && !open ? <Alert variant="error">{error}</Alert> : null}

      <Dialog open={open} onOpenChange={setOpen} title={`Edit ${property.name}`}>
        <form onSubmit={save} className="flex flex-col gap-6">
          {error ? <Alert variant="error">{error}</Alert> : null}
          <PropertyFields
            value={draft}
            onChange={setDraft}
            errors={fieldErrors}
            codeHint="Used in CSV files and reports."
          />
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Amenities</h3>
            <AmenityPicker
              id="edit-pa"
              amenities={amenities}
              value={amenityKeys}
              onChange={setAmenityKeys}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

// ------------------------------------------------------------------ units

const STATUS_BADGE = {
  active: { label: 'Active', variant: 'success' },
  inactive: { label: 'Inactive', variant: 'warning' },
  archived: { label: 'Archived', variant: 'outline' },
} as const;

const toDraft = (u: Unit): UnitDraft => ({
  code: u.code,
  name: u.name,
  unitType: u.unitType,
  bedrooms: u.bedrooms,
  bathrooms: u.bathrooms,
  maxGuests: u.maxGuests,
  baseRate: u.baseRate,
  minRate: u.minRate,
  maxRate: u.maxRate,
});

const unitErrors = (fe: Record<string, string>) =>
  Object.fromEntries(Object.entries(fe).map(([k, v]) => [k.replace(/^units\.\d+\./, ''), v]));

export function UnitsSection({
  property,
  amenities,
  canWrite,
}: {
  property: PropertyDetail;
  amenities: Amenity[];
  canWrite: boolean;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Unit | 'new' | null>(null);
  const [draft, setDraft] = useState<UnitDraft>();
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [unitAmenities, setUnitAmenities] = useState<string[]>([]);
  const { busy, error, fieldErrors, run, setError } = useAction();
  const archivedCount = property.units.filter((u) => u.status === 'archived').length;
  const visible = property.units.filter((u) => showArchived || u.status !== 'archived');
  const writable = canWrite && property.status === 'active';
  const label = (k: string) => amenities.find((a) => a.key === k)?.label ?? k;

  function openNew() {
    const last = property.units.at(-1);
    const [next] = generateUnits(
      {
        count: 1,
        codePrefix: last ? last.code.replace(/\d+$/, '') : 'U-',
        startNumber: last ? Number(/\d+$/.exec(last.code)?.[0] ?? 100) + 1 : 101,
        namePrefix: 'Unit',
        unitType: last?.unitType ?? '1bhk',
        ...(last
          ? { bedrooms: last.bedrooms, bathrooms: last.bathrooms, maxGuests: last.maxGuests }
          : UNIT_TYPE_DEFAULTS['1bhk']),
        baseRate: last?.baseRate ?? '',
        minRate: last?.minRate ?? '',
        maxRate: last?.maxRate ?? '',
      },
      property.units.map((u) => u.code),
    );
    setDraft(next);
    setStatus('active');
    setUnitAmenities(last?.amenityKeys ?? []);
    setError(undefined);
    setEditing('new');
  }

  function openEdit(u: Unit) {
    setDraft(toDraft(u));
    setStatus(u.status === 'inactive' ? 'inactive' : 'active');
    setUnitAmenities(u.amenityKeys);
    setError(undefined);
    setEditing(u);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    if (!ratesInOrder(draft.minRate, draft.baseRate, draft.maxRate)) {
      setError('Rates must be numbers with minimum ≤ base ≤ maximum.');
      return;
    }
    const body = { ...draft, status, amenityKeys: unitAmenities };
    await run(
      () =>
        editing === 'new'
          ? api(`/properties/${property.id}/units`, { method: 'POST', body: { units: [body] } })
          : api(`/units/${(editing as Unit).id}`, { method: 'PATCH', body }),
      () => setEditing(null),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {archivedCount > 0 ? (
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              className="accent-primary"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show {archivedCount} archived
          </label>
        ) : (
          <span />
        )}
        {writable ? (
          <Button size="sm" onClick={openNew}>
            <PlusIcon aria-hidden="true" /> Add unit
          </Button>
        ) : null}
      </div>
      {error && editing === null ? <Alert variant="error">{error}</Alert> : null}

      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No units yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Unit</th>
                <th className="hidden px-3 py-2 font-medium sm:table-cell">Type</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">Sleeps</th>
                <th className="px-3 py-2 font-medium">Base rate</th>
                <th className="hidden px-3 py-2 font-medium lg:table-cell">Min – max</th>
                <th className="px-3 py-2 font-medium">Status</th>
                {writable ? (
                  <th className="px-3 py-2">
                    <span className="sr-only">Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y">
              {visible.map((u) => (
                <tr
                  key={u.id}
                  className={u.status === 'archived' ? 'text-muted-foreground' : undefined}
                >
                  <td className="px-3 py-2">
                    <div className="font-medium">{u.name}</div>
                    <div className="font-mono text-xs text-muted-foreground">{u.code}</div>
                    {u.amenityKeys.length ? (
                      <div className="hidden text-xs text-muted-foreground md:block">
                        {u.amenityKeys.map(label).join(' · ')}
                      </div>
                    ) : null}
                  </td>
                  <td className="hidden px-3 py-2 sm:table-cell">
                    {UNIT_TYPE_LABELS[u.unitType]}
                    <div className="text-xs text-muted-foreground">
                      {u.bedrooms} bed · {u.bathrooms.replace(/\.0$/, '')} bath
                    </div>
                  </td>
                  <td className="hidden px-3 py-2 tabular-nums md:table-cell">{u.maxGuests}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {formatMoney(u.baseRate, property.currency)}
                  </td>
                  <td className="hidden px-3 py-2 tabular-nums lg:table-cell">
                    {formatMoney(u.minRate, property.currency)} –{' '}
                    {formatMoney(u.maxRate, property.currency)}
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant={STATUS_BADGE[u.status].variant}>
                      {STATUS_BADGE[u.status].label}
                    </Badge>
                  </td>
                  {writable ? (
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        {u.status === 'archived' ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Restore ${u.code}`}
                            disabled={busy}
                            onClick={() =>
                              run(() => api(`/units/${u.id}/restore`, { method: 'POST' }))
                            }
                          >
                            <ArchiveRestoreIcon />
                          </Button>
                        ) : (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Edit ${u.code}`}
                              onClick={() => openEdit(u)}
                            >
                              <PencilIcon />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Archive ${u.code}`}
                              disabled={busy}
                              onClick={() => {
                                if (
                                  window.confirm(`Archive ${u.name}? You can restore it later.`)
                                ) {
                                  void run(() => api(`/units/${u.id}/archive`, { method: 'POST' }));
                                }
                              }}
                            >
                              <ArchiveIcon />
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === 'new' ? 'Add unit' : `Edit ${editing?.name ?? 'unit'}`}
        description={
          editing === 'new'
            ? 'A default Standard rate plan with manual pricing is created with it.'
            : undefined
        }
      >
        {draft ? (
          <form onSubmit={save} className="flex flex-col gap-5">
            {error ? <Alert variant="error">{error}</Alert> : null}
            <UnitFields
              prefix="unit"
              value={draft}
              onChange={setDraft}
              errors={unitErrors(fieldErrors)}
              currency={property.currency}
            />
            <FormField
              id="unit-status"
              label="Availability"
              hint="Inactive units stay listed but take no new bookings."
            >
              <Select
                id="unit-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </Select>
            </FormField>
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Unit amenities</h3>
              <AmenityPicker
                id="unit-am"
                amenities={amenities}
                value={unitAmenities}
                onChange={setUnitAmenities}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving…' : editing === 'new' ? 'Add unit' : 'Save changes'}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  );
}

// ------------------------------------------------------------------ photos

export function PhotosSection({
  property,
  canWrite,
}: {
  property: PropertyDetail;
  canWrite: boolean;
}) {
  const { busy, error, run } = useAction();
  const [caption, setCaption] = useState('');
  const [unitId, setUnitId] = useState('');
  const unitName = (id: string | null) => property.units.find((u) => u.id === id)?.name;
  const writable = canWrite && property.status === 'active';

  async function add(e: FormEvent) {
    e.preventDefault();
    await run(
      () =>
        api(`/properties/${property.id}/photos`, {
          method: 'POST',
          body: {
            caption,
            unitId: unitId || null,
            sortOrder: property.photos.length,
          },
        }),
      () => setCaption(''),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        Photo storage is not set up yet, so photos are placeholders: you can plan captions and order
        now, and attach the image files once storage is configured.
      </Alert>
      {error ? <Alert variant="error">{error}</Alert> : null}
      {property.photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">No photos yet.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {property.photos.map((p: Photo) => (
            <li key={p.id} className="flex flex-col overflow-hidden rounded-lg border">
              <div
                className="flex aspect-[4/3] items-center justify-center bg-muted text-muted-foreground"
                aria-hidden="true"
              >
                <ImageIcon className="size-8" />
              </div>
              <div className="flex items-start gap-2 p-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{p.caption ?? 'Untitled'}</p>
                  <p className="truncate text-muted-foreground">
                    {p.unitId ? unitName(p.unitId) : 'Whole property'} · placeholder
                  </p>
                </div>
                {writable ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Remove photo ${p.caption ?? ''}`}
                    disabled={busy}
                    onClick={() => run(() => api(`/photos/${p.id}`, { method: 'DELETE' }))}
                  >
                    <Trash2Icon />
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {writable ? (
        <form onSubmit={add} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <FormField id="ph-caption" label="Caption">
            <Input
              id="ph-caption"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              maxLength={200}
              placeholder="e.g. Living room"
            />
          </FormField>
          <FormField id="ph-unit" label="Shows">
            <Select id="ph-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
              <option value="">Whole property</option>
              {property.units
                .filter((u) => u.status !== 'archived')
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </Select>
          </FormField>
          <Button type="submit" variant="secondary" disabled={busy}>
            <PlusIcon aria-hidden="true" /> Add placeholder
          </Button>
        </form>
      ) : null}
    </div>
  );
}
