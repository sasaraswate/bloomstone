'use client';

import { PlusIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import type { Account, ChannelInfo } from '@/lib/channels';

export function AddConnection({ channels }: { channels: ChannelInfo[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [channelKey, setChannelKey] = useState(channels[0]?.key ?? '');
  const [displayName, setDisplayName] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const chosen = channels.find((c) => c.key === channelKey);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError(undefined);
    try {
      const a = await api<Account>('/channels/accounts', {
        method: 'POST',
        body: { channelKey, displayName },
      });
      router.push(`/channels/${a.id}`);
    } catch (e2) {
      setError(errorMessage(e2));
      if (e2 instanceof ApiClientError) setErrors(e2.fieldErrors);
      setBusy(false);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <PlusIcon aria-hidden="true" /> Add connection
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Add connection"
        description="Only channels with a working connector are listed."
      >
        <form onSubmit={submit} className="flex flex-col gap-4">
          {error ? <Alert variant="error">{error}</Alert> : null}
          <FormField id="conn-channel" label="Channel" error={errors.channelKey}>
            <Select
              id="conn-channel"
              value={channelKey}
              onChange={(e) => setChannelKey(e.target.value)}
            >
              {channels.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}
                </option>
              ))}
            </Select>
          </FormField>
          {chosen ? <p className="text-sm text-muted-foreground">{chosen.summary}</p> : null}
          <FormField
            id="conn-name"
            label="Name"
            hint="For your team, e.g. the account or brand it belongs to."
            error={errors.displayName}
          >
            <Input
              id="conn-name"
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Adding…' : 'Add connection'}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
