import { sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.js';

export interface TenantContext {
  /** Resolved on the server from the authenticated session; never from client input. */
  tenantId: string;
  actorUserId?: string | null;
  requestId?: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new TypeError(`${label} must be a UUID`);
  }
}

/**
 * Run `fn` in a transaction scoped to one tenant. The tenant id is set with
 * set_config(..., is_local = true), so it lasts only for this transaction and cannot leak
 * to the next user of a pooled connection. PostgreSQL row-level security policies read it
 * via app_current_tenant_id(); queries made outside withTenant see no tenant rows at all.
 */
export async function withTenant<T>(
  db: Database,
  ctx: TenantContext,
  fn: (tx: Transaction, ctx: TenantContext) => Promise<T>,
): Promise<T> {
  assertUuid(ctx.tenantId, 'tenantId');
  if (ctx.actorUserId != null) assertUuid(ctx.actorUserId, 'actorUserId');

  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${ctx.tenantId}, true)`);
    return fn(tx, ctx);
  });
}
