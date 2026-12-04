'use client';

import { DatabaseIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';

/** Copies the sample pilot inventory (demo data) into the workspace. Never overwrites. */
export function LoadSampleButton({ variant = 'outline' }: { variant?: 'outline' | 'default' }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  return (
    <div className="flex flex-col gap-1">
      <Button
        type="button"
        size="sm"
        variant={variant}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setMsg(undefined);
          try {
            const r = await api<{ created: string[]; skipped: string[] }>('/properties/sample', {
              method: 'POST',
            });
            setMsg(
              r.created.length
                ? `Added ${r.created.length} sample propert${r.created.length === 1 ? 'y' : 'ies'}.`
                : 'The sample properties are already in this workspace.',
            );
            router.push('/properties');
            router.refresh();
          } catch (e) {
            setMsg(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DatabaseIcon aria-hidden="true" />
        {busy ? 'Loading…' : 'Load sample inventory'}
      </Button>
      {msg ? (
        <p role="status" className="text-xs text-muted-foreground">
          {msg}
        </p>
      ) : null}
    </div>
  );
}
