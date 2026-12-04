import 'server-only';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { webEnv } from './env.server';
import type { Me } from './me';

/**
 * The signed-in user for this request (null when signed out), read from the API with the
 * browser's cookies. Cached per request. Rendering decisions only: the API re-checks
 * everything on each call.
 */
export const getMe = cache(async (): Promise<Me | null> => {
  const cookieHeader = (await cookies()).toString();
  if (!cookieHeader) return null;
  try {
    const res = await fetch(`${webEnv().API_INTERNAL_URL}/api/v1/me`, {
      headers: { cookie: cookieHeader },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 401) return null;
    if (!res.ok) throw new Error(`GET /me failed with ${res.status}`);
    return (await res.json()) as Me;
  } catch (e) {
    // Surface as an error page rather than pretending the user is signed out.
    throw new Error('Could not reach the API', { cause: e });
  }
});

/** GET a tenant-scoped API resource with the browser's cookies (server components only). */
export async function apiServer<T>(path: string): Promise<T> {
  const cookieHeader = (await cookies()).toString();
  const res = await fetch(`${webEnv().API_INTERNAL_URL}/api/v1${path}`, {
    headers: { cookie: cookieHeader },
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`GET ${path} failed with ${res.status}`);
  return (await res.json()) as T;
}

/** Like apiServer, but resolves to null when the resource does not exist (404) or the id is invalid (400). */
export async function apiServerOptional<T>(path: string): Promise<T | null> {
  const cookieHeader = (await cookies()).toString();
  const res = await fetch(`${webEnv().API_INTERNAL_URL}/api/v1${path}`, {
    headers: { cookie: cookieHeader },
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`GET ${path} failed with ${res.status}`);
  return (await res.json()) as T;
}
