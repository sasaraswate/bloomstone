import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkFeedUrl,
  FeedFetchError,
  guardedLookup,
  safeFetchFeed,
} from '../../src/ical/safe-fetch.js';

const reason = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as FeedFetchError).reason;
  }
  return 'accepted';
};

describe('feed URL checks (SSRF)', () => {
  it.each([
    ['ftp://example.com/cal.ics', 'invalid_url'],
    ['file:///etc/passwd', 'invalid_url'],
    ['javascript:alert(1)', 'invalid_url'],
    ['not a url', 'invalid_url'],
    ['https://user:pw@example.com/cal.ics', 'invalid_url'],
    ['https://example.com:8443/cal.ics', 'invalid_url'],
    ['http://localhost/cal.ics', 'blocked_host'],
    ['http://api.localhost/cal.ics', 'blocked_host'],
    ['http://printer.local/cal.ics', 'blocked_host'],
    ['http://127.0.0.1/cal.ics', 'blocked_host'],
    ['http://2130706433/cal.ics', 'blocked_host'], // 127.0.0.1 as a number
    ['http://0x7f.1/cal.ics', 'blocked_host'],
    ['http://10.0.0.5/cal.ics', 'blocked_host'],
    ['http://192.168.1.1/cal.ics', 'blocked_host'],
    ['http://172.20.0.1/cal.ics', 'blocked_host'],
    ['http://169.254.169.254/latest/meta-data/', 'blocked_host'], // cloud metadata
    ['http://100.64.0.1/cal.ics', 'blocked_host'],
    ['http://0.0.0.0/cal.ics', 'blocked_host'],
    ['http://[::1]/cal.ics', 'blocked_host'],
    ['http://[::ffff:127.0.0.1]/cal.ics', 'blocked_host'],
    ['http://[::ffff:a9fe:a9fe]/cal.ics', 'blocked_host'],
    ['http://[fd00::1]/cal.ics', 'blocked_host'],
    ['http://[fe80::1]/cal.ics', 'blocked_host'],
  ])('refuses %s', (url, expected) => {
    expect(reason(() => checkFeedUrl(url))).toBe(expected);
  });

  it.each([
    'https://www.airbnb.com/calendar/ical/123.ics?s=abc',
    'https://admin.booking.com/hotel/hoteladmin/ical.html?t=abc',
    'http://8.8.8.8/cal.ics',
    'https://[2606:4700:4700::1111]/cal.ics',
  ])('accepts %s', (url) => {
    expect(reason(() => checkFeedUrl(url))).toBe('accepted');
  });

  it('refuses a public-looking name that resolves to a private address (checked at connect time)', async () => {
    const lookup = guardedLookup(false) as unknown as (
      h: string,
      o: object,
      cb: (err: Error | null, ...rest: unknown[]) => void,
    ) => void;
    const err = await new Promise<Error | null>((resolve) =>
      lookup('localhost', {}, (e) => resolve(e)),
    );
    expect(err).toBeInstanceOf(FeedFetchError);
    expect((err as FeedFetchError).reason).toBe('blocked_host');
    await expect(safeFetchFeed('http://localhost/x.ics')).rejects.toMatchObject({
      reason: 'blocked_host',
    });
  });
});

describe('feed download (local server, private network allowed for the test)', () => {
  let server: Server;
  let base = '';
  const big = 'X'.repeat(64 * 1024);
  beforeAll(async () => {
    server = createServer((req, res) => {
      const u = req.url ?? '';
      if (u === '/ok.ics') {
        if (req.headers['if-none-match'] === '"v1"') {
          res.writeHead(304).end();
          return;
        }
        res
          .writeHead(200, { 'Content-Type': 'text/calendar', ETag: '"v1"' })
          .end('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n');
      } else if (u === '/redirect') res.writeHead(302, { Location: '/ok.ics' }).end();
      else if (u === '/loop') res.writeHead(302, { Location: '/loop' }).end();
      else if (u === '/to-ftp') res.writeHead(302, { Location: 'ftp://example.com/x' }).end();
      else if (u === '/to-userinfo')
        res.writeHead(302, { Location: 'http://a:b@example.com/x' }).end();
      else if (u === '/big') res.writeHead(200).end(big);
      else if (u === '/slow') setTimeout(() => res.writeHead(200).end('late'), 2_000);
      else if (u === '/gone') res.writeHead(404).end();
      else if (u === '/denied') res.writeHead(403).end();
      else res.writeHead(500).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  const opts = { allowPrivateNetwork: true };

  it('refuses this local server unless private networks are explicitly allowed', async () => {
    await expect(safeFetchFeed(`${base}/ok.ics`)).rejects.toMatchObject({
      reason: expect.stringMatching(/invalid_url|blocked_host/),
    });
  });

  it('downloads, follows a redirect and supports conditional requests', async () => {
    const r = await safeFetchFeed(`${base}/redirect`, opts);
    expect(r).toMatchObject({ status: 200, etag: '"v1"' });
    expect(r.body).toContain('BEGIN:VCALENDAR');
    const again = await safeFetchFeed(`${base}/ok.ics`, { ...opts, etag: '"v1"' });
    expect(again.status).toBe(304);
  });

  it('re-checks every redirect and stops redirect loops', async () => {
    await expect(safeFetchFeed(`${base}/to-ftp`, opts)).rejects.toMatchObject({
      reason: 'invalid_url',
    });
    await expect(safeFetchFeed(`${base}/to-userinfo`, opts)).rejects.toMatchObject({
      reason: 'invalid_url',
    });
    await expect(safeFetchFeed(`${base}/loop`, opts)).rejects.toMatchObject({
      reason: 'too_many_redirects',
    });
  });

  it('caps size and time, and explains HTTP errors', async () => {
    await expect(safeFetchFeed(`${base}/big`, { ...opts, maxBytes: 1024 })).rejects.toMatchObject({
      reason: 'too_large',
    });
    await expect(safeFetchFeed(`${base}/slow`, { ...opts, timeoutMs: 300 })).rejects.toMatchObject({
      reason: 'timeout',
    });
    await expect(safeFetchFeed(`${base}/gone`, opts)).rejects.toMatchObject({
      reason: 'http_status',
      httpStatus: 404,
      message: expect.stringMatching(/not found/),
    });
    await expect(safeFetchFeed(`${base}/denied`, opts)).rejects.toMatchObject({
      httpStatus: 403,
      message: expect.stringMatching(/refused/),
    });
  });
});
