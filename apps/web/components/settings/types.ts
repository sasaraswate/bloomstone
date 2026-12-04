import type { Role } from '@/lib/me';

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  status: string;
  countryCode: string;
  currency: string;
  timeZone: string;
  isDemo: boolean;
}

export interface Member {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  createdAt: string;
  invitedBy: string;
}
