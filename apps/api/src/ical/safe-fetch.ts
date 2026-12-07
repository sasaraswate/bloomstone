import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { isPrivateAddress } from '../email/smtp.js';

/**
 * Fetch a user-supplied calendar URL without letting it reach our own network (SSRF):
 *
 * - only http: and https: URLs, on the default ports (80/443), with no user:password part;
 * - the host name is resolved once and EVERY address must be public: loopback, private
 *   (10/8, 172.16/12, 192.168/16), link-local (169.254/16, fe80::/10, incl. cloud metadata),
 *   CGNAT, unique-local (fc00::/7), multicast and unspecified addresses are refused;
 * - the connection goes to the address that was checked (no second DNS lookup, so DNS
 *   rebinding cannot switch it), while TLS still verifies the certificate for the host name;
 * - redirects are followed by hand (at most 3), and each new URL is checked the same way;
 *   an https → http downgrade is refused;
 * - the response is capped in size and time; only 200 and 304 are accepted.
 *
 * `allowPrivateNetwork` exists for local development and tests only (env validation refuses
 * it in production).
 */

export type FetchErrorReason =
  | 'invalid_url'
  | 'blocked_host'
  | 'dns'
  | 'timeout'
  | 'connection'
  | 'http_status'
  | 'too_large'
  | 'too_many_redirects';

export class FeedFetchError extends Error {
  constructor(
    readonly reason: FetchErrorReason,
    message: string,
    readonly httpStatus: number | null = null,
  ) {
    super(message);
    this.name = 'FeedFetchError';
  }
}

export interface FetchOptions {
  allowPrivateNetwork?: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  etag?: string | null;
  lastModified?: string | null;
}

export interface FetchResult {
  status: 200 | 304;
  body: string;
  etag: string | null;
  lastModified: string | null;
  finalHost: string;
}

export const MAX_FEED_BYTES = 5 * 1024 * 1024;

/** Validate a feed URL's shape (no network). Returns the parsed URL or throws. */
export function checkFeedUrl(raw: string, opts: { allowPrivateNetwork?: boolean } = {}): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new FeedFetchError('invalid_url', 'This is not a valid web address.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new FeedFetchError('invalid_url', 'Only http:// and https:// addresses are allowed.');
  }
  if (url.username || url.password) {
    throw new FeedFetchError(
      'invalid_url',
      'Addresses with a user name or password are not allowed.',
    );
  }
  if (url.port && !opts.allowPrivateNetwork) {
    throw new FeedFetchError('invalid_url', 'Addresses with a custom port are not allowed.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!opts.allowPrivateNetwork) {
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      throw new FeedFetchError(
        'blocked_host',
        'This address points to a private network and is not allowed.',
      );
    }
    if (isIP(host) && isPrivateAddress(host)) {
      throw new FeedFetchError(
        'blocked_host',
        'This address points to a private network and is not allowed.',
      );
    }
  }
  return url;
}

/** A dns.lookup replacement that refuses non-public answers. */
export function guardedLookup(allowPrivate: boolean): LookupFunction {
  return ((hostname: string, options: object, callback: (...args: unknown[]) => void) => {
    dnsLookup(hostname, { ...(options as object), all: true }, (err, addresses) => {
      if (err) return callback(err);
      const list = addresses as { address: string; family: number }[];
      if (list.length === 0)
        return callback(new FeedFetchError('dns', 'The host name did not resolve.'));
      if (!allowPrivate && list.some((a) => isPrivateAddress(a.address))) {
        return callback(
          new FeedFetchError(
            'blocked_host',
            'This address points to a private network and is not allowed.',
          ),
        );
      }
      if ((options as { all?: boolean }).all) return callback(null, list);
      return callback(null, list[0]!.address, list[0]!.family);
    });
  }) as unknown as LookupFunction;
}

function once(
  url: URL,
  opts: Required<Omit<FetchOptions, 'etag' | 'lastModified'>> & FetchOptions,
) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>(
    (resolve, reject) => {
      const mod = url.protocol === 'https:' ? https : http;
      const headers: Record<string, string> = {
        'User-Agent': 'BloomstoneCalendarSync/1.0',
        Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
        'Accept-Encoding': 'identity',
      };
      if (opts.etag) headers['If-None-Match'] = opts.etag;
      if (opts.lastModified) headers['If-Modified-Since'] = opts.lastModified;
      const req = mod.request(
        url,
        {
          method: 'GET',
          headers,
          lookup: guardedLookup(opts.allowPrivateNetwork ?? false),
          timeout: opts.timeoutMs,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status !== 200) {
            res.resume();
            resolve({ status, headers: res.headers, body: '' });
            return;
          }
          const declared = Number(res.headers['content-length'] ?? 0);
          if (declared > opts.maxBytes) {
            res.destroy();
            reject(new FeedFetchError('too_large', 'The calendar file is too large.'));
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > opts.maxBytes) {
              res.destroy();
              reject(new FeedFetchError('too_large', 'The calendar file is too large.'));
              return;
            }
            chunks.push(c);
          });
          res.on('end', () =>
            resolve({ status, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
          );
          res.on('error', (e) => reject(e));
        },
      );
      const deadline = setTimeout(
        () =>
          req.destroy(new FeedFetchError('timeout', 'The calendar server did not answer in time.')),
        opts.timeoutMs,
      );
      req.on('timeout', () =>
        req.destroy(new FeedFetchError('timeout', 'The calendar server did not answer in time.')),
      );
      req.on('close', () => clearTimeout(deadline));
      req.on('error', (e) => reject(e));
      req.end();
    },
  );
}

function describe(e: unknown): FeedFetchError {
  if (e instanceof FeedFetchError) return e;
  const code = (e as { code?: string }).code ?? '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new FeedFetchError('dns', 'The host name could not be found.');
  }
  if (code === 'ETIMEDOUT')
    return new FeedFetchError('timeout', 'The calendar server did not answer in time.');
  if (code.startsWith('ERR_TLS') || code.includes('CERT')) {
    return new FeedFetchError(
      'connection',
      "The calendar server's security certificate is not valid.",
    );
  }
  return new FeedFetchError('connection', 'Could not connect to the calendar server.');
}

export async function safeFetchFeed(
  rawUrl: string,
  options: FetchOptions = {},
): Promise<FetchResult> {
  const opts = {
    allowPrivateNetwork: false,
    timeoutMs: 20_000,
    maxBytes: MAX_FEED_BYTES,
    maxRedirects: 3,
    ...options,
  };
  let url = checkFeedUrl(rawUrl, opts);
  for (let hop = 0; ; hop++) {
    let res;
    try {
      res = await once(url, opts);
    } catch (e) {
      throw describe(e);
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (hop >= opts.maxRedirects) {
        throw new FeedFetchError(
          'too_many_redirects',
          'The calendar address redirects too many times.',
        );
      }
      const loc = res.headers.location;
      if (!loc)
        throw new FeedFetchError(
          'http_status',
          'The calendar server sent a redirect without a location.',
          res.status,
        );
      const next = checkFeedUrl(new URL(loc, url).toString(), opts);
      if (url.protocol === 'https:' && next.protocol === 'http:') {
        throw new FeedFetchError(
          'blocked_host',
          'The calendar address redirects from https to insecure http.',
        );
      }
      url = next;
      continue;
    }
    if (res.status === 304) {
      return {
        status: 304,
        body: '',
        etag: opts.etag ?? null,
        lastModified: opts.lastModified ?? null,
        finalHost: url.hostname,
      };
    }
    if (res.status !== 200) {
      const hint =
        res.status === 404 || res.status === 410
          ? 'The calendar was not found: the link may have been reset on the other site.'
          : res.status === 401 || res.status === 403
            ? 'The calendar server refused access: the link may have expired.'
            : `The calendar server answered with HTTP ${res.status}.`;
      throw new FeedFetchError('http_status', hint, res.status);
    }
    const header = (h: string | string[] | undefined) => (Array.isArray(h) ? h[0] : h) ?? null;
    return {
      status: 200,
      body: res.body,
      etag: header(res.headers.etag),
      lastModified: header(res.headers['last-modified']),
      finalHost: url.hostname,
    };
  }
}
