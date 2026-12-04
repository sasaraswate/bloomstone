'use client';

import { ChevronRightIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { api, errorMessage } from '@/lib/api';
import { ROLE_LABELS, type Me } from '@/lib/me';

export function WorkspaceChooser({ workspaces }: { workspaces: Me['workspaces'] }) {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<string>();

  async function choose(id: string) {
    setPending(id);
    setError(undefined);
    try {
      await api('/workspaces/select', { method: 'POST', body: { workspaceId: id } });
      router.replace('/dashboard');
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      setPending(undefined);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <ul className="flex flex-col gap-2">
        {workspaces.map((w) => (
          <li key={w.id}>
            <button
              type="button"
              onClick={() => choose(w.id)}
              disabled={Boolean(pending)}
              className="flex w-full items-center justify-between gap-3 rounded-md border bg-card px-4 py-3 text-left hover:bg-accent disabled:opacity-60"
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{w.name}</span>
                <span className="text-xs text-muted-foreground">{ROLE_LABELS[w.role]}</span>
              </span>
              <span className="flex items-center gap-2">
                {w.isDemo ? <Badge variant="warning">Demo</Badge> : null}
                <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
