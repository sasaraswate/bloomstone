import { describe, expect, it } from 'vitest';
import { getSystemStatus } from './system-status';

const respond = (status: number, body: unknown) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('getSystemStatus', () => {
  it('reports a ready API and database', async () => {
    const s = await getSystemStatus('http://api', respond(200, { checks: { database: 'ok' } }));
    expect(s).toMatchObject({ api: 'ok', database: 'ok' });
  });

  it('reports database error when readiness returns 503', async () => {
    const s = await getSystemStatus('http://api/', respond(503, { checks: { database: 'error' } }));
    expect(s).toMatchObject({ api: 'ok', database: 'error' });
  });

  it('treats unknown payloads as database error', async () => {
    const s = await getSystemStatus('http://api', respond(200, { weird: true }));
    expect(s.database).toBe('error');
  });

  it('never throws when the API is down', async () => {
    const failing = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await getSystemStatus('http://api', failing)).toMatchObject({
      api: 'unreachable',
      database: 'unreachable',
    });
  });

  it('calls the readiness endpoint without a double slash', async () => {
    let called = '';
    const spy = (async (url: string) => {
      called = url;
      return new Response('{"checks":{"database":"ok"}}');
    }) as unknown as typeof fetch;
    await getSystemStatus('http://api:3001/', spy);
    expect(called).toBe('http://api:3001/health/ready');
  });
});
