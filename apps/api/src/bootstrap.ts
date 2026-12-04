import type { INestApplication } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import type { Env } from './config/env.js';

/** Shared HTTP setup for the real server and tests, so tests exercise the same pipeline. */
export function configureApp(app: INestApplication, env: Env): INestApplication {
  app.useLogger(app.get(Logger));
  // Business routes live under /api/v1; health checks stay at the root for load balancers.
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
  app.enableCors({ origin: env.WEB_ORIGINS, credentials: true });
  app.enableShutdownHooks();
  const http = app.getHttpAdapter().getInstance() as { disable?: (s: string) => void };
  http.disable?.('x-powered-by');
  return app;
}
