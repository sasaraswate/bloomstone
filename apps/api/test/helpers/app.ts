import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication, Type } from '@nestjs/common';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/bootstrap.js';
import { loadEnv } from '../../src/config/env.js';

/** Boots the real app pipeline (filters, prefix, logging) with test configuration. */
export async function createTestApp(
  envOverrides: Record<string, string | undefined> = {},
  extraControllers: Type[] = [],
): Promise<INestApplication> {
  const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent', ...envOverrides });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(env)],
    controllers: extraControllers,
  }).compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true, rawBody: true });
  configureApp(app, env);
  await app.init();
  return app;
}
