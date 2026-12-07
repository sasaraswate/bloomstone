import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Security headers for every API response. The API serves JSON, CSV and iCalendar only,
 * never HTML, so the policy allows nothing to load or frame it. HSTS is sent when the
 * public URL is HTTPS (the reverse proxy sends it too; repeating it is harmless).
 */
export function securityHeaders(opts: { https: boolean }) {
  const headers: [string, string][] = [
    ['X-Content-Type-Options', 'nosniff'],
    ['X-Frame-Options', 'DENY'],
    ['Referrer-Policy', 'no-referrer'],
    ['Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"],
    ['Cross-Origin-Resource-Policy', 'same-site'],
    ['Cross-Origin-Opener-Policy', 'same-origin'],
    ['Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()'],
  ];
  if (opts.https)
    headers.push(['Strict-Transport-Security', 'max-age=31536000; includeSubDomains']);
  return (_req: IncomingMessage, res: ServerResponse, next: () => void) => {
    for (const [k, v] of headers) res.setHeader(k, v);
    next();
  };
}
