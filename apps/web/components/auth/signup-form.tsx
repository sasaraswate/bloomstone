'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { authClient, authErrorMessage } from '@/lib/auth-client';

export const MIN_PASSWORD = 10;

export function SignupForm({ next, email }: { next: string; email?: string }) {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get('password'));
    if (password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters for your password.`);
      return;
    }
    setPending(true);
    setError(undefined);
    // Coming from an invitation link: send its token, which invite-only servers require.
    const invite = /^\/invite\/([A-Za-z0-9_-]{32,64})$/.exec(next)?.[1];
    const { error } = await authClient.signUp.email({
      name: String(form.get('name')).trim(),
      email: String(form.get('email')).trim(),
      password,
      fetchOptions: invite ? { headers: { 'x-bloomstone-invite': invite } } : undefined,
    });
    if (error) {
      setError(authErrorMessage(error.status === 401 ? { ...error, status: 400 } : error));
      setPending(false);
      return;
    }
    router.replace(next);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <FormField id="name" label="Your name">
        <Input
          id="name"
          name="name"
          autoComplete="name"
          required
          minLength={1}
          maxLength={100}
          autoFocus
        />
      </FormField>
      <FormField id="email" label="Email">
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={email}
        />
      </FormField>
      <FormField
        id="password"
        label="Password"
        hint={`At least ${MIN_PASSWORD} characters. A short sentence works well.`}
      >
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD}
          maxLength={128}
          aria-describedby="password-hint"
        />
      </FormField>
      <Button type="submit" disabled={pending}>
        {pending ? 'Creating account…' : 'Create account'}
      </Button>
    </form>
  );
}
