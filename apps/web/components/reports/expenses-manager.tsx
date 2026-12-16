'use client';

import { DatabaseIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import { formatMoney } from '@/lib/properties';
import { categoryLabel, EXPENSE_CATEGORIES, type Expense } from '@/lib/reports';

interface Props {
  items: Expense[];
  /** Can add expenses (expenses.record). */
  canAdd: boolean;
  /** Can change or delete anyone's expense and load demo data (finance.write). */
  canChangeAny: boolean;
  /** Signed-in member: without canChangeAny they change only expenses they added. */
  currentUserId: string;
  /** Show who added each expense (members who see everyone's expenses). */
  showAddedBy: boolean;
  today: string;
  properties: { id: string; name: string; currency: string }[];
  units: { id: string; code: string; name: string; propertyId: string }[];
}

const shortDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * Expense list with add / edit / delete dialogs. Staff change their own expenses; owners and
 * admins change any (the API enforces the same rule).
 */
export function ExpensesManager({
  items,
  canAdd,
  canChangeAny,
  currentUserId,
  showAddedBy,
  today,
  properties,
  units,
}: Props) {
  const canChange = (e: Expense) => canChangeAny || e.createdByUserId === currentUserId;
  const anyChangeable = items.some(canChange);
  const router = useRouter();
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const loadSample = async () => {
    setBusy(true);
    setNotice(undefined);
    try {
      const r = await api<{ created: number; skipped: boolean }>('/expenses/sample', {
        method: 'POST',
      });
      setNotice(
        r.skipped
          ? 'The demo expenses are already here.'
          : r.created
            ? `Added ${r.created} demo expenses (editable examples, not real costs).`
            : 'Load the sample inventory on the Properties page first.',
      );
      router.refresh();
    } catch (e) {
      setNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    setError(undefined);
    try {
      await api(`/expenses/${deleting.id}`, { method: 'DELETE' });
      setNotice(
        `Deleted the ${categoryLabel(deleting.category).toLowerCase()} expense of ${formatMoney(deleting.amount, deleting.currency)}.`,
      );
      setDeleting(null);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div>
          <CardTitle>Expenses</CardTitle>
          <CardDescription>
            {items.length} in this period. OTA commission on bookings is already deducted in
            reports: record only other commissions here.
          </CardDescription>
        </div>
        {canAdd ? (
          <div className="flex flex-wrap gap-2">
            {canChangeAny ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={loadSample}
              >
                <DatabaseIcon aria-hidden="true" /> Load demo expenses
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={() => setEditing('new')}
              disabled={!properties.length}
            >
              <PlusIcon aria-hidden="true" /> Add expense
            </Button>
          </div>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {notice ? <Alert>{notice}</Alert> : null}
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No expenses in this period.{' '}
            {canAdd ? 'Add rent, utilities, cleaning and other costs to see operating profit.' : ''}
          </p>
        ) : (
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="w-full min-w-[40rem] text-sm" aria-label="Expenses">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground [&_th]:py-2 [&_th]:font-medium">
                  <th scope="col">Date</th>
                  <th scope="col">Category</th>
                  <th scope="col">Property</th>
                  <th scope="col">Vendor and notes</th>
                  {showAddedBy ? <th scope="col">Added by</th> : null}
                  <th scope="col" className="text-right">
                    Amount
                  </th>
                  {anyChangeable ? (
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="[&_td]:py-2 [&_tr]:border-b">
                {items.map((e) => (
                  <tr key={e.id} className="align-top">
                    <td className="whitespace-nowrap tabular-nums">{shortDate(e.expenseDate)}</td>
                    <td>
                      {categoryLabel(e.category)}
                      {e.isDemo ? (
                        <Badge variant="outline" className="ml-2">
                          Demo
                        </Badge>
                      ) : null}
                    </td>
                    <td>
                      {e.propertyName}
                      {e.unitCode ? (
                        <span className="text-muted-foreground"> · {e.unitCode}</span>
                      ) : null}
                    </td>
                    <td className="max-w-xs">
                      <span>{e.vendor ?? '–'}</span>
                      {e.receiptRef ? (
                        <span className="text-muted-foreground"> · receipt {e.receiptRef}</span>
                      ) : null}
                      {e.notes ? (
                        <span className="block text-xs text-muted-foreground">{e.notes}</span>
                      ) : null}
                    </td>
                    {showAddedBy ? (
                      <td className="whitespace-nowrap">
                        {e.createdByUserId === currentUserId ? 'You' : (e.createdByName ?? '–')}
                      </td>
                    ) : null}
                    <td className="text-right tabular-nums">{formatMoney(e.amount, e.currency)}</td>
                    {anyChangeable && !canChange(e) ? <td /> : null}
                    {canChange(e) ? (
                      <td className="whitespace-nowrap text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditing(e)}
                          aria-label={`Edit ${categoryLabel(e.category)} expense of ${e.expenseDate}`}
                        >
                          <PencilIcon aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setError(undefined);
                            setDeleting(e);
                          }}
                          aria-label={`Delete ${categoryLabel(e.category)} expense of ${e.expenseDate}`}
                        >
                          <Trash2Icon aria-hidden="true" />
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      {editing ? (
        <ExpenseDialog
          expense={editing === 'new' ? null : editing}
          today={today}
          properties={properties}
          units={units}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            setNotice(msg);
            router.refresh();
          }}
        />
      ) : null}

      <Dialog
        open={Boolean(deleting)}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this expense?"
        description="It is removed from reports. The audit log keeps a record of what was deleted."
      >
        {deleting ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm">
              {categoryLabel(deleting.category)} · {deleting.propertyName} ·{' '}
              {shortDate(deleting.expenseDate)} ·{' '}
              <strong>{formatMoney(deleting.amount, deleting.currency)}</strong>
            </p>
            {error ? <Alert variant="error">{error}</Alert> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDeleting(null)}>
                Keep it
              </Button>
              <Button type="button" variant="destructive" disabled={busy} onClick={remove}>
                Delete expense
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </Card>
  );
}

function ExpenseDialog({
  expense,
  today,
  properties,
  units,
  onClose,
  onSaved,
}: {
  expense: Expense | null;
  today: string;
  properties: Props['properties'];
  units: Props['units'];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [propertyId, setPropertyId] = useState(expense?.propertyId ?? properties[0]?.id ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const currency = properties.find((p) => p.id === propertyId)?.currency ?? 'INR';
  const propertyUnits = units.filter((u) => u.propertyId === propertyId);

  const submit = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim();
    const body = {
      propertyId,
      unitId: text('unitId') || null,
      category: text('category'),
      amount: text('amount'),
      expenseDate: text('expenseDate'),
      vendor: text('vendor'),
      receiptRef: text('receiptRef'),
      notes: text('notes'),
    };
    setBusy(true);
    setErrors({});
    setError(undefined);
    try {
      await api(expense ? `/expenses/${expense.id}` : '/expenses', {
        method: expense ? 'PATCH' : 'POST',
        body,
      });
      onSaved(
        expense
          ? 'Expense saved.'
          : `Added ${formatMoney(body.amount.replace(/,/g, ''), currency)} ${categoryLabel(body.category).toLowerCase()}.`,
      );
    } catch (e) {
      if (e instanceof ApiClientError && Object.keys(e.fieldErrors).length) {
        setErrors(e.fieldErrors);
      } else {
        setError(errorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={expense ? 'Edit expense' : 'Add expense'}
      description="Amounts are in the property's currency. Attach a receipt number or file reference if you have one."
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <FormField id="ex-property" label="Property" error={errors.propertyId}>
          <Select
            id="ex-property"
            value={propertyId}
            onChange={(e) => setPropertyId(e.target.value)}
            required
          >
            {properties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="ex-unit" label="Unit (optional)" error={errors.unitId}>
          <Select
            id="ex-unit"
            name="unitId"
            key={propertyId}
            defaultValue={expense?.propertyId === propertyId ? (expense.unitId ?? '') : ''}
          >
            <option value="">Whole property</option>
            {propertyUnits.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code} · {u.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="ex-category" label="Category" error={errors.category}>
          <Select id="ex-category" name="category" defaultValue={expense?.category ?? 'utilities'}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="ex-amount" label={`Amount (${currency})`} error={errors.amount}>
          <Input
            id="ex-amount"
            name="amount"
            inputMode="decimal"
            defaultValue={expense?.amount ?? ''}
            placeholder="2500"
            required
            aria-invalid={Boolean(errors.amount)}
          />
        </FormField>
        <FormField id="ex-date" label="Date" error={errors.expenseDate}>
          <Input
            id="ex-date"
            name="expenseDate"
            type="date"
            defaultValue={expense?.expenseDate ?? today}
            required
          />
        </FormField>
        <FormField id="ex-vendor" label="Vendor (optional)" error={errors.vendor}>
          <Input
            id="ex-vendor"
            name="vendor"
            maxLength={120}
            defaultValue={expense?.vendor ?? ''}
          />
        </FormField>
        <FormField
          id="ex-receipt"
          label="Receipt reference (optional)"
          hint="Invoice number or where the receipt is kept."
          error={errors.receiptRef}
        >
          <Input
            id="ex-receipt"
            name="receiptRef"
            maxLength={200}
            defaultValue={expense?.receiptRef ?? ''}
          />
        </FormField>
        <div className="sm:col-span-2">
          <FormField id="ex-notes" label="Notes (optional)" error={errors.notes}>
            <Textarea
              id="ex-notes"
              name="notes"
              maxLength={1000}
              rows={2}
              defaultValue={expense?.notes ?? ''}
            />
          </FormField>
        </div>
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
            {busy ? 'Saving…' : expense ? 'Save expense' : 'Add expense'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
