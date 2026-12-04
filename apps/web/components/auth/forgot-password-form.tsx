'use client';

import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authClient, authErrorMessage } from '@/lib/auth-client';

export function ForgotPasswordForm() {
  const [state, setState] = useState<'idle' | 'pending' | 'sent'>('idle');
  const [error, setError] = useState<string>();

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email')).trim();
    setState('pending');
    setError(undefined);
    const { error } = await authClient.requestPasswordReset({
      email,
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) {
      setError(authErrorMessage(error));
      setState('idle');
      return;
    }
    setState('sent');
  }

  if (state === 'sent') {
    return (
      <Alert variant="success">
        If an account exists for that email, a reset link is on its way. It is valid for one hour.
      </Alert>
    );
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <FormField id="email" label="Email">
        <Input id="email" name="email" type="email" autoComplete="email" required autoFocus />
      </FormField>
      <Button type="submit" disabled={state === 'pending'}>
        {state === 'pending' ? 'Sending…' : 'Send reset link'}
      </Button>
    </form>
  );
}
