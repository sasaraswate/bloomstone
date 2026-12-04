import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthCard } from '@/components/auth/auth-card';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';
import { Alert } from '@/components/ui/alert';

export const metadata: Metadata = { title: 'Choose a new password' };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const { token, error } = await searchParams;
  return (
    <AuthCard
      title="Choose a new password"
      description="You will be signed out everywhere else."
      footer={
        <Link className="text-primary underline-offset-4 hover:underline" href="/forgot-password">
          Request a new link
        </Link>
      }
    >
      {token && !error ? (
        <ResetPasswordForm token={token} />
      ) : (
        <Alert variant="error">This reset link is invalid or has expired. Request a new one.</Alert>
      )}
    </AuthCard>
  );
}
