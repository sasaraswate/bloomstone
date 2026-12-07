'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { api, errorMessage } from '@/lib/api';

/**
 * Erase a guest's personal data on request (India DPDP Act 2023). Owners and admins only;
 * the API refuses while the guest has a stay that is not finished.
 */
export function EraseGuest({ guestId, guestName }: { guestId: string; guestName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();

  async function erase() {
    setBusy(true);
    setMsg(undefined);
    try {
      await api(`/guests/${guestId}/erase`, { method: 'POST', body: {} });
      setOpen(false);
      router.refresh();
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="mt-4"
        onClick={() => {
          setMsg(undefined);
          setOpen(true);
        }}
      >
        Erase guest’s personal data
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={`Erase ${guestName}’s personal data?`}
        description="Use this when a guest asks for their data to be deleted. It cannot be undone."
        className="max-w-md"
      >
        <div className="flex flex-col gap-4 text-sm">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Removes the guest’s name, phone, email and country, the notes on their bookings and
              payments, and channel messages that mention them.
            </li>
            <li>Keeps every booking’s dates and amounts, which are needed for your accounts.</li>
            <li>Applies to all of this guest’s bookings in this workspace.</li>
          </ul>
          {msg ? <Alert variant="error">{msg}</Alert> : null}
          <div className="flex gap-2">
            <Button variant="destructive" disabled={busy} onClick={erase}>
              {busy ? 'Erasing…' : 'Erase permanently'}
            </Button>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Keep
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
