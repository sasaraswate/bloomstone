import 'server-only';
import { webEnv } from './env.server';
import type { Role } from './me';

export interface InvitationPreview {
  workspaceName: string;
  email: string;
  role: Role;
  state: 'open' | 'expired' | 'revoked' | 'used';
}

export async function getInvitationPreview(token: string): Promise<InvitationPreview | null> {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return null;
  const res = await fetch(
    `${webEnv().API_INTERNAL_URL}/api/v1/invitations/preview?token=${encodeURIComponent(token)}`,
    { cache: 'no-store', signal: AbortSignal.timeout(5000) },
  );
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`invitation preview failed with ${res.status}`);
  return (await res.json()) as InvitationPreview;
}
