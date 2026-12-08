import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import type { Env } from './config/env.js';
import { securityHeaders } from './common/http/security-headers.js';

/** Shared HTTP setup for the real server and tests, so tests exercise the same pipeline. */
export function configureApp(app: INestApplication, env: Env): INestApplication {
  app.useLogger(app.get(Logger));
  // Business routes live under /api/v1; health checks stay at the root for load balancers.
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
  app.enableCors({ origin: env.WEB_ORIGINS, credentials: true });
  app.enableShutdownHooks();
  // Inventory CSV import sends the file as the request body (2 MB cap, enforced again in the route).
  (app as NestExpressApplication).useBodyParser('text', { type: 'text/csv', limit: '2mb' });
  const http = app.getHttpAdapter().getInstance() as {
    disable?: (s: string) => void;
    set?: (k: string, v: unknown) => void;
  };
  http.disable?.('x-powered-by');
  app.use(securityHeaders({ https: env.APP_PUBLIC_URL.startsWith('https://') }));
  // Client IP for rate limiting: trust exactly TRUST_PROXY proxy hops (0 = none).
  http.set?.('trust proxy', env.TRUST_PROXY > 0 ? env.TRUST_PROXY : false);
  return app;
}
