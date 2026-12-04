'use client';

import { MailCheckIcon, SendIcon, Trash2Icon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/format';

type Security = 'tls' | 'starttls' | 'none';

export interface EmailSettingsResponse {
  settings: {
    enabled: boolean;
    provider: string;
    host: string;
    port: number;
    security: Security;
    username: string | null;
    passwordSet: boolean;
    fromEmail: string;
    fromName: string | null;
    replyTo: string | null;
    lastTestAt: string | null;
    lastTestOk: boolean | null;
    lastTestError: string | null;
  } | null;
  presets: Record<string, { label: string; host: string; port: number; security: Security }>;
  system: { transport: 'smtp' | 'log' | 'none'; delivers: boolean };
  allowUnencrypted: boolean;
}

const SECURITY_LABELS: Record<Security, string> = {
  tls: 'SSL/TLS (usually port 465)',
  starttls: 'STARTTLS (usually port 587)',
  none: 'None (local test servers only)',
};

const GOOGLE = new Set(['gmail', 'google_workspace']);

/**
 * Settings → Email: the workspace's own outgoing email (SMTP), e.g. its Gmail account.
 * Used for workspace emails (team invitations now, guest messages later).
 */
export function EmailSection({
  initial,
  myEmail,
}: {
  initial: EmailSettingsResponse;
  myEmail: string;
}) {
  const router = useRouter();
  const s = initial.settings;
  const [form, setForm] = useState({
    enabled: s?.enabled ?? true,
    provider: s?.provider ?? 'gmail',
    host: s?.host ?? initial.presets.gmail?.host ?? '',
    port: String(s?.port ?? initial.presets.gmail?.port ?? 465),
    security: (s?.security ?? initial.presets.gmail?.security ?? 'tls') as Security,
    username: s?.username ?? '',
    password: '',
    fromEmail: s?.fromEmail ?? '',
    fromName: s?.fromName ?? '',
    replyTo: s?.replyTo ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ variant: 'error' | 'success' | 'info'; text: string }>();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm({ ...form, [k]: e.target.value });
    setDirty(true);
  };

  function choosePreset(key: string) {
    const p = initial.presets[key];
    setDirty(true);
    if (!p || key === 'custom') return setForm({ ...form, provider: key });
    setForm({ ...form, provider: key, host: p.host, port: String(p.port), security: p.security });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setMsg(undefined);
    const username =
      form.username.trim() || (GOOGLE.has(form.provider) ? form.fromEmail.trim() : '');
    try {
      await api('/email-settings', {
        method: 'PUT',
        body: {
          enabled: form.enabled,
          provider: form.provider,
          host: form.host,
          port: Number(form.port),
          security: form.security,
          username,
          ...(form.password ? { password: form.password } : {}),
          fromEmail: form.fromEmail,
          fromName: form.fromName,
          replyTo: form.replyTo,
        },
      });
      setForm({ ...form, username, password: '' });
      setDirty(false);
      setMsg({ variant: 'success', text: 'Saved. Send a test email to check it works.' });
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) setErrors(err.fieldErrors);
      setMsg({ variant: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setMsg(undefined);
    try {
      const r = await api<{ ok: boolean; error: string | null; sentTo: string }>(
        '/email-settings/test',
        { method: 'POST' },
      );
      setMsg(
        r.ok
          ? {
              variant: 'success',
              text: `Test email sent to ${r.sentTo}. Check that inbox (and spam).`,
            }
          : { variant: 'error', text: r.error ?? 'The test failed.' },
      );
      router.refresh();
    } catch (err) {
      setMsg({ variant: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm('Remove the email settings and the saved password?')) return;
    setBusy(true);
    try {
      await api('/email-settings', { method: 'DELETE' });
      setMsg({ variant: 'info', text: 'Email settings removed.' });
      router.refresh();
    } catch (err) {
      setMsg({ variant: 'error', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  const fallbackText =
    initial.system.transport === 'smtp'
      ? 'go through the system email server'
      : initial.system.transport === 'log'
        ? 'are not sent (development: they are written to the server log)'
        : 'are not sent; invitation links can still be copied and shared';

  return (
    <form onSubmit={save} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Status:</span>
        {s?.enabled ? (
          <Badge variant="success">Sending from {s.fromEmail}</Badge>
        ) : s ? (
          <Badge variant="outline">Saved, switched off</Badge>
        ) : (
          <Badge variant="warning">Not set up</Badge>
        )}
        {s?.lastTestAt ? (
          <span className="text-muted-foreground">
            Last test {formatDate(s.lastTestAt)}:{' '}
            {s.lastTestOk ? 'passed' : `failed${s.lastTestError ? `: ${s.lastTestError}` : ''}`}
          </span>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        When this is off or not set up, workspace emails {fallbackText}.
      </p>
      {msg ? <Alert variant={msg.variant}>{msg.text}</Alert> : null}

      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="accent-primary"
          checked={form.enabled}
          onChange={(e) => {
            setForm({ ...form, enabled: e.target.checked });
            setDirty(true);
          }}
        />
        Send workspace emails through this account
      </label>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="em-provider" label="Email provider">
          <Select
            id="em-provider"
            value={form.provider}
            onChange={(e) => choosePreset(e.target.value)}
          >
            {Object.entries(initial.presets).map(([k, p]) => (
              <option key={k} value={k}>
                {p.label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField id="em-host" label="SMTP server" error={errors.host}>
          <Input
            id="em-host"
            value={form.host}
            onChange={set('host')}
            required
            placeholder="smtp.gmail.com"
            aria-invalid={errors.host ? true : undefined}
          />
        </FormField>
        <FormField id="em-port" label="Port" error={errors.port}>
          <Input
            id="em-port"
            type="number"
            min={1}
            max={65535}
            value={form.port}
            onChange={set('port')}
            required
            aria-invalid={errors.port ? true : undefined}
          />
        </FormField>
        <FormField id="em-security" label="Encryption" error={errors.security}>
          <Select id="em-security" value={form.security} onChange={set('security')}>
            {(Object.keys(SECURITY_LABELS) as Security[])
              .filter((k) => k !== 'none' || initial.allowUnencrypted || form.security === 'none')
              .map((k) => (
                <option key={k} value={k}>
                  {SECURITY_LABELS[k]}
                </option>
              ))}
          </Select>
        </FormField>
        <FormField
          id="em-from"
          label="Send from (email)"
          hint={
            GOOGLE.has(form.provider)
              ? 'Your Gmail / Google Workspace address, or an alias verified in Gmail.'
              : undefined
          }
          error={errors.fromEmail}
        >
          <Input
            id="em-from"
            type="email"
            value={form.fromEmail}
            onChange={set('fromEmail')}
            required
            placeholder="stays@yourdomain.com"
            aria-invalid={errors.fromEmail ? true : undefined}
          />
        </FormField>
        <FormField
          id="em-from-name"
          label="Sender name"
          hint="Shown in the inbox, e.g. your business name."
          error={errors.fromName}
        >
          <Input
            id="em-from-name"
            value={form.fromName}
            onChange={set('fromName')}
            maxLength={100}
          />
        </FormField>
        <FormField
          id="em-user"
          label="Username"
          hint={
            GOOGLE.has(form.provider)
              ? 'Usually the same as the address above; filled in for you if left blank.'
              : 'Leave blank if the server needs no login.'
          }
          error={errors.username}
        >
          <Input
            id="em-user"
            value={form.username}
            onChange={set('username')}
            autoComplete="off"
            maxLength={254}
          />
        </FormField>
        <FormField
          id="em-pass"
          label={GOOGLE.has(form.provider) ? 'App Password' : 'Password'}
          hint={
            s?.passwordSet
              ? 'Saved (hidden). Leave blank to keep it.'
              : 'Stored encrypted; never shown again.'
          }
          error={errors.password}
        >
          <Input
            id="em-pass"
            type="password"
            value={form.password}
            onChange={set('password')}
            autoComplete="new-password"
            maxLength={512}
            placeholder={s?.passwordSet ? '••••••••' : ''}
            aria-invalid={errors.password ? true : undefined}
          />
        </FormField>
        <FormField
          id="em-reply"
          label="Reply-to (optional)"
          hint="Where replies go, if not the sender address."
          error={errors.replyTo}
        >
          <Input id="em-reply" type="email" value={form.replyTo} onChange={set('replyTo')} />
        </FormField>
      </div>

      {GOOGLE.has(form.provider) ? (
        <Alert>
          Gmail needs an <strong>App Password</strong>, not your normal password: turn on 2-Step
          Verification, then create one at Google Account → Security → App passwords, and paste the
          16 letters here. Gmail limits sending to about 500 emails a day (Google Workspace: about
          2,000).
        </Alert>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          <MailCheckIcon aria-hidden="true" /> {busy ? 'Saving…' : 'Save email settings'}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={test}
          disabled={busy || !s || dirty}
          title={dirty ? 'Save first' : undefined}
        >
          <SendIcon aria-hidden="true" /> Send test email to {myEmail}
        </Button>
        {s ? (
          <Button type="button" variant="ghost" onClick={remove} disabled={busy}>
            <Trash2Icon aria-hidden="true" /> Remove
          </Button>
        ) : null}
      </div>
    </form>
  );
}
