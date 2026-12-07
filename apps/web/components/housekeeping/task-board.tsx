'use client';

import { AlertTriangleIcon, PlusIcon, SparklesIcon } from 'lucide-react';
import Link from 'next/link';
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
  isSameDayTurnover,
  TASK_ACTIONS,
  TASK_STATUS_LABELS,
  TASK_STATUS_VARIANTS,
  TASK_TYPE_LABELS,
  taskActions,
  type Task,
  type TaskList,
  type TaskStatus,
} from '@/lib/housekeeping';

interface Props {
  list: TaskList;
  today: string;
  meId: string;
  canWrite: boolean;
  canInspect: boolean;
  units: { id: string; code: string; name: string; propertyName: string }[];
}

/** Tasks grouped by due date, with assignment and status buttons. */
export function TaskBoard({ list, today, meId, canWrite, canInspect, units }: Props) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const groups = new Map<string, Task[]>();
  for (const t of list.items) {
    const key =
      t.dueDate < today && ['pending', 'assigned', 'in_progress'].includes(t.status)
        ? 'overdue'
        : t.dueDate;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }

  const act = async (t: Task, run: () => Promise<unknown>) => {
    setBusy(t.id);
    setError(undefined);
    try {
      await run();
      router.refresh();
    } catch (e) {
      setError(`${t.unitCode}: ${errorMessage(e)}`);
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section aria-labelledby="tasks-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="tasks-heading" className="text-lg font-semibold">
          {list.items.length} task{list.items.length === 1 ? '' : 's'}
        </h2>
        {canWrite ? (
          <Button type="button" size="sm" onClick={() => setAdding(true)} disabled={!units.length}>
            <PlusIcon aria-hidden="true" /> New task
          </Button>
        ) : null}
      </div>
      {error ? <Alert variant="error">{error}</Alert> : null}
      {list.items.length === 0 ? (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          Nothing to do in this period. Checkout cleans appear here as soon as a booking is
          confirmed.
        </p>
      ) : null}
      {[...groups.entries()].map(([key, tasks]) => (
        <section
          key={key}
          aria-label={key === 'overdue' ? 'Overdue' : dueLabel(key, today)}
          className="flex flex-col gap-2"
        >
          <h3 className={`text-sm font-semibold ${key === 'overdue' ? 'text-destructive' : ''}`}>
            {key === 'overdue' ? 'Overdue' : dueLabel(key, today)}
          </h3>
          <ul className="flex flex-col divide-y rounded-lg border bg-card">
            {tasks.map((t) => (
              <li
                key={t.id}
                className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {t.unitCode} · {TASK_TYPE_LABELS[t.taskType]}
                    </span>
                    <Badge variant={TASK_STATUS_VARIANTS[t.status]}>
                      {TASK_STATUS_LABELS[t.status]}
                    </Badge>
                    {isSameDayTurnover(t) &&
                    !['completed', 'inspected', 'cancelled'].includes(t.status) ? (
                      <Badge variant="warning">
                        <AlertTriangleIcon className="size-3" aria-hidden="true" /> Guest arrives
                        same day
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {t.propertyName} · {t.unitName}
                    {key === 'overdue'
                      ? ` · was due ${dueLabel(t.dueDate, today).replace('Overdue · ', '')}`
                      : ''}
                  </p>
                  {t.bookingReference ? (
                    <p className="text-sm">
                      After{' '}
                      <Link href={`/bookings/${t.bookingId}`} className="underline">
                        {t.bookingReference}
                      </Link>
                      {t.guestName ? ` (${t.guestName})` : ''} checks out
                      {t.nextCheckIn ? ` · next arrival ${dueLabel(t.nextCheckIn, today)}` : ''}
                    </p>
                  ) : t.nextCheckIn ? (
                    <p className="text-sm">Next arrival {dueLabel(t.nextCheckIn, today)}</p>
                  ) : null}
                  {t.notes ? <p className="text-sm text-muted-foreground">{t.notes}</p> : null}
                  {t.status === 'inspected' && t.inspectedByName ? (
                    <p className="text-xs text-muted-foreground">
                      <SparklesIcon className="mr-1 inline size-3" aria-hidden="true" />
                      Inspected by {t.inspectedByName}
                    </p>
                  ) : null}
                </div>
                {canWrite ? (
                  <div className="flex flex-wrap items-center gap-2 md:justify-end">
                    {!['inspected', 'cancelled'].includes(t.status) ? (
                      <>
                        <label htmlFor={`who-${t.id}`} className="sr-only">
                          Who does {t.unitCode} {TASK_TYPE_LABELS[t.taskType]}
                        </label>
                        <Select
                          id={`who-${t.id}`}
                          className="w-40"
                          value={t.assignedToUserId ?? ''}
                          disabled={busy === t.id}
                          onChange={(e) =>
                            act(t, () =>
                              api(`/housekeeping/tasks/${t.id}`, {
                                method: 'PATCH',
                                body: { assignedToUserId: e.target.value || null },
                              }),
                            )
                          }
                        >
                          <option value="">Not assigned</option>
                          {list.assignees.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.id === meId ? `${a.name} (me)` : a.name}
                            </option>
                          ))}
                        </Select>
                      </>
                    ) : null}
                    {taskActions(t, list.transitions, canInspect).map((to: TaskStatus) => (
                      <Button
                        key={to}
                        type="button"
                        size="sm"
                        variant={
                          to === 'cancelled' || to === 'pending' || to === 'assigned'
                            ? 'ghost'
                            : 'outline'
                        }
                        disabled={busy === t.id}
                        onClick={() =>
                          act(t, () =>
                            api(`/housekeeping/tasks/${t.id}/status`, {
                              method: 'POST',
                              body: { status: to },
                            }),
                          )
                        }
                        aria-label={`${TASK_ACTIONS[to]}: ${t.unitCode} ${TASK_TYPE_LABELS[t.taskType]}`}
                      >
                        {t.status === 'cancelled' && to === 'pending'
                          ? 'Reopen'
                          : t.status === 'completed' && to === 'in_progress'
                            ? 'Reopen'
                            : t.status === 'inspected' && to === 'completed'
                              ? 'Undo inspection'
                              : TASK_ACTIONS[to]}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {adding ? (
        <NewTaskDialog
          today={today}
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

function NewTaskDialog({
  today,
  units,
  assignees,
  onClose,
  onSaved,
}: {
  today: string;
  units: Props['units'];
  assignees: TaskList['assignees'];
  onClose: () => void;
  onSaved: () => void;
}) {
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
      await api('/housekeeping/tasks', {
        method: 'POST',
        body: {
          unitId: text('unitId'),
          taskType: text('taskType'),
          dueDate: text('dueDate'),
          notes: text('notes'),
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
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="New task"
      description="For deep cleans, inspections and other jobs. Checkout cleans are created from bookings."
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <FormField id="nt-unit" label="Unit" error={errors.unitId}>
          <Select id="nt-unit" name="unitId" required>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code} · {u.name} ({u.propertyName})
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="nt-type" label="Task" error={errors.taskType}>
          <Select id="nt-type" name="taskType" defaultValue="deep_clean">
            <option value="deep_clean">Deep clean</option>
            <option value="inspection">Inspection</option>
            <option value="other">Other task</option>
          </Select>
        </FormField>
        <FormField id="nt-due" label="Due date" error={errors.dueDate}>
          <Input id="nt-due" name="dueDate" type="date" defaultValue={today} required />
        </FormField>
        <FormField id="nt-who" label="Who (optional)" error={errors.assignedToUserId}>
          <Select id="nt-who" name="assignedToUserId" defaultValue="">
            <option value="">Not assigned</option>
            {assignees.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </FormField>
        <div className="sm:col-span-2">
          <FormField id="nt-notes" label="Notes (optional)" error={errors.notes}>
            <Textarea id="nt-notes" name="notes" rows={2} maxLength={1000} />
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
            {busy ? 'Adding…' : 'Add task'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
