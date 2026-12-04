import type pg from 'pg';

/** Runs SQL as the app role inside a transaction scoped to `tenantId` (mirrors withTenant). */
export async function asTenant(
  pool: pg.Pool,
  tenantId: string,
  text: string,
  params: unknown[] = [],
) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const res = await client.query(text, params);
    await client.query('commit');
    return res;
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

/** Resolves to the PostgreSQL SQLSTATE of the failure, or null if the call succeeded. */
export async function sqlState(work: Promise<unknown>): Promise<string | null> {
  try {
    await work;
    return null;
  } catch (err) {
    const e = ((err as { cause?: unknown }).cause ?? err) as { code?: string };
    return e.code ?? 'unknown';
  }
}

export const SQLSTATE = {
  insufficientPrivilege: '42501', // RLS violation or append-only trigger
  foreignKeyViolation: '23503',
  uniqueViolation: '23505',
  checkViolation: '23514',
  exclusionViolation: '23P01',
} as const;
