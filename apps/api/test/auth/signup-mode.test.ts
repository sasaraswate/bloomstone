import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authConfigured } from '../db/env.js';
import { AUTH, Client, createHarness, PASSWORD, type Harness } from './harness.js';

/**
 * SIGNUP_MODE=invite_only: a server used by one business does not accept strangers' sign-ups,
 * but an invited person can still create their account from the invitation link.
 */
describe.skipIf(!authConfigured)('sign-up mode: invite only', () => {
  let open: Harness; // creates the owner and the invitation, as the first set-up does
  let closed: Harness;
  let owner: Client;
  beforeAll(async () => {
    open = await createHarness();
    closed = await createHarness({ SIGNUP_MODE: 'invite_only' });
    owner = await new Client(open).signUp();
    await owner.createWorkspace('Invite Only Stays');
  });
  afterAll(async () => {
    await closed?.close();
    await open?.close();
  });

  const signUp = (c: Client, invite?: string) => {
    const r = c.agent
      .post(`${AUTH}/sign-up/email`)
      .set('Origin', 'http://localhost:3000')
      .set('X-Forwarded-For', c.ip);
    if (invite) r.set('X-Bloomstone-Invite', invite);
    return r.send({ email: c.email, password: PASSWORD, name: 'New Person' });
  };

  it('refuses a sign-up without an invitation, with a message the form can show', async () => {
    const res = await signUp(new Client(closed));
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'SIGNUP_INVITE_ONLY' });
    expect(res.body.message).toMatch(/invitation/);
  });

  it('refuses an invitation token issued for another email address', async () => {
    const token = await owner.invite(
      `someone-${randomUUID().slice(0, 8)}@example.test`,
      'operations',
    );
    const res = await signUp(new Client(closed), token);
    expect(res.status).toBe(403);
  });

  it('refuses a malformed or unknown token', async () => {
    expect((await signUp(new Client(closed), 'not a token')).status).toBe(403);
    expect((await signUp(new Client(closed), 'A'.repeat(43))).status).toBe(403);
  });

  it('lets the invited person sign up and join, and the token works once only', async () => {
    const invitee = new Client(closed);
    const token = await owner.invite(invitee.email, 'operations');
    const res = await signUp(invitee, token);
    expect(res.status).toBe(200);
    const accepted = await invitee.post('/api/v1/invitations/accept', { token });
    expect(accepted.status).toBe(200);
    // A used invitation does not let a second account in.
    const other = new Client(closed, invitee.email.replace('@', '+2@'));
    expect((await signUp(other, token)).status).toBe(403);
  });

  it('still lets existing users sign in', async () => {
    const c = new Client(closed, owner.email);
    expect((await c.signIn()).status).toBe(200);
  });

  it('leaves sign-up open by default', async () => {
    const res = await signUp(new Client(open));
    expect(res.status).toBe(200);
  });
});
