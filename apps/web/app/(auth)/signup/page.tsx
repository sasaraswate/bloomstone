import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthCard } from '@/components/auth/auth-card';
import { SignupForm } from '@/components/auth/signup-form';
import { getMe } from '@/lib/me.server';
import { safeNextPath } from '@/lib/safe-redirect';

export const metadata: Metadata = { title: 'Create account' };

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; email?: string }>;
}) {
  const params = await searchParams;
  const next = safeNextPath(params.next, '/onboarding');
  if (await getMe()) redirect(next);
  const qs = params.next ? `?next=${encodeURIComponent(next)}` : '';
  return (
    <AuthCard
      title="Create your account"
      description="Then set up your workspace in one step."
      footer={
        <span>
          Already have an account?{' '}
          <Link className="text-primary underline-offset-4 hover:underline" href={`/login${qs}`}>
            Sign in
          </Link>
        </span>
      }
    >
      <SignupForm next={next} email={params.email} />
    </AuthCard>
  );
}
