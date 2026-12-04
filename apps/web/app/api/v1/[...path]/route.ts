import type { NextRequest } from 'next/server';
import { forwardRequestHeaders, forwardResponseHeaders, upstreamUrl } from '@/lib/api-proxy';
import { webEnv } from '@/lib/env.server';

export const dynamic = 'force-dynamic';

/**
 * Same-origin proxy: /api/v1/* on the web app → API_INTERNAL_URL/api/v1/*. The API does
 * all authentication and authorization; this route only forwards. In production the
 * reverse proxy (Caddy) sets X-Forwarded-For, which is passed through for rate limiting.
 */
async function proxy(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  try {
    const upstream = await fetch(upstreamUrl(webEnv().API_INTERNAL_URL, path, req.nextUrl.search), {
      method: req.method,
      headers: forwardRequestHeaders(req.headers),
      body: hasBody ? await req.arrayBuffer() : undefined,
      redirect: 'manual',
      cache: 'no-store',
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: forwardResponseHeaders(upstream.headers),
    });
  } catch {
    return Response.json(
      { error: { code: 'SERVICE_UNAVAILABLE', message: 'The service is temporarily unavailable' } },
      { status: 503 },
    );
  }
}

export { proxy as GET, proxy as POST, proxy as PATCH, proxy as PUT, proxy as DELETE };
