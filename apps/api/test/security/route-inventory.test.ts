import 'reflect-metadata';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { IS_PUBLIC, PLATFORM_ADMIN, REQUIRED_PERMISSION } from '../../src/auth/decorators.js';

const SRC = join(import.meta.dirname, '../../src');

function controllerFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? controllerFiles(join(dir, e.name))
      : e.name.endsWith('.controller.ts')
        ? [join(dir, e.name)]
        : [],
  );
}

export interface RouteInfo {
  route: string;
  access: string;
}

async function inventory(): Promise<RouteInfo[]> {
  const routes: RouteInfo[] = [];
  for (const file of controllerFiles(SRC)) {
    const mod = (await import(file)) as Record<string, unknown>;
    for (const exp of Object.values(mod)) {
      if (typeof exp !== 'function') continue;
      const base = Reflect.getMetadata(PATH_METADATA, exp) as string | undefined;
      if (base === undefined) continue;
      const proto = exp.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
        if (path === undefined || method === undefined) continue;
        const meta = (key: string) =>
          Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, exp);
        const access = meta(IS_PUBLIC)
          ? 'public'
          : meta(PLATFORM_ADMIN)
            ? 'platform-admin'
            : ((meta(REQUIRED_PERMISSION) as string | undefined) ?? 'signed-in');
        routes.push({
          route: `${RequestMethod[method]} /${[base, path].filter((p) => p && p !== '/').join('/')} (${relative(SRC, file)}#${name})`,
          access,
        });
      }
    }
  }
  return routes;
}

/**
 * Routes that need only a signed-in user (no workspace permission). Each must work on the
 * user's own data or check workspace membership itself. Adding a route here is a security
 * decision: say why in the review (docs/SECURITY.md).
 */
const SIGNED_IN_ONLY = new Set<string>([
  'GET /me', // the user's own profile and workspace list
  'POST /workspaces', // creates a workspace owned by the caller
  'POST /workspaces/select', // checks membership before setting the cookie
  'POST /invitations/accept', // the token and the invited email are checked
]);

describe('route inventory: every route declares who may call it', () => {
  it('lists only public routes that are meant to be public', async () => {
    const pub = (await inventory())
      .filter((r) => r.access === 'public')
      .map((r) => r.route.replace(/ \(.*$/, ''))
      .sort();
    expect(pub).toEqual([
      'ALL /auth/{*path}', // Better Auth: sign-in, sign-up, reset (rate limited)
      'GET /health',
      'GET /health/ready',
      'GET /ical/:file', // export feed: 256-bit token, hashed
      'GET /invitations/preview', // token required
      'POST /billing/webhooks/:provider', // HMAC signature required
      'POST /channels/webhooks/:accountId', // HMAC signature required
    ]);
  });

  it('has no route that is reachable with only a session unless reviewed', async () => {
    const routes = await inventory();
    expect(routes.length).toBeGreaterThan(50);
    const unreviewed = routes
      .filter((r) => r.access === 'signed-in')
      .map((r) => r.route.replace(/ \(.*$/, ''))
      .filter((r) => !SIGNED_IN_ONLY.has(r));
    expect(unreviewed).toEqual([]);
  });
});
