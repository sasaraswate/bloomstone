import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthCard } from '@/components/auth/auth-card';
import { ForgotPasswordForm } from '@/components/auth/forgot-password-form';

export const metadata: Metadata = { title: 'Reset password' };

export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title="Reset your password"
      description="We will email you a link to choose a new password."
      footer={
        <Link className="text-primary underline-offset-4 hover:underline" href="/login">
          Back to sign in
        </Link>
      }
    >
      <ForgotPasswordForm />
      {process.env.NODE_ENV !== 'production' ? (
        <p className="text-xs text-muted-foreground">
          Development: no email is sent. The reset link is written to the API log.
        </p>
      ) : null}
    </AuthCard>
  );
}
