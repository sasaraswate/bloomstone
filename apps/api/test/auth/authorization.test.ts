import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLES, can, type Role } from '../../src/auth/permissions.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from './harness.js';

/**
 * Prompt 4 acceptance: server-side authorization for every role, owner protections,
 * invitations, and cross-tenant access attempts (header, cookie, switcher).
 */
describe.skipIf(!authConfigured)('authorization and tenant access', () => {
  let h: Harness;
  let owner: Client;
  let workspaceId: string;
  const byRole = {} as Record<Role, Client>;

  beforeAll(async () => {
    h = await createHarness();
    owner = await new Client(h).signUp();
    workspaceId = await owner.createWorkspace('Role Matrix Stays');
    byRole.owner = owner;
    for (const role of ROLES.filter((r) => r !== 'owner'))
      byRole[role] = await memberWithRole(h, owner, role);
  });
  afterAll(async () => h?.close());

  // One representative request per permission-guarded route. `expected` comes from the matrix.
  const routes: {
    name: string;
    permission: keyof typeof PERMISSIONS;
    run: (c: Client) => Promise<number>;
  }[] = [
    {
      name: 'GET /workspace',
      permission: 'workspace.read',
      run: async (c) => (await c.get('/api/v1/workspace')).status,
    },
    {
      name: 'PATCH /workspace',
      permission: 'workspace.update',
      run: async (c) => (await c.patch('/api/v1/workspace', { timeZone: 'Asia/Kolkata' })).status,
    },
    {
      name: 'GET /members',
      permission: 'members.read',
      run: async (c) => (await c.get('/api/v1/members')).status,
    },
    {
      name: 'GET /invitations',
      permission: 'members.manage',
      run: async (c) => (await c.get('/api/v1/invitations')).status,
    },
    {
      name: 'POST /invitations',
      permission: 'members.manage',
      run: async (c) =>
        (
          await c.post('/api/v1/invitations', {
            email: `x-${randomUUID()}@example.test`,
            role: 'read_only',
          })
        ).status,
    },
  ];

  for (const role of ROLES) {
    for (const route of routes) {
      const allowed = can(role, route.permission);
      it(`${role} ${allowed ? 'may' : 'may not'} ${route.name}`, async () => {
        const status = await route.run(byRole[role]);
        if (allowed) expect(status).toBeLessThan(300);
        else expect(status).toBe(403);
      });
    }
  }

  it('the permission matrix matches the playbook roles', () => {
    expect([...ROLES]).toEqual(['owner', 'admin', 'manager', 'operations', 'read_only']);
    // read_only can only read (and send feedback, which changes no workspace data); only the
    // owner manages billing.
    for (const [perm, roles] of Object.entries(PERMISSIONS)) {
      if (!perm.endsWith('.read') && perm !== 'feedback.send')
        expect(roles, perm).not.toContain('read_only');
    }
    expect(PERMISSIONS['billing.manage']).toEqual(['owner']);
  });

  it('/me reports the role and permissions the web app may use to hide actions', async () => {
    const me = await byRole.read_only.get('/api/v1/me');
    expect(me.body.currentWorkspace.role).toBe('read_only');
    expect(me.body.currentWorkspace.permissions).not.toContain('members.manage');
  });

  describe('member management rules', () => {
    const memberId = async (c: Client) =>
      (
        (await owner.get('/api/v1/members')).body.members as {
          userId: string;
          membershipId: string;
        }[]
      ).find((m) => m.userId === c.id)!.membershipId;

    it('admins cannot grant owner or change an owner; owners can', async () => {
      const admin = byRole.admin;
      const target = await memberWithRole(h, owner, 'read_only');
      const tId = await memberId(target);
      expect((await admin.patch(`/api/v1/members/${tId}`, { role: 'owner' })).status).toBe(403);
      expect((await admin.patch(`/api/v1/members/${tId}`, { role: 'operations' })).status).toBe(
        200,
      );
      expect(
        (await admin.patch(`/api/v1/members/${await memberId(owner)}`, { role: 'admin' })).status,
      ).toBe(403);
      expect((await admin.delete(`/api/v1/members/${await memberId(owner)}`)).status).toBe(403);
      expect((await owner.patch(`/api/v1/members/${tId}`, { role: 'owner' })).status).toBe(200);
      expect((await owner.delete(`/api/v1/members/${tId}`)).status).toBe(204);
    });

    it('nobody can change their own role', async () => {
      expect(
        (await owner.patch(`/api/v1/members/${await memberId(owner)}`, { role: 'admin' })).status,
      ).toBe(403);
    });

    it('the last owner cannot leave; with a second owner they can', async () => {
      const solo = await new Client(h).signUp();
      await solo.createWorkspace('Solo');
      expect((await solo.delete('/api/v1/members/me')).status).toBe(409);

      const second = await memberWithRole(h, solo, 'admin');
      const list = (await solo.get('/api/v1/members')).body.members as {
        userId: string;
        membershipId: string;
      }[];
      const secondId = list.find((m) => m.userId === second.id)!.membershipId;
      expect((await solo.patch(`/api/v1/members/${secondId}`, { role: 'owner' })).status).toBe(200);
      expect((await solo.delete('/api/v1/members/me')).status).toBe(204);
      expect((await solo.get('/api/v1/workspace')).status).toBe(400); // no workspace left
      // The remaining (now only) owner cannot be demoted by anyone.
      const remaining = (await second.get('/api/v1/members')).body.members;
      expect(remaining).toHaveLength(1);
      expect((await second.delete('/api/v1/members/me')).status).toBe(409);
    });

    it('a removed member loses access immediately, and the removal is audited', async () => {
      const m = await memberWithRole(h, owner, 'operations');
      expect((await m.get('/api/v1/workspace')).status).toBe(200);
      expect((await owner.delete(`/api/v1/members/${await memberId(m)}`)).status).toBe(204);
      // Their browser still remembers the workspace (cookie), but membership is re-checked.
      expect((await m.get('/api/v1/workspace')).status).toBe(403);
      m.tenantHeader = workspaceId;
      expect((await m.get('/api/v1/workspace')).status).toBe(403);
      const { rows } = await h.owner.db.execute<{ n: number }>(
        sql`select count(*)::int as n from audit_logs where tenant_id = ${workspaceId} and action = 'member.removed'`,
      );
      expect(rows[0]!.n).toBeGreaterThanOrEqual(1);
    });
  });

  describe('invitations', () => {
    it('show a preview, are single-use and bound to the invited email', async () => {
      const email = `inv-${randomUUID().slice(0, 8)}@example.test`;
      const token = await owner.invite(email, 'operations');
      const preview = await new Client(h).get(`/api/v1/invitations/preview?token=${token}`);
      expect(preview.body).toEqual({
        workspaceName: 'Role Matrix Stays',
        email,
        role: 'operations',
        state: 'open',
      });

      const stranger = await new Client(h).signUp();
      const wrong = await stranger.post('/api/v1/invitations/accept', { token });
      expect(wrong.status).toBe(403);
      expect(wrong.body.error.details.reason).toBe('email_mismatch');

      const invitee = await new Client(h, email).signUp();
      expect((await invitee.post('/api/v1/invitations/accept', { token })).status).toBe(200);
      const reused = await invitee.post('/api/v1/invitations/accept', { token });
      expect(reused.status).toBe(409);
      expect(reused.body.error.details.reason).toBe('used');
    });

    it('cannot be accepted once revoked or expired', async () => {
      const email = `rev-${randomUUID().slice(0, 8)}@example.test`;
      const token = await owner.invite(email, 'read_only');
      const list = (await owner.get('/api/v1/invitations')).body.invitations as {
        id: string;
        email: string;
      }[];
      const id = list.find((i) => i.email === email)!.id;
      expect(list[0]).not.toHaveProperty('tokenHash');
      expect((await owner.delete(`/api/v1/invitations/${id}`)).status).toBe(204);
      const invitee = await new Client(h, email).signUp();
      const revoked = await invitee.post('/api/v1/invitations/accept', { token });
      expect(revoked.body.error.details.reason).toBe('revoked');

      const token2 = await owner.invite(email, 'read_only');
      await h.owner.db.execute(
        sql`update tenant_invitations set expires_at = now() - interval '1 minute' where lower(email) = ${email} and revoked_at is null`,
      );
      const expired = await invitee.post('/api/v1/invitations/accept', { token: token2 });
      expect(expired.body.error.details.reason).toBe('expired');
      // An expired invitation does not block a fresh one.
      await owner.invite(email, 'read_only');
    });

    it('cannot invite an existing member, an owner, or twice', async () => {
      expect(
        (await owner.post('/api/v1/invitations', { email: byRole.manager.email, role: 'admin' }))
          .status,
      ).toBe(409);
      expect(
        (await owner.post('/api/v1/invitations', { email: 'o@example.test', role: 'owner' }))
          .status,
      ).toBe(400);
      const email = `dup-${randomUUID().slice(0, 8)}@example.test`;
      await owner.invite(email, 'manager');
      expect((await owner.post('/api/v1/invitations', { email, role: 'manager' })).status).toBe(
        409,
      );
    });

    it('an unknown token reveals nothing', async () => {
      const token = 'A'.repeat(43);
      expect((await new Client(h).get(`/api/v1/invitations/preview?token=${token}`)).status).toBe(
        404,
      );
      const c = await new Client(h).signUp();
      expect((await c.post('/api/v1/invitations/accept', { token })).status).toBe(404);
    });
  });

  describe('cross-tenant access', () => {
    let outsider: Client;
    let outsiderWs: string;
    beforeAll(async () => {
      outsider = await new Client(h).signUp();
      outsiderWs = await outsider.createWorkspace('Outsider Stays');
    });

    it('a forged X-Tenant-Id header for another workspace is refused', async () => {
      const c = new Client(h, outsider.email);
      await c.signIn();
      c.tenantHeader = workspaceId;
      for (const path of ['/api/v1/workspace', '/api/v1/members', '/api/v1/invitations']) {
        const res = await c.get(path);
        expect(res.status, path).toBe(403);
      }
      expect((await c.patch('/api/v1/workspace', { name: 'Hacked' })).status).toBe(403);
      expect((await owner.get('/api/v1/workspace')).body.name).toBe('Role Matrix Stays');
    });

    it('a forged workspace cookie is refused, as are unknown and malformed ids', async () => {
      const c = new Client(h, outsider.email);
      const login = await c.signIn();
      const session = (login.headers['set-cookie'] as unknown as string[])
        .find((v) => v.startsWith('bloomstone.session_token='))!
        .split(';')[0];
      const forged = await request(h.app.getHttpServer())
        .get('/api/v1/workspace')
        .set('X-Forwarded-For', c.ip)
        .set('Cookie', `${session}; bloomstone.tenant=${workspaceId}`);
      expect(forged.status).toBe(403);
      const own = await request(h.app.getHttpServer())
        .get('/api/v1/workspace')
        .set('X-Forwarded-For', c.ip)
        .set('Cookie', `${session}; bloomstone.tenant=${outsiderWs}`);
      expect(own.status).toBe(200);
      c.tenantHeader = randomUUID();
      expect((await c.get('/api/v1/workspace')).status).toBe(403);
      c.tenantHeader = "' or 1=1 --";
      expect((await c.get('/api/v1/workspace')).status).toBe(403);
    });

    it('cannot switch to a workspace the user does not belong to', async () => {
      const res = await outsider.post('/api/v1/workspaces/select', { workspaceId });
      expect(res.status).toBe(403);
    });

    it('cannot manage members of another workspace by id', async () => {
      const ids = (
        (await owner.get('/api/v1/members')).body.members as { membershipId: string }[]
      ).map((m) => m.membershipId);
      outsider.tenantHeader = outsiderWs;
      for (const id of ids.slice(0, 2)) {
        expect((await outsider.patch(`/api/v1/members/${id}`, { role: 'read_only' })).status).toBe(
          404,
        );
        expect((await outsider.delete(`/api/v1/members/${id}`)).status).toBe(404);
      }
      outsider.tenantHeader = undefined;
    });

    it('a member of several workspaces must choose one, and can switch', async () => {
      const multi = await memberWithRole(h, owner, 'read_only');
      const token = await outsider.invite(multi.email, 'manager');
      expect((await multi.post('/api/v1/invitations/accept', { token })).status).toBe(200);
      // Accepting selected the new workspace.
      let me = await multi.get('/api/v1/me');
      expect(me.body.workspaces).toHaveLength(2);
      expect(me.body.currentWorkspace).toMatchObject({ id: outsiderWs, role: 'manager' });
      expect((await multi.patch('/api/v1/workspace', { name: 'Outsider Stays' })).status).toBe(403);

      expect((await multi.post('/api/v1/workspaces/select', { workspaceId })).status).toBe(200);
      me = await multi.get('/api/v1/me');
      expect(me.body.currentWorkspace).toMatchObject({ id: workspaceId, role: 'read_only' });
      expect((await multi.get('/api/v1/workspace')).body.name).toBe('Role Matrix Stays');

      // Without any selection, a multi-workspace user is asked to choose.
      const fresh = new Client(h, multi.email);
      await fresh.signIn();
      const res = await fresh.get('/api/v1/workspace');
      expect(res.status).toBe(400);
      expect(res.body.error.details.reason).toBe('workspace_not_selected');
    });
  });
});
