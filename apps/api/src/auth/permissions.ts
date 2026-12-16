/**
 * Role → permission matrix (playbook Prompt 4). The single source of truth: the API checks
 * it on every tenant route, and the web app uses the same list to hide actions a role
 * cannot take (hiding is convenience only; the API is the enforcement point).
 *
 *   owner      everything, including billing and transferring ownership
 *   admin      everything except billing and managing owners
 *   manager    day-to-day operations, properties, pricing, finance reports
 *   operations bookings, calendar, housekeeping and maintenance
 *   read_only  view only
 */
export const ROLES = ['owner', 'admin', 'manager', 'operations', 'read_only'] as const;
export type Role = (typeof ROLES)[number];

const ALL: readonly Role[] = ROLES;
const OWNER_ADMIN: readonly Role[] = ['owner', 'admin'];
const MANAGERS: readonly Role[] = ['owner', 'admin', 'manager'];
const STAFF: readonly Role[] = ['owner', 'admin', 'manager', 'operations'];

export const PERMISSIONS = {
  'workspace.read': ALL,
  'workspace.update': OWNER_ADMIN,
  'members.read': ALL,
  'members.manage': OWNER_ADMIN,
  'billing.read': OWNER_ADMIN,
  'billing.manage': ['owner'],
  'audit.read': OWNER_ADMIN,
  'properties.read': ALL,
  'properties.write': MANAGERS,
  'bookings.read': ALL,
  'bookings.write': STAFF,
  'calendar.write': STAFF,
  'channels.manage': OWNER_ADMIN,
  'pricing.write': MANAGERS,
  // finance.read: see every expense; finance.write: change any expense and load demo data.
  'finance.read': MANAGERS,
  'finance.write': OWNER_ADMIN,
  // Record expenses on the Expenses tab. Without finance.read a member sees, edits and
  // deletes only the expenses they added themselves (apps/api/src/finance/expenses.service.ts).
  'expenses.record': STAFF,
  'operations.write': STAFF,
  'reports.read': MANAGERS,
  // Erase a guest's personal data on request (India DPDP Act 2023; docs/SECURITY.md).
  'privacy.manage': OWNER_ADMIN,
  // In-app feedback (docs/launch/FEEDBACK.md): anyone can send; owners and admins read it.
  'feedback.send': ALL,
  'feedback.read': OWNER_ADMIN,
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

export function permissionsFor(role: Role): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
}

/** Roles a member with `actor` role may grant (owners only by an owner; never self-service). */
export function assignableRoles(actor: Role): Role[] {
  if (actor === 'owner') return [...ROLES];
  if (actor === 'admin') return ['admin', 'manager', 'operations', 'read_only'];
  return [];
}
