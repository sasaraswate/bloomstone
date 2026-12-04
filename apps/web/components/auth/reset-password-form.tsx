'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authClient, authErrorMessage } from '@/lib/auth-client';
import { MIN_PASSWORD } from './signup-form';

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get('password'));
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    if (password !== String(form.get('confirm')))
      return setError('The two passwords do not match.');
    setPending(true);
    setError(undefined);
    const { error } = await authClient.resetPassword({ newPassword: password, token });
    if (error) {
      setError(
        error.status === 400
          ? 'This reset link is invalid or has expired. Request a new one.'
          : authErrorMessage(error),
      );
      setPending(false);
      return;
    }
    router.replace('/login?reset=done');
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <FormField id="password" label="New password" hint={`At least ${MIN_PASSWORD} characters.`}>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD}
          autoFocus
        />
      </FormField>
      <FormField id="confirm" label="Repeat new password">
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </FormField>
      <Button type="submit" disabled={pending}>
        {pending ? 'Saving…' : 'Set new password'}
      </Button>
    </form>
  );
}
