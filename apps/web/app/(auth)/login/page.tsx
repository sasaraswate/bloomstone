import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth/auth-card';
import { LoginForm } from '@/components/auth/login-form';
import { getMe } from '@/lib/me.server';
import { safeNextPath } from '@/lib/safe-redirect';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reset?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  if (await getMe()) redirect(next);
  const qs = params.next ? `?next=${encodeURIComponent(next)}` : '';
  return (
    <AuthCard
      title="Sign in"
      description="Welcome back."
      footer={
        <div className="flex flex-wrap justify-between gap-2">
          <Link className="text-primary underline-offset-4 hover:underline" href={`/signup${qs}`}>
            Create an account
          </Link>
          <Link className="text-primary underline-offset-4 hover:underline" href="/forgot-password">
            Forgot password?
          </Link>
        </div>
      }
    >
      <LoginForm
        next={next}
        notice={
          params.reset === 'done' ? 'Password changed. Sign in with your new password.' : undefined
        }
      />
    </AuthCard>
  );
}
