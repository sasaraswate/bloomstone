'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { MIN_PASSWORD } from '@/components/auth/signup-form';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authClient, authErrorMessage } from '@/lib/auth-client';
import type { Me } from '@/lib/me';

type Msg = { variant: 'error' | 'success'; text: string } | undefined;

export function ProfileSection({ me }: { me: Me }) {
  const router = useRouter();
  const [nameMsg, setNameMsg] = useState<Msg>();
  const [pwMsg, setPwMsg] = useState<Msg>();
  const [pending, setPending] = useState<'name' | 'password'>();

  async function saveName(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name')).trim();
    if (!name) return setNameMsg({ variant: 'error', text: 'Enter your name.' });
    setPending('name');
    const { error } = await authClient.updateUser({ name });
    setPending(undefined);
    setNameMsg(
      error
        ? { variant: 'error', text: authErrorMessage(error) }
        : { variant: 'success', text: 'Name saved.' },
    );
    if (!error) router.refresh();
  }

  async function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const newPassword = String(f.get('newPassword'));
    if (newPassword.length < MIN_PASSWORD) {
      return setPwMsg({ variant: 'error', text: `Use at least ${MIN_PASSWORD} characters.` });
    }
    setPending('password');
    const { error } = await authClient.changePassword({
      currentPassword: String(f.get('currentPassword')),
      newPassword,
      revokeOtherSessions: true,
    });
    setPending(undefined);
    if (error) {
      setPwMsg({
        variant: 'error',
        text:
          error.status === 400 || error.status === 401
            ? 'Your current password is incorrect.'
            : authErrorMessage(error),
      });
      return;
    }
    form.reset();
    setPwMsg({
      variant: 'success',
      text: 'Password changed. You were signed out on other devices.',
    });
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      <form onSubmit={saveName} className="flex flex-col gap-4">
        <h3 className="font-medium">Your details</h3>
        {nameMsg ? <Alert variant={nameMsg.variant}>{nameMsg.text}</Alert> : null}
        <FormField id="profile-name" label="Name">
          <Input
            id="profile-name"
            name="name"
            defaultValue={me.user.name}
            required
            maxLength={100}
            autoComplete="name"
          />
        </FormField>
        <FormField
          id="profile-email"
          label="Email"
          hint="Changing your email is not available yet."
        >
          <Input id="profile-email" value={me.user.email} readOnly disabled />
        </FormField>
        <Button type="submit" className="self-start" disabled={pending === 'name'}>
          {pending === 'name' ? 'Saving…' : 'Save name'}
        </Button>
      </form>
      <form onSubmit={changePassword} className="flex flex-col gap-4">
        <h3 className="font-medium">Change password</h3>
        {pwMsg ? <Alert variant={pwMsg.variant}>{pwMsg.text}</Alert> : null}
        <FormField id="pw-current" label="Current password">
          <Input
            id="pw-current"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            required
          />
        </FormField>
        <FormField id="pw-new" label="New password" hint={`At least ${MIN_PASSWORD} characters.`}>
          <Input
            id="pw-new"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD}
          />
        </FormField>
        <Button
          type="submit"
          variant="outline"
          className="self-start"
          disabled={pending === 'password'}
        >
          {pending === 'password' ? 'Changing…' : 'Change password'}
        </Button>
      </form>
    </div>
  );
}
