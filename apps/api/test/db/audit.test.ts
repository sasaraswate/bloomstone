import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordAudit, REDACTED } from '../../src/db/audit.js';
import { withTenant } from '../../src/db/tenant-context.js';
import { auditLogs } from '../../src/db/schema/index.js';
import { appUrl, dbConfigured, ownerUrl } from './env.js';
import { APPEND_ONLY, createWorld, expectPgError, RLS_VIOLATION, type World } from './fixtures.js';

describe.skipIf(!dbConfigured)('audit log (PostgreSQL)', () => {
  let w: World;

  beforeAll(async () => {
    w = await createWorld(appUrl!, ownerUrl!);
  });
  afterAll(async () => {
    await w?.app.close();
    await w?.owner.close();
  });

  const ctxA = () => ({ tenantId: w.tenantA.id, actorUserId: w.userA.id, requestId: 'req-1' });

  it('records an entry in the current tenant with secrets redacted', async () => {
    const row = await withTenant(w.app.db, ctxA(), (tx, ctx) =>
      recordAudit(tx, ctx, {
        action: 'channel.connected',
        entityType: 'channel_connection',
        entityId: w.membershipA.id,
        after: {
          channel: 'ical',
          apiKey: 'sk_live_123',
          nested: { password: 'p', url: 'https://x' },
        },
      }),
    );
    expect(row.tenantId).toBe(w.tenantA.id);
    expect(row.actorUserId).toBe(w.userA.id);
    expect(row.requestId).toBe('req-1');
    expect(row.after).toEqual({
      channel: 'ical',
      apiKey: REDACTED,
      nested: { password: REDACTED, url: 'https://x' },
    });
    expect(JSON.stringify(row)).not.toContain('sk_live_123');
  });

  it('is not visible to another tenant', async () => {
    const rows = await withTenant(w.app.db, { tenantId: w.tenantB.id }, (tx) =>
      tx.select().from(auditLogs),
    );
    expect(rows).toEqual([]);
  });

  it('rolls back together with the change it describes', async () => {
    await expect(
      withTenant(w.app.db, ctxA(), async (tx, ctx) => {
        await recordAudit(tx, ctx, { action: 'test.rolled_back', entityType: 'test' });
        throw new Error('business rule failed');
      }),
    ).rejects.toThrow('business rule failed');
    const rows = await w.owner.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'test.rolled_back'));
    expect(rows).toEqual([]);
  });

  it('cannot be written into another tenant', async () => {
    await expectPgError(
      withTenant(w.app.db, ctxA(), (tx, ctx) =>
        recordAudit(tx, { ...ctx, tenantId: w.tenantB.id }, { action: 'x', entityType: 'x' }),
      ),
      RLS_VIOLATION,
    );
  });

  it('app role cannot update or delete audit rows', async () => {
    const [row] = await w.owner.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, w.tenantA.id));
    const updated = await withTenant(w.app.db, ctxA(), (tx) =>
      tx.update(auditLogs).set({ action: 'tampered' }).where(eq(auditLogs.id, row!.id)).returning(),
    );
    const deleted = await withTenant(w.app.db, ctxA(), (tx) =>
      tx.delete(auditLogs).where(eq(auditLogs.id, row!.id)).returning(),
    );
    expect([updated, deleted]).toEqual([[], []]);
    const [after] = await w.owner.db.select().from(auditLogs).where(eq(auditLogs.id, row!.id));
    expect(after?.action).toBe(row!.action);
  });

  it('even the owner role cannot update, delete or truncate audit rows', async () => {
    const [row] = await w.owner.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, w.tenantA.id));
    await expectPgError(
      w.owner.db.update(auditLogs).set({ action: 'tampered' }).where(eq(auditLogs.id, row!.id)),
      APPEND_ONLY,
    );
    await expectPgError(w.owner.db.delete(auditLogs).where(eq(auditLogs.id, row!.id)), APPEND_ONLY);
    await expectPgError(w.owner.pool.query('truncate audit_logs'), APPEND_ONLY);
    const [still] = await w.owner.db.select().from(auditLogs).where(eq(auditLogs.id, row!.id));
    expect(still?.action).toBe(row!.action);
  });
});
