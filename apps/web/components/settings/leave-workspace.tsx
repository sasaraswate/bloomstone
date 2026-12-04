'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';

export function LeaveWorkspace({ name }: { name: string }) {
  const router = useRouter();
  const [error, setError] = useState<string>();
  return (
    <div className="flex flex-col gap-2">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <Button
        variant="outline"
        className="self-start text-destructive"
        onClick={async () => {
          if (
            !window.confirm(`Leave ${name}? You will lose access until someone invites you again.`)
          )
            return;
          try {
            await api('/members/me', { method: 'DELETE' });
            router.replace('/');
            router.refresh();
          } catch (e) {
            setError(errorMessage(e));
          }
        }}
      >
        Leave this workspace
      </Button>
    </div>
  );
}
