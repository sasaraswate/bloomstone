import { describe, expect, it } from 'vitest';
import { forwardRequestHeaders, forwardResponseHeaders, upstreamUrl } from './api-proxy';

describe('API proxy helpers', () => {
  it('builds the upstream URL and encodes each path segment', () => {
    expect(upstreamUrl('http://api:3001/', ['auth', 'sign-in', 'email'], '?a=1')).toBe(
      'http://api:3001/api/v1/auth/sign-in/email?a=1',
    );
    expect(upstreamUrl('http://api:3001', ['members', '../../health'], '')).toBe(
      'http://api:3001/api/v1/members/..%2F..%2Fhealth',
    );
  });

  it('forwards cookies, origin and client IP but not hop-by-hop headers', () => {
    const out = forwardRequestHeaders(
      new Headers({
        cookie: 'a=1',
        origin: 'http://localhost:3000',
        'x-forwarded-for': '203.0.113.9',
        host: 'localhost:3000',
        connection: 'keep-alive',
        'content-length': '12',
      }),
    );
    expect(out.get('cookie')).toBe('a=1');
    expect(out.get('origin')).toBe('http://localhost:3000');
    expect(out.get('x-forwarded-for')).toBe('203.0.113.9');
    expect(out.has('host')).toBe(false);
    expect(out.has('connection')).toBe(false);
    expect(out.has('content-length')).toBe(false);
  });

  it('keeps multiple Set-Cookie headers separate and drops encoding headers', () => {
    const upstream = new Headers();
    upstream.append('set-cookie', 'a=1; HttpOnly');
    upstream.append('set-cookie', 'b=2; HttpOnly');
    upstream.set('content-encoding', 'gzip');
    upstream.set('content-type', 'application/json');
    const out = forwardResponseHeaders(upstream);
    expect(out.getSetCookie()).toEqual(['a=1; HttpOnly', 'b=2; HttpOnly']);
    expect(out.has('content-encoding')).toBe(false);
    expect(out.get('content-type')).toBe('application/json');
  });
});
