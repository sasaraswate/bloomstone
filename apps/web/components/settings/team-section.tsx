'use client';

import { CopyIcon, Trash2Icon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { api, ApiClientError, errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { hasPermission, ROLE_DESCRIPTIONS, ROLE_LABELS, type Me, type Role } from '@/lib/me';
import type { Invitation, Member } from './types';

const INVITABLE: Role[] = ['admin', 'manager', 'operations', 'read_only'];

export function TeamSection({
  me,
  members,
  invitations,
}: {
  me: Me;
  members: Member[];
  invitations: Invitation[];
}) {
  const router = useRouter();
  const role = me.currentWorkspace!.role;
  const canManage = hasPermission(me, 'members.manage');
  const [msg, setMsg] = useState<{ variant: 'error' | 'success'; text: string }>();
  const [link, setLink] = useState<{
    url: string;
    email: string;
    emailSent: boolean;
    emailError: string | null;
  }>();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>, success?: string) {
    setBusy(true);
    setMsg(undefined);
    try {
      await action();
      if (success) setMsg({ variant: 'success', text: success });
      router.refresh();
    } catch (e) {
      setMsg({ variant: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const email = String(f.get('email')).trim();
    setBusy(true);
    setMsg(undefined);
    setLink(undefined);
    setCopied(false);
    try {
      const res = await api<{ inviteUrl: string; emailSent: boolean; emailError: string | null }>(
        '/invitations',
        {
          method: 'POST',
          body: { email, role: String(f.get('role')) },
        },
      );
      setLink({ url: res.inviteUrl, email, emailSent: res.emailSent, emailError: res.emailError });
      form.reset();
      router.refresh();
    } catch (err) {
      const field = err instanceof ApiClientError ? err.fieldErrors.email : undefined;
      setMsg({ variant: 'error', text: field ? `Email: ${field}` : errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  const canEditMember = (m: Member) =>
    canManage && m.userId !== me.user.id && (role === 'owner' || m.role !== 'owner');
  const roleChoices: Role[] = role === 'owner' ? ['owner', ...INVITABLE] : INVITABLE;

  return (
    <div className="flex flex-col gap-6">
      {msg ? <Alert variant={msg.variant}>{msg.text}</Alert> : null}

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <caption className="sr-only">Workspace members</caption>
          <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Member
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Role
              </th>
              <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">
                Joined
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.membershipId} className="border-t">
                <td className="px-3 py-2">
                  <div className="font-medium">
                    {m.name}{' '}
                    {m.userId === me.user.id ? (
                      <span className="text-muted-foreground">(you)</span>
                    ) : null}
                  </div>
                  <div className="break-all text-xs text-muted-foreground">{m.email}</div>
                </td>
                <td className="px-3 py-2">
                  {canEditMember(m) ? (
                    <Select
                      aria-label={`Role for ${m.name}`}
                      value={m.role}
                      disabled={busy}
                      className="h-8 w-32 sm:w-36"
                      onChange={(e) =>
                        run(
                          () =>
                            api(`/members/${m.membershipId}`, {
                              method: 'PATCH',
                              body: { role: e.target.value },
                            }),
                          `${m.name} is now ${ROLE_LABELS[e.target.value as Role]}.`,
                        )
                      }
                    >
                      {roleChoices.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Badge variant={m.role === 'owner' ? 'success' : 'default'}>
                      {ROLE_LABELS[m.role]}
                    </Badge>
                  )}
                </td>
                <td className="hidden px-3 py-2 text-muted-foreground sm:table-cell">
                  {formatDate(m.joinedAt)}
                </td>
                <td className="px-3 py-2 text-right">
                  {canEditMember(m) ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      aria-label={`Remove ${m.name}`}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Remove ${m.name} from this workspace? They lose access immediately.`,
                          )
                        ) {
                          void run(
                            () => api(`/members/${m.membershipId}`, { method: 'DELETE' }),
                            `${m.name} was removed.`,
                          );
                        }
                      }}
                    >
                      <Trash2Icon aria-hidden="true" />
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canManage ? (
        <>
          <form onSubmit={invite} className="flex flex-col gap-4 rounded-md border p-4">
            <h3 className="font-medium">Invite a team member</h3>
            <div className="grid gap-4 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
              <FormField id="invite-email" label="Email">
                <Input id="invite-email" name="email" type="email" required autoComplete="off" />
              </FormField>
              <FormField id="invite-role" label="Role">
                <Select id="invite-role" name="role" defaultValue="operations">
                  {INVITABLE.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </Select>
              </FormField>
              <Button type="submit" disabled={busy}>
                Send invite
              </Button>
            </div>
            <ul className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
              {INVITABLE.map((r) => (
                <li key={r}>
                  <strong className="text-foreground">{ROLE_LABELS[r]}:</strong>{' '}
                  {ROLE_DESCRIPTIONS[r]}
                </li>
              ))}
            </ul>
            {link ? (
              <Alert variant="success">
                <p>
                  Invitation created for {link.email}.{' '}
                  {link.emailSent
                    ? 'An email is on its way. You can also share this link:'
                    : link.emailError
                      ? `The email could not be sent (${link.emailError}) Share this link with them yourself:`
                      : 'Email sending is not set up yet, so share this link with them yourself:'}
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    readOnly
                    value={link.url}
                    aria-label="Invitation link"
                    className="h-8 font-mono text-xs"
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await navigator.clipboard.writeText(link.url);
                      setCopied(true);
                    }}
                  >
                    <CopyIcon aria-hidden="true" />
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
                <p className="mt-1 text-xs">
                  The link works once and expires in 7 days. It is not shown again.
                </p>
              </Alert>
            ) : null}
          </form>

          <div className="flex flex-col gap-2">
            <h3 className="font-medium">Pending invitations</h3>
            {invitations.length === 0 ? (
              <p className="text-sm text-muted-foreground">No pending invitations.</p>
            ) : (
              <ul className="flex flex-col divide-y rounded-md border">
                {invitations.map((i) => (
                  <li
                    key={i.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">{i.email}</span>{' '}
                      <Badge variant="outline">{ROLE_LABELS[i.role]}</Badge>
                      <span className="block text-xs text-muted-foreground">
                        Invited by {i.invitedBy} · expires {formatDate(i.expiresAt)}
                      </span>
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => api(`/invitations/${i.id}`, { method: 'DELETE' }),
                          `Invitation for ${i.email} withdrawn.`,
                        )
                      }
                    >
                      Withdraw
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Only owners and admins can invite or manage members.
        </p>
      )}
    </div>
  );
}
