import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { createDatabase, type DatabaseHandle } from '../db/client.js';
import { AuthController } from './auth.controller.js';
import { AUTH, AUTH_DATABASE } from './auth.tokens.js';
import { createAuth } from './auth.js';
import { LogMailer, MAILER, NoopMailer, SmtpMailer, type Mailer } from './mailer.js';

/**
 * Authentication. Disabled (routes answer 503) when AUTH_DATABASE_URL or AUTH_SECRET is
 * missing, which env validation allows only outside production.
 */
@Global()
@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: MAILER,
      inject: [ENV, PinoLogger],
      useFactory: (env: Env, logger: PinoLogger): Mailer => {
        logger.setContext('Mailer');
        if (env.EMAIL_TRANSPORT === 'smtp') {
          return new SmtpMailer(
            {
              host: env.SMTP_HOST!,
              port: env.SMTP_PORT,
              security: env.SMTP_SECURITY,
              username: env.SMTP_USER,
              password: env.SMTP_PASSWORD,
              from: env.EMAIL_FROM!,
            },
            logger,
          );
        }
        return env.EMAIL_TRANSPORT === 'log' ? new LogMailer(logger) : new NoopMailer(logger);
      },
    },
    {
      provide: AUTH_DATABASE,
      inject: [ENV],
      useFactory: (env: Env): DatabaseHandle | null =>
        env.AUTH_DATABASE_URL ? createDatabase(env.AUTH_DATABASE_URL, { max: 5 }) : null,
    },
    {
      provide: AUTH,
      inject: [ENV, AUTH_DATABASE, MAILER, PinoLogger],
      useFactory: (env: Env, db: DatabaseHandle | null, mailer: Mailer, logger: PinoLogger) =>
        db && env.AUTH_SECRET
          ? createAuth(env, db.db, mailer, (e) =>
              logger.error({ reason: (e as Error)?.message }, 'password reset email failed'),
            )
          : null,
    },
  ],
  exports: [AUTH, MAILER],
})
export class AuthModule implements OnApplicationShutdown {
  constructor(@Inject(AUTH_DATABASE) private readonly db: DatabaseHandle | null) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db?.close();
  }
}
