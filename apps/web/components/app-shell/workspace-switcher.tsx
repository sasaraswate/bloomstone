'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Select } from '@/components/ui/input';
import { api } from '@/lib/api';
import type { Me } from '@/lib/me';

/**
 * Shown only to users who belong to more than one workspace (playbook Prompt 4). The API
 * verifies membership on the switch and again on every request.
 */
export function WorkspaceSwitcher({ me }: { me: Me }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const current = me.currentWorkspace;
  if (!current) return null;

  if (me.workspaces.length < 2) {
    return <span className="truncate text-sm font-medium">{current.name}</span>;
  }

  async function onChange(id: string) {
    setPending(true);
    try {
      await api('/workspaces/select', { method: 'POST', body: { workspaceId: id } });
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <label className="flex min-w-0 items-center gap-2 text-sm">
      <span className="sr-only">Workspace</span>
      <Select
        value={current.id}
        disabled={pending}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 max-w-56 truncate"
        aria-label="Switch workspace"
      >
        {me.workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </Select>
    </label>
  );
}
