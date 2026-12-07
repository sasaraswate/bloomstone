import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent.js';
import { MAILER, type LogMailer } from '../../src/auth/mailer.js';
import { createDatabase, type DatabaseHandle } from '../../src/db/client.js';
import { appUrl, authUrl, ownerUrl, platformUrl } from '../db/env.js';
import { createTestApp } from '../helpers/app.js';

export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'correct horse battery';
export const AUTH = '/api/v1/auth';

let ipCounter = 0;
/** A distinct fake client IP per test user, so auth rate limits do not bleed between tests. */
export const nextIp = () => {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
};

export interface Harness {
  app: INestApplication;
  owner: DatabaseHandle; // out-of-band verification only (owner role)
  outbox: LogMailer['outbox'];
  close(): Promise<void>;
}

export async function createHarness(env: Record<string, string> = {}): Promise<Harness> {
  const app = await createTestApp({
    DATABASE_URL: appUrl,
    AUTH_DATABASE_URL: authUrl,
    PLATFORM_DATABASE_URL: platformUrl,
    BILLING_SWEEP_ENABLED: 'false',
    AUTH_SECRET: 'test-only-secret-0123456789abcdefghijklmnopqrstuvwxyz',
    APP_PUBLIC_URL: ORIGIN,
    WEB_ORIGINS: ORIGIN,
    EMAIL_TRANSPORT: 'log',
    TRUST_PROXY: '1',
    CHANNEL_SYNC_ENABLED: 'false',
    ...env,
  });
  const owner = createDatabase(ownerUrl!, { max: 2 });
  const outbox = (app.get(MAILER) as LogMailer).outbox ?? [];
  return {
    app,
    owner,
    outbox,
    close: async () => {
      await app.close();
      await owner.close();
    },
  };
}

/**
 * Put a workspace on another plan (as a super-admin would), e.g. so a test can use a
 * feature or limit that Starter does not include. Owner role, out of band.
 */
export async function setPlan(h: Harness, tenantId: string, planCode: string) {
  await h.owner.db.execute(sql`
    update subscriptions set plan_id = (select id from plans where code = ${planCode})
     where tenant_id = ${tenantId} and status in ('trialing', 'active', 'past_due')`);
}

/** A browser-like client: keeps cookies, sends a same-site Origin and its own client IP. */
export class Client {
  readonly agent: TestAgent;
  readonly ip = nextIp();
  id = '';
  tenantHeader?: string;

  constructor(
    readonly h: Harness,
    readonly email = `u-${randomUUID().slice(0, 12)}@example.test`,
    readonly name = 'Test User',
  ) {
    this.agent = request.agent(h.app.getHttpServer());
  }

  private decorate(r: request.Test) {
    r.set('Origin', ORIGIN).set('X-Forwarded-For', this.ip);
    if (this.tenantHeader) r.set('X-Tenant-Id', this.tenantHeader);
    return r;
  }

  get(path: string) {
    return this.decorate(this.agent.get(path));
  }
  post(path: string, body?: object) {
    return this.decorate(this.agent.post(path)).send(body ?? {});
  }
  patch(path: string, body?: object) {
    return this.decorate(this.agent.patch(path)).send(body ?? {});
  }
  put(path: string, body?: object) {
    return this.decorate(this.agent.put(path)).send(body ?? {});
  }
  delete(path: string) {
    return this.decorate(this.agent.delete(path));
  }
  /** POST a raw CSV body (inventory import). */
  postCsv(path: string, csv: string) {
    return this.decorate(this.agent.post(path)).set('Content-Type', 'text/csv').send(csv);
  }

  async signUp(password = PASSWORD) {
    const res = await this.post(`${AUTH}/sign-up/email`, {
      email: this.email,
      password,
      name: this.name,
    });
    if (res.status !== 200) throw new Error(`sign-up failed: ${res.status} ${res.text}`);
    this.id = res.body.user.id;
    return this;
  }

  signIn(password = PASSWORD) {
    return this.post(`${AUTH}/sign-in/email`, { email: this.email, password });
  }

  /**
   * New workspaces start on a Starter trial. Tests of other features move it to the Business
   * example plan (all features, high limits) so plan limits do not get in the way; billing
   * tests pass `plan: 'starter'` to test the limits themselves.
   */
  async createWorkspace(name = 'Test Stays', opts: { plan?: string } = {}) {
    const res = await this.post('/api/v1/workspaces', { name });
    if (res.status !== 201) throw new Error(`create workspace failed: ${res.status} ${res.text}`);
    const id = res.body.workspace.id as string;
    const plan = opts.plan ?? 'business';
    if (plan !== 'starter') await setPlan(this.h, id, plan);
    return id;
  }

  /** Owner/admin invites `email` with `role`; returns the raw token from the invite link. */
  async invite(email: string, role: string) {
    const res = await this.post('/api/v1/invitations', { email, role });
    if (res.status !== 201) throw new Error(`invite failed: ${res.status} ${res.text}`);
    return (res.body.inviteUrl as string).split('/invite/')[1]!;
  }
}

/** Signs up a user and joins them to the inviter's current workspace with `role`. */
export async function memberWithRole(h: Harness, inviter: Client, role: string) {
  const c = await new Client(h).signUp();
  const token = await inviter.invite(c.email, role);
  const res = await c.post('/api/v1/invitations/accept', { token });
  if (res.status !== 200) throw new Error(`accept failed: ${res.status} ${res.text}`);
  return c;
}
