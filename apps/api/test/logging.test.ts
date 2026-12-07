import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { LOG_REDACT_PATHS, requestIdFor, safeLogPath } from '../src/common/logging/logging.js';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  const logger = pino({ redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' } }, stream);
  return { logger, lines };
}

describe('log redaction', () => {
  it('removes credentials and session data from log lines', () => {
    const { logger, lines } = capture();
    logger.info(
      {
        req: { headers: { authorization: 'Bearer abc', cookie: 'session=xyz', 'x-api-key': 'k1' } },
        res: { headers: { 'set-cookie': 'session=xyz' } },
        channel: { apiKey: 'k2', token: 't', credentials: { u: 'p' } },
        user: { password: 'hunter2' },
      },
      'test',
    );
    const out = lines.join('');
    for (const secret of ['Bearer abc', 'session=xyz', 'k1', 'k2', 'hunter2', '"u":"p"']) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[REDACTED]');
  });

  it('emits structured JSON', () => {
    const { logger, lines } = capture();
    logger.info({ tenantId: 't1' }, 'hello');
    expect(JSON.parse(lines[0]!)).toMatchObject({ msg: 'hello', tenantId: 't1', level: 30 });
  });
});

describe('requestIdFor', () => {
  const req = (h: Record<string, string>) => ({ headers: h }) as never;
  it('keeps a safe incoming id', () => {
    expect(requestIdFor(req({ 'x-request-id': 'abc-12345678' }))).toBe('abc-12345678');
  });
  it('replaces unsafe or missing ids with a UUID', () => {
    const uuid = /^[0-9a-f-]{36}$/;
    expect(requestIdFor(req({ 'x-request-id': 'x'.repeat(500) }))).toMatch(uuid);
    expect(requestIdFor(req({ 'x-request-id': 'a\nb' }))).toMatch(uuid);
    expect(requestIdFor(req({}))).toMatch(uuid);
  });
});

describe('safeLogPath', () => {
  it('drops query strings and masks secret tokens carried in the path', () => {
    expect(safeLogPath('/api/v1/auth/reset-password/abcDEF123_-xyz?callbackURL=x')).toBe(
      '/api/v1/auth/reset-password/[REDACTED]',
    );
    expect(safeLogPath('/api/v1/ical/AbCdEfGhIjKlMnOpQrStUvWxYz012345.ics')).toBe(
      '/api/v1/ical/[REDACTED]',
    );
    expect(safeLogPath('/api/v1/invitations/preview?token=secret')).toBe(
      '/api/v1/invitations/preview',
    );
    expect(safeLogPath('/api/v1/members/1b2c')).toBe('/api/v1/members/1b2c');
    expect(safeLogPath('/api/v1/auth/reset-password')).toBe('/api/v1/auth/reset-password');
  });
});
