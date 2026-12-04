import { Body, Controller, Get, Post } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Public } from '../src/auth/decorators.js';
import { ApiError } from '../src/common/errors/api-error.js';
import { toErrorBody } from '../src/common/errors/all-exceptions.filter.js';
import { ZodValidationPipe } from '../src/common/validation/zod-validation.pipe.js';
import { createTestApp } from './helpers/app.js';

const createThing = z.object({ name: z.string().min(1), nights: z.number().int().positive() });

@Public()
@Controller('test-errors')
class ErrorFixtureController {
  @Get('boom')
  boom(): never {
    throw new Error('db password=hunter2 leaked in message');
  }

  @Get('conflict')
  conflict(): never {
    throw new ApiError('CONFLICT', 'Unit is already booked for these nights', { unitId: 'u1' });
  }

  @Get('rls')
  rls(): never {
    throw Object.assign(new Error('Failed query'), {
      cause: { code: '42501', message: 'new row violates row-level security policy for table "x"' },
    });
  }

  @Post('things')
  create(@Body(new ZodValidationPipe(createThing)) body: z.infer<typeof createThing>) {
    return body;
  }
}

describe('standard API error format', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({}, [ErrorFixtureController]);
  });
  afterAll(async () => {
    await app.close();
  });

  it('unknown route → 404 NOT_FOUND with request id in body and header', async () => {
    const res = await http().get('/api/v1/does-not-exist').expect(404);
    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Resource not found', requestId: expect.any(String) },
    });
    expect(res.headers['x-request-id']).toBe(res.body.error.requestId);
  });

  it('reuses a well-formed incoming X-Request-Id and rejects malformed ones', async () => {
    const ok = await http().get('/api/v1/nope').set('x-request-id', 'proxy-req-12345678');
    expect(ok.body.error.requestId).toBe('proxy-req-12345678');
    const bad = await http().get('/api/v1/nope').set('x-request-id', 'bad id with spaces<script>');
    expect(bad.body.error.requestId).not.toContain('<script>');
  });

  it('unexpected exceptions → 500 INTERNAL_ERROR without leaking internals', async () => {
    const res = await http().get('/api/v1/test-errors/boom').expect(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(res.body.error.message).toBe('An unexpected error occurred');
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|stack|password/);
  });

  it('ApiError keeps its code, message and details', async () => {
    const res = await http().get('/api/v1/test-errors/conflict').expect(409);
    expect(res.body.error).toMatchObject({
      code: 'CONFLICT',
      message: 'Unit is already booked for these nights',
      details: { unitId: 'u1' },
    });
  });

  it('PostgreSQL RLS violations → 403 FORBIDDEN without SQL details', async () => {
    const res = await http().get('/api/v1/test-errors/rls').expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(JSON.stringify(res.body)).not.toMatch(/row-level|policy|table/);
  });

  it('Zod validation → 400 VALIDATION_FAILED with per-field details', async () => {
    const res = await http()
      .post('/api/v1/test-errors/things')
      .send({ name: '', nights: 1.5 })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'name',
      'nights',
    ]);
  });

  it('valid input passes through the pipe', async () => {
    const res = await http()
      .post('/api/v1/test-errors/things')
      .send({ name: 'A', nights: 2 })
      .expect(201);
    expect(res.body).toEqual({ name: 'A', nights: 2 });
  });

  it('malformed JSON → 400 BAD_REQUEST', async () => {
    const res = await http()
      .post('/api/v1/test-errors/things')
      .set('content-type', 'application/json')
      .send('{"name":')
      .expect(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('health is not under the API prefix; business routes are', async () => {
    await http().get('/health').expect(200);
    await http().get('/api/v1/health').expect(404);
    await http().get('/test-errors/conflict').expect(404);
  });
});

describe('toErrorBody', () => {
  it('omits requestId when unknown', () => {
    expect(toErrorBody(new Error('x')).body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  });
});
