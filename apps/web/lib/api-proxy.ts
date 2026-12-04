/**
 * Pure helpers for the same-origin API proxy (app/api/v1/[...path]/route.ts). The browser
 * only ever talks to the web origin, so session cookies are first-party and never sent to
 * another host.
 */

// Hop-by-hop and host-specific headers that must not be forwarded.
const DROP_REQUEST = new Set([
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-authorization',
  'te',
  'trailer',
  'content-length',
]);
const DROP_RESPONSE = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'content-length',
]);

export function upstreamUrl(apiBase: string, pathSegments: string[], search: string): string {
  const safe = pathSegments.map((s) => encodeURIComponent(s)).join('/');
  return `${apiBase.replace(/\/$/, '')}/api/v1/${safe}${search}`;
}

export function forwardRequestHeaders(incoming: Headers): Headers {
  const out = new Headers();
  incoming.forEach((value, key) => {
    if (!DROP_REQUEST.has(key.toLowerCase())) out.set(key, value);
  });
  return out;
}

export function forwardResponseHeaders(upstream: Headers): Headers {
  const out = new Headers();
  upstream.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k !== 'set-cookie' && !DROP_RESPONSE.has(k)) out.set(key, value);
  });
  // Multiple Set-Cookie headers must stay separate.
  for (const cookie of upstream.getSetCookie()) out.append('set-cookie', cookie);
  return out;
}
