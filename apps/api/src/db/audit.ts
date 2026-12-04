import { auditLogs } from './schema/index.js';
import type { Transaction } from './client.js';
import type { TenantContext } from './tenant-context.js';

export interface AuditEntry {
  action: string; // e.g. 'reservation.created'
  entityType: string; // e.g. 'reservation'
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}

const SENSITIVE_KEY =
  /pass(word)?|secret|token|api[-_]?key|credential|authorization|cookie|otp|pin$/i;
export const REDACTED = '[REDACTED]';

/** Deep-copies a value, replacing values under sensitive-looking keys. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 20) return '[TRUNCATED]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY.test(k) ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Append an audit row inside the caller's tenant transaction, so the audit entry commits
 * or rolls back together with the change it describes.
 */
export async function recordAudit(tx: Transaction, ctx: TenantContext, entry: AuditEntry) {
  const [row] = await tx
    .insert(auditLogs)
    .values({
      tenantId: ctx.tenantId,
      actorUserId: ctx.actorUserId ?? null,
      requestId: ctx.requestId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      before: entry.before === undefined ? null : redact(entry.before),
      after: entry.after === undefined ? null : redact(entry.after),
    })
    .returning();
  return row!;
}
