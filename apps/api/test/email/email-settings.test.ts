import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUTH, Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';
import { authConfigured } from '../db/env.js';
import { startFakeSmtp } from './fake-smtp.js';

/** Workspace SMTP settings (Settings → Email) and system SMTP delivery, end to end. */
describe.skipIf(!authConfigured)('email (SMTP) settings', () => {
  let h: Harness;
  let smtp: Awaited<ReturnType<typeof startFakeSmtp>>;
  let owner: Client;
  let tenantId: string;
  const PASS = 'abcd efgh ijkl mnop';

  const settings = (over: Record<string, unknown> = {}) => ({
    enabled: true,
    provider: 'custom',
    host: '127.0.0.1',
    port: smtp.port,
    security: 'none',
    username: 'stays@example.test',
    password: PASS,
    fromEmail: 'stays@example.test',
    fromName: 'Konkan Stays',
    replyTo: 'desk@example.test',
    ...over,
  });

  beforeAll(async () => {
    smtp = await startFakeSmtp({ user: 'stays@example.test', pass: PASS });
    h = await createHarness();
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Mail Stays');
  });
  afterAll(async () => {
    await h?.close();
    await smtp?.close();
  });

  it('starts unconfigured and reports the system mailer', async () => {
    const res = await owner.get('/api/v1/email-settings');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      settings: null,
      system: { transport: 'log', delivers: false },
      presets: { gmail: { host: 'smtp.gmail.com', port: 465, security: 'tls' } },
    });
  });

  it('saves settings; the password is encrypted at rest and never returned', async () => {
    const res = await owner.put('/api/v1/email-settings', settings());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ enabled: true, host: '127.0.0.1', passwordSet: true });
    expect(JSON.stringify(res.body)).not.toContain(PASS);
    expect(JSON.stringify((await owner.get('/api/v1/email-settings')).body)).not.toContain(PASS);

    const { rows } = await h.owner.db.execute<{ password_encrypted: string }>(
      sql`select password_encrypted from tenant_email_settings where tenant_id = ${tenantId}`,
    );
    expect(rows[0]!.password_encrypted).toMatch(/^v1\./);
    expect(rows[0]!.password_encrypted).not.toContain('abcd');

    const audit = await h.owner.db.execute<{ after: unknown }>(
      sql`select after from audit_logs where tenant_id = ${tenantId} and action like 'email_settings.%'`,
    );
    expect(JSON.stringify(audit.rows)).not.toContain(PASS);
    expect(JSON.stringify(audit.rows)).toContain('"loginUpdated":true');
  });

  it('keeps the saved password when the field is omitted', async () => {
    const { password: _p, ...rest } = settings({ fromName: 'Konkan Stays Desk' });
    const res = await owner.put('/api/v1/email-settings', rest);
    expect(res.body.passwordSet).toBe(true);
    const test = await owner.post('/api/v1/email-settings/test');
    expect(test.body).toMatchObject({ ok: true, sentTo: owner.email });
    const mail = smtp.received.at(-1)!;
    expect(mail.to).toEqual([owner.email]);
    expect(mail.raw).toMatch(/From: Konkan Stays Desk <stays@example.test>/);
    expect((await owner.get('/api/v1/email-settings')).body.settings).toMatchObject({
      lastTestOk: true,
      lastTestError: null,
    });
  });

  it('a wrong password fails the test with a helpful message and is recorded', async () => {
    await owner.put('/api/v1/email-settings', settings({ password: 'wrong password' }));
    const test = await owner.post('/api/v1/email-settings/test');
    expect(test.status).toBe(200);
    expect(test.body.ok).toBe(false);
    expect(test.body.error).toMatch(/App Password/);
    expect((await owner.get('/api/v1/email-settings')).body.settings.lastTestOk).toBe(false);
    await owner.put('/api/v1/email-settings', settings());
  });

  it('invitations are sent through the workspace SMTP', async () => {
    const before = smtp.received.length;
    const res = await owner.post('/api/v1/invitations', {
      email: 'newcomer@example.test',
      role: 'manager',
    });
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(true);
    const mail = smtp.received.slice(before).find((m) => m.to.includes('newcomer@example.test'));
    expect(mail?.raw).toMatch(/invited to join Mail Stays/);
  });

  it('when disabled, workspace emails fall back to the system mailer', async () => {
    await owner.put('/api/v1/email-settings', settings({ enabled: false }));
    const before = smtp.received.length;
    const res = await owner.post('/api/v1/invitations', {
      email: 'second@example.test',
      role: 'operations',
    });
    expect(res.body.emailSent).toBe(false); // system mailer in tests only logs
    expect(smtp.received.length).toBe(before);
    expect(h.outbox.some((m) => m.to === 'second@example.test')).toBe(true);
    await owner.put('/api/v1/email-settings', settings());
  });

  it('validates input and requires a password when enabling with a username', async () => {
    const bad = await owner.put('/api/v1/email-settings', {
      ...settings(),
      host: 'smtp gmail com',
      port: 0,
      security: 'ssl',
      fromEmail: 'not-an-email',
      fromName: 'Line\nBreak',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'fromEmail',
      'fromName',
      'host',
      'port',
      'security',
    ]);
    const c = await new Client(h).signUp();
    await c.createWorkspace('No Password Stays');
    const { password: _p, ...noPassword } = settings();
    const res = await c.put('/api/v1/email-settings', noPassword);
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('password');
  });

  it('only owners and admins can see or change email settings; workspaces are isolated', async () => {
    const admin = await memberWithRole(h, owner, 'admin');
    expect((await admin.get('/api/v1/email-settings')).status).toBe(200);
    for (const role of ['manager', 'operations', 'read_only']) {
      const m = await memberWithRole(h, owner, role);
      expect((await m.get('/api/v1/email-settings')).status, role).toBe(403);
      expect((await m.put('/api/v1/email-settings', settings())).status, role).toBe(403);
      expect((await m.post('/api/v1/email-settings/test')).status, role).toBe(403);
    }
    const other = await new Client(h).signUp();
    await other.createWorkspace('Other Stays');
    expect((await other.get('/api/v1/email-settings')).body.settings).toBeNull();
  });

  it('limits test emails per workspace', async () => {
    const c = await new Client(h).signUp();
    await c.createWorkspace('Limit Stays');
    await c.put('/api/v1/email-settings', settings());
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await c.post('/api/v1/email-settings/test')).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[5]).toBe(429);
  });

  it('removing the settings deletes the stored password', async () => {
    const c = await new Client(h).signUp();
    const id = await c.createWorkspace('Remove Stays');
    await c.put('/api/v1/email-settings', settings());
    expect((await c.delete('/api/v1/email-settings')).status).toBe(204);
    const { rows } = await h.owner.db.execute(
      sql`select 1 from tenant_email_settings where tenant_id = ${id}`,
    );
    expect(rows).toHaveLength(0);
  });

  it('system SMTP (EMAIL_TRANSPORT=smtp) delivers password-reset emails', async () => {
    const sys = await createHarness({
      EMAIL_TRANSPORT: 'smtp',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtp.port),
      SMTP_SECURITY: 'none',
      SMTP_USER: 'stays@example.test',
      SMTP_PASSWORD: PASS,
      EMAIL_FROM: 'Bloomstone <no-reply@example.test>',
    });
    try {
      const c = await new Client(sys).signUp();
      const before = smtp.received.length;
      const res = await new Client(sys, c.email).post(`${AUTH}/request-password-reset`, {
        email: c.email,
        redirectTo: 'http://localhost:3000/reset-password',
      });
      expect(res.status).toBe(200);
      const mail = smtp.received.slice(before).find((m) => m.to.includes(c.email));
      expect(mail?.raw.replace(/=\r?\n/g, '')).toMatch(/reset-password\//);
      expect(mail?.from).toBe('no-reply@example.test');
    } finally {
      await sys.close();
    }
  });

  it('a failing system SMTP does not break or reveal the reset request', async () => {
    const broken = await createHarness({
      EMAIL_TRANSPORT: 'smtp',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1',
      SMTP_SECURITY: 'none',
      EMAIL_FROM: 'no-reply@example.test',
    });
    try {
      const c = await new Client(broken).signUp();
      const res = await new Client(broken, c.email).post(`${AUTH}/request-password-reset`, {
        email: c.email,
        redirectTo: 'http://localhost:3000/reset-password',
      });
      expect(res.status).toBe(200);
    } finally {
      await broken.close();
    }
  });
});
