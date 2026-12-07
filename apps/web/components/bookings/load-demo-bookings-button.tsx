'use client';

import { DatabaseIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';

/** Adds the demo reservations to the sample units (editable demo data; never duplicates). */
export function LoadDemoBookingsButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  return (
    <div className="flex flex-col gap-1">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setMsg(undefined);
          try {
            const r = await api<{ created: string[]; missingUnits: string[] }>('/bookings/sample', {
              method: 'POST',
            });
            setMsg(
              r.created.length
                ? `Added ${r.created.length} demo reservations.`
                : r.missingUnits.length
                  ? 'Load the sample inventory on the Properties page first.'
                  : 'The demo reservations are already here.',
            );
            router.refresh();
          } catch (e) {
            setMsg(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DatabaseIcon aria-hidden="true" />
        {busy ? 'Loading…' : 'Load demo reservations'}
      </Button>
      {msg ? (
        <p role="status" className="text-xs text-muted-foreground">
          {msg}
        </p>
      ) : null}
    </div>
  );
}
