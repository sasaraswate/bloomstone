/** Shape of GET /api/v1/me (apps/api/src/tenancy/tenancy.controller.ts). */
export type Role = 'owner' | 'admin' | 'manager' | 'operations' | 'read_only';

export interface Me {
  user: { id: string; email: string; name: string };
  workspaces: { id: string; name: string; role: Role; isDemo: boolean }[];
  currentWorkspace: { id: string; name: string; role: Role; permissions: string[] } | null;
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Manager',
  operations: 'Operations',
  read_only: 'Read-only',
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: 'Everything, including billing and managing owners',
  admin: 'Everything except billing and owners',
  manager: 'Properties, bookings, pricing and reports',
  operations: 'Bookings, calendar, housekeeping and maintenance',
  read_only: 'View only',
};

export function hasPermission(me: Me | null, permission: string): boolean {
  return Boolean(me?.currentWorkspace?.permissions.includes(permission));
}
