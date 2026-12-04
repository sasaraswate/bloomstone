import { describe, expect, it } from 'vitest';
import type { Database } from '../src/db/client.js';
import { assertUuid, withTenant } from '../src/db/tenant-context.js';

// Fails before touching the database, so a fake db that throws if used is enough.
const unusableDb = new Proxy({} as Database, {
  get() {
    throw new Error('database must not be touched');
  },
});

describe('withTenant input validation', () => {
  it.each(['', 'not-a-uuid', "x' or '1'='1", '00000000-0000-0000-0000-00000000000g'])(
    'rejects tenantId %j before opening a transaction',
    async (tenantId) => {
      await expect(withTenant(unusableDb, { tenantId }, async () => 1)).rejects.toThrow(/tenantId/);
    },
  );

  it('rejects a malformed actorUserId', async () => {
    await expect(
      withTenant(
        unusableDb,
        { tenantId: '3f0c1b5e-2b7a-4c1d-9e8f-0a1b2c3d4e5f', actorUserId: 'bad' },
        async () => 1,
      ),
    ).rejects.toThrow(/actorUserId/);
  });

  it('assertUuid accepts a canonical UUID', () => {
    expect(() => assertUuid('3F0C1B5E-2B7A-4C1D-9E8F-0A1B2C3D4E5F', 'id')).not.toThrow();
  });
});
