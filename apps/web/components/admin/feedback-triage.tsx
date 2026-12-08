'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { FEEDBACK_STATUS_LABELS, type AdminFeedback, type FeedbackStatus } from '@/lib/feedback';

/** Move one feedback item through new → reviewed → closed, with a note the customer sees. */
export function FeedbackTriage({ item }: { item: AdminFeedback }) {
  const router = useRouter();
  const [status, setStatus] = useState<FeedbackStatus>(item.status);
  const [note, setNote] = useState(item.teamNote ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setPending(true);
    setError(null);
    try {
      await api(`/platform/feedback/${item.id}`, {
        method: 'PATCH',
        body: { status, teamNote: note.trim() || null },
      });
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs font-medium">
          Status
          <Select
            value={status}
            onChange={(e) => setStatus(e.target.value as FeedbackStatus)}
            className="w-36"
          >
            {Object.entries(FEEDBACK_STATUS_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex min-w-60 flex-1 flex-col gap-1 text-xs font-medium">
          Note (the customer's owners and admins see this)
          <Textarea
            rows={1}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <Button size="sm" onClick={save} disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}
