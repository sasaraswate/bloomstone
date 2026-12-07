import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers/app.js';

describe('health endpoints (no database configured)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns ok with an ISO-8601 UTC timestamp', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('bloomstone-api');
    expect(res.body.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('GET /health/ready reports database not_configured but ready', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', checks: { database: 'not_configured' } });
  });

  it('does not advertise the framework', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('sends security headers on every response', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/nothing-here');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });
});

describe('health endpoints (database unreachable)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // Port 1 on localhost: nothing listens there, so the connection is refused quickly.
    app = await createTestApp({ DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/none' });
  });
  afterAll(async () => {
    await app.close();
  });

  it('liveness stays 200 while readiness returns 503', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
    const res = await request(app.getHttpServer()).get('/health/ready').expect(503);
    expect(res.body).toMatchObject({ status: 'error', checks: { database: 'error' } });
  });
});
