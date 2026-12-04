import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../helpers/app.js';
import { appUrl, dbConfigured } from './env.js';

describe.skipIf(!dbConfigured)('GET /health/ready with a real database', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp({ DATABASE_URL: appUrl });
  });
  afterAll(async () => {
    await app?.close();
  });

  it('reports the database as ok using the app role', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', checks: { database: 'ok' } });
  });
});
