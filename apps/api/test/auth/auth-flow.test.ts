import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authConfigured } from '../db/env.js';
import { AUTH, Client, createHarness, memberWithRole, PASSWORD, type Harness } from './harness.js';

/**
 * Prompt 4 acceptance: sign-up, login, logout, password reset, sessions, onboarding, rate
 * limiting. Runs the real API (Better Auth + guards) against PostgreSQL.
 */
describe.skipIf(!authConfigured)('authentication and onboarding', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => h?.close());

  it('rejects unauthenticated requests to protected routes', async () => {
    const c = new Client(h);
    for (const path of ['/api/v1/me', '/api/v1/workspace', '/api/v1/members']) {
      const res = await c.get(path);
      expect(res.status, path).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
    expect((await c.get('/health')).status).toBe(200);
  });

  it('signs up, sets a secure-by-default session cookie and has no workspace yet', async () => {
    const c = new Client(h);
    const res = await c.post(`${AUTH}/sign-up/email`, {
      email: c.email,
      password: PASSWORD,
      name: 'Asha',
    });
    expect(res.status).toBe(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((v) =>
      v.startsWith('bloomstone.session_token='),
    );
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const me = await c.get('/api/v1/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      user: { email: c.email, name: 'Asha' },
      workspaces: [],
      currentWorkspace: null,
    });

    const ws = await c.get('/api/v1/workspace');
    expect(ws.status).toBe(400);
    expect(ws.body.error.details.reason).toBe('no_workspace');
  });

  it('stores only a password hash, readable by the auth role and not by the app role', async () => {
    const c = await new Client(h).signUp();
    const { rows } = await h.owner.db.execute<{ password: string }>(
      sql`select a.password from auth_accounts a where a.user_id = ${c.id}`,
    );
    expect(rows[0]!.password).not.toContain(PASSWORD);
    expect(rows[0]!.password.length).toBeGreaterThan(40);
  });

  it('rejects weak passwords and duplicate accounts', async () => {
    const c = new Client(h);
    const weak = await c.post(`${AUTH}/sign-up/email`, {
      email: c.email,
      password: 'short',
      name: 'X',
    });
    expect(weak.status).toBe(400);
    await c.signUp();
    const again = await new Client(h, c.email).post(`${AUTH}/sign-up/email`, {
      email: c.email,
      password: PASSWORD,
      name: 'X',
    });
    expect(again.status).toBeGreaterThanOrEqual(400);
  });

  it('logs out and logs back in; a wrong password is rejected', async () => {
    const c = await new Client(h).signUp();
    expect((await c.post(`${AUTH}/sign-out`)).status).toBe(200);
    expect((await c.get('/api/v1/me')).status).toBe(401);
    expect((await c.signIn('wrong password!!')).status).toBe(401);
    expect((await c.get('/api/v1/me')).status).toBe(401);
    expect((await c.signIn()).status).toBe(200);
    expect((await c.get('/api/v1/me')).status).toBe(200);
  });

  it('creates a workspace during onboarding: owner role, trial subscription, audit entry', async () => {
    const c = await new Client(h).signUp();
    const res = await c.post('/api/v1/workspaces', {
      name: 'Konkan Coast Stays',
      countryCode: 'in',
      currency: 'inr',
      timeZone: 'Asia/Kolkata',
    });
    expect(res.status).toBe(201);
    const id = res.body.workspace.id as string;
    expect(res.body.workspace.slug).toMatch(/^konkan-coast-stays-[0-9a-f]{6}$/);

    const me = await c.get('/api/v1/me');
    expect(me.body.currentWorkspace).toMatchObject({
      id,
      name: 'Konkan Coast Stays',
      role: 'owner',
    });
    expect(me.body.currentWorkspace.permissions).toContain('billing.manage');

    const ws = await c.get('/api/v1/workspace');
    expect(ws.body).toMatchObject({
      id,
      countryCode: 'IN',
      currency: 'INR',
      timeZone: 'Asia/Kolkata',
      status: 'trial',
    });

    const { rows } = await h.owner.db.execute<{ status: string; days: number; audits: number }>(sql`
      select s.status, round(extract(epoch from s.trial_ends_at - s.created_at) / 86400)::int as days,
             (select count(*)::int from audit_logs a where a.tenant_id = ${id} and a.action = 'tenant.created') as audits
        from subscriptions s where s.tenant_id = ${id}`);
    expect(rows[0]).toEqual({ status: 'trialing', days: 30, audits: 1 });
  });

  it('validates workspace settings', async () => {
    const c = await new Client(h).signUp();
    const bad = await c.post('/api/v1/workspaces', {
      name: 'X',
      currency: 'RUPEES',
      timeZone: 'Mars/Base',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'currency',
      'name',
      'timeZone',
    ]);
  });

  it('owner updates business settings; the change is audited', async () => {
    const c = await new Client(h).signUp();
    const id = await c.createWorkspace();
    const res = await c.patch('/api/v1/workspace', {
      name: 'Goa Getaways',
      currency: 'USD',
      timeZone: 'Asia/Dubai',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name: 'Goa Getaways',
      currency: 'USD',
      timeZone: 'Asia/Dubai',
    });
    const { rows } = await h.owner.db.execute<{
      before: { name: string };
      after: { name: string };
    }>(
      sql`select before, after from audit_logs where tenant_id = ${id} and action = 'tenant.updated'`,
    );
    expect(rows[0]!.before.name).toBe('Test Stays');
    expect(rows[0]!.after.name).toBe('Goa Getaways');
    expect((await c.patch('/api/v1/workspace', { status: 'active' })).status).toBe(400);
  });

  it('resets a password by emailed link; old sessions are revoked', async () => {
    const c = await new Client(h).signUp();
    const other = new Client(h, c.email);
    expect((await other.signIn()).status).toBe(200);

    const before = h.outbox.length;
    const req = await new Client(h, c.email).post(`${AUTH}/request-password-reset`, {
      email: c.email,
      redirectTo: 'http://localhost:3000/reset-password',
    });
    expect(req.status).toBe(200);
    const mail = h.outbox.slice(before).find((m) => m.to === c.email)!;
    expect(mail.subject).toMatch(/Reset/);
    const token = /reset-password\/([^?\s]+)/.exec(mail.text)![1]!;

    const reset = await new Client(h).post(`${AUTH}/reset-password`, {
      token,
      newPassword: 'a brand new password',
    });
    expect(reset.status).toBe(200);
    expect((await other.get('/api/v1/me')).status).toBe(401); // revoked
    expect((await c.signIn()).status).toBe(401);
    expect((await c.signIn('a brand new password')).status).toBe(200);
    // Tokens are single-use.
    const reuse = await new Client(h).post(`${AUTH}/reset-password`, {
      token,
      newPassword: 'another new password',
    });
    expect(reuse.status).toBe(400);
  });

  it('a seeded user without a password can set one through password reset', async () => {
    const email = `seeded-${randomUUID().slice(0, 8)}@example.test`;
    await h.owner.db.execute(
      sql`insert into users (email, display_name) values (${email}, 'Seeded Owner')`,
    );
    const c = new Client(h, email);
    expect((await c.signIn()).status).toBe(401);
    const before = h.outbox.length;
    await c.post(`${AUTH}/request-password-reset`, {
      email,
      redirectTo: 'http://localhost:3000/reset-password',
    });
    const mail = h.outbox.slice(before).find((m) => m.to === email);
    expect(mail).toBeDefined();
    const token = /reset-password\/([^?\s]+)/.exec(mail!.text)![1]!;
    expect((await c.post(`${AUTH}/reset-password`, { token, newPassword: PASSWORD })).status).toBe(
      200,
    );
    expect((await c.signIn()).status).toBe(200);
  });

  it('does not reveal whether an email is registered when requesting a reset', async () => {
    const res = await new Client(h).post(`${AUTH}/request-password-reset`, {
      email: `nobody-${randomUUID()}@example.test`,
      redirectTo: 'http://localhost:3000/reset-password',
    });
    expect(res.status).toBe(200);
  });

  it('rate-limits repeated sign-in attempts from one client (5 per minute)', async () => {
    const c = await new Client(h).signUp();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await c.signIn('wrong password!!')).status);
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    // A different client IP is not affected.
    expect((await new Client(h, c.email).signIn()).status).toBe(200);
  });

  it('rejects cross-site state-changing requests', async () => {
    const c = await new Client(h).signUp();
    const res = await c.agent
      .post('/api/v1/workspaces')
      .set('Origin', 'https://evil.example')
      .set('X-Forwarded-For', c.ip)
      .send({ name: 'Evil Corp' });
    expect(res.status).toBe(403);
    const fetchMeta = await c.agent
      .post('/api/v1/workspaces')
      .set('Sec-Fetch-Site', 'cross-site')
      .set('X-Forwarded-For', c.ip)
      .send({ name: 'Evil Corp' });
    expect(fetchMeta.status).toBe(403);
  });

  it('keeps auth secrets away from the app role, and tenant data away from the auth role', async () => {
    const c = await new Client(h).signUp();
    await c.createWorkspace();
    const appUrl = process.env.TEST_DATABASE_URL!;
    const authUrl = process.env.TEST_DATABASE_AUTH_URL!;
    const { createDatabase } = await import('../../src/db/client.js');
    const app = createDatabase(appUrl, { max: 1 });
    const auth = createDatabase(authUrl, { max: 1 });
    try {
      for (const t of ['auth_accounts', 'auth_sessions', 'auth_verifications']) {
        await expect(app.pool.query(`select count(*) from ${t}`)).rejects.toMatchObject({
          code: '42501',
        });
      }
      for (const t of ['tenants', 'tenant_memberships', 'bookings', 'audit_logs']) {
        await expect(auth.pool.query(`select count(*) from ${t}`)).rejects.toMatchObject({
          code: '42501',
        });
      }
    } finally {
      await app.close();
      await auth.close();
    }
  });

  it('applies a general per-user API rate limit', async () => {
    const limited = await createHarness({});
    try {
      const c = await new Client(limited).signUp();
      let last = 0;
      for (let i = 0; i < 301; i++) last = (await c.get('/api/v1/me')).status;
      expect(last).toBe(429);
      // Another user is unaffected.
      const d = await new Client(limited).signUp();
      expect((await d.get('/api/v1/me')).status).toBe(200);
    } finally {
      await limited.close();
    }
  });

  it('invited members join with the invited role', async () => {
    const owner = await new Client(h).signUp();
    await owner.createWorkspace('Invite Test');
    const m = await memberWithRole(h, owner, 'manager');
    const me = await m.get('/api/v1/me');
    expect(me.body.currentWorkspace).toMatchObject({ name: 'Invite Test', role: 'manager' });
  });
});
