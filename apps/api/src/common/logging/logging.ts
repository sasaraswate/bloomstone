import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { Env } from '../../config/env.js';

/**
 * Paths removed from every log line. Logs must never contain credentials, session tokens
 * or guest personal data; prefer logging ids.
 */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.apiKey',
  '*.credentials',
];

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,128}$/;

// Path segments that are secrets (e.g. Better Auth puts the reset token in the URL path).
const SECRET_PATH_SEGMENTS =
  /(\/(?:reset-password|verify-email|invite|invitations\/accept|ical)\/)[^/?#]+/gi;

/** Request path safe to log: no query string, and secret tokens in the path masked. */
export function safeLogPath(url: string): string {
  return url.split('?')[0]!.replace(SECRET_PATH_SEGMENTS, '$1[REDACTED]');
}

/** Accept a well-formed incoming X-Request-Id (e.g. from the proxy), else generate one. */
export function requestIdFor(req: IncomingMessage): string {
  const incoming = req.headers['x-request-id'];
  return typeof incoming === 'string' && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
}

export function loggerParams(env: Env): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' },
      genReqId: (req: IncomingMessage, res: ServerResponse) => {
        const id = requestIdFor(req);
        res.setHeader('x-request-id', id);
        return id;
      },
      // Query strings and some path segments carry tokens (iCal export URLs, password-reset
      // links); log a sanitised path only.
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          path: safeLogPath(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      autoLogging: { ignore: (req) => req.url === '/health' },
      ...(env.LOG_PRETTY
        ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
        : {}),
    },
  };
}
