'use client';

import { createAuthClient } from 'better-auth/react';

/** Better Auth browser client. Calls go to the same-origin proxy at /api/v1/auth. */
export const authClient = createAuthClient({
  baseURL: typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
  basePath: '/api/v1/auth',
});

/** Better Auth error → message safe to show. */
export function authErrorMessage(
  error: { status?: number; message?: string } | null | undefined,
): string {
  if (!error) return 'Something went wrong. Please try again.';
  if (error.status === 429) return 'Too many attempts. Please wait a minute and try again.';
  if (error.status === 401) return 'Incorrect email or password.';
  return error.message || 'Something went wrong. Please try again.';
}
