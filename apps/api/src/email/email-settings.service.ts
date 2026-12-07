import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { eq } from 'drizzle-orm';
import { MAILER, type Mailer, type OutgoingEmail } from '../auth/mailer.js';
import { ApiError } from '../common/errors/api-error.js';
import { DEV_SECRETS_KEY, SecretBox } from '../common/secret-box.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import { tenantEmailSettings, tenants } from '../db/schema/index.js';
import { withTenant, type TenantContext } from '../db/tenant-context.js';
import type { UpdateEmailSettingsInput } from './schemas.js';
import {
  describeSmtpError,
  sendSmtp,
  SMTP_PORTS,
  SMTP_PRESETS,
  type SmtpSecurity,
} from './smtp.js';

type Row = typeof tenantEmailSettings.$inferSelect;

export interface DeliveryResult {
  delivered: boolean;
  via: 'workspace' | 'system' | 'none';
  error?: string;
}

const TEST_LIMIT = { max: 5, windowMs: 10 * 60 * 1000 };

/**
 * A workspace's own outgoing email (SMTP), e.g. its Gmail account, configured in Settings.
 * Workspace emails (invitations now; guest messages later) use it when enabled and fall back
 * to the system mailer (EMAIL_TRANSPORT) otherwise. Account emails such as password resets
 * are not tied to a workspace and always use the system mailer.
 */
@Injectable()
export class EmailSettingsService {
  private readonly box: SecretBox;
  private readonly testLog = new Map<string, number[]>();

  constructor(
    @Inject(DATABASE) private readonly handle: DatabaseHandle | null,
    @Inject(ENV) private readonly env: Env,
    @Inject(MAILER) private readonly systemMailer: Mailer,
    private readonly logger: PinoLogger,
  ) {
    this.box = new SecretBox(env.SECRETS_ENCRYPTION_KEY ?? DEV_SECRETS_KEY);
    this.logger.setContext('EmailSettings');
  }

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private get production() {
    return this.env.NODE_ENV === 'production';
  }

  private view(row: Row | undefined) {
    if (!row) return null;
    const { passwordEncrypted, updatedByUserId: _u, tenantId: _t, ...rest } = row;
    return { ...rest, passwordSet: passwordEncrypted !== null };
  }

  /** Settings without the password, plus what the system mailer does. */
  async get(ctx: TenantContext) {
    const row = await withTenant(this.db, ctx, async (tx) => {
      const [r] = await tx
        .select()
        .from(tenantEmailSettings)
        .where(eq(tenantEmailSettings.tenantId, ctx.tenantId));
      return r;
    });
    return {
      settings: this.view(row),
      presets: SMTP_PRESETS,
      system: {
        transport: this.env.EMAIL_TRANSPORT,
        delivers: this.systemMailer.delivers,
      },
      allowUnencrypted: !this.production,
    };
  }

  async update(ctx: TenantContext, input: UpdateEmailSettingsInput) {
    if (this.production) {
      if (input.security === 'none') {
        throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
          { path: 'security', message: 'unencrypted connections are not allowed' },
        ]);
      }
      if (!(SMTP_PORTS as readonly number[]).includes(input.port)) {
        throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
          { path: 'port', message: `use one of the mail ports ${SMTP_PORTS.join(', ')}` },
        ]);
      }
    }
    return withTenant(this.db, ctx, async (tx) => {
      const [current] = await tx
        .select()
        .from(tenantEmailSettings)
        .where(eq(tenantEmailSettings.tenantId, ctx.tenantId))
        .for('update');
      const { password, ...fields } = input;
      const passwordEncrypted =
        password === undefined
          ? (current?.passwordEncrypted ?? null)
          : password === ''
            ? null
            : this.box.encrypt(password, ctx.tenantId);
      if (fields.username && !passwordEncrypted && fields.enabled) {
        throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
          { path: 'password', message: 'enter the password (for Gmail, an App Password)' },
        ]);
      }
      const connectionChanged =
        !current ||
        current.host !== fields.host ||
        current.port !== fields.port ||
        current.security !== fields.security ||
        current.username !== (fields.username ?? null) ||
        password !== undefined ||
        current.fromEmail !== fields.fromEmail;
      const values = {
        ...fields,
        username: fields.username ?? null,
        fromName: fields.fromName ?? null,
        replyTo: fields.replyTo ?? null,
        passwordEncrypted,
        updatedByUserId: ctx.actorUserId ?? null,
        // A changed connection has not been tested yet.
        ...(connectionChanged ? { lastTestAt: null, lastTestOk: null, lastTestError: null } : {}),
      };
      const [row] = await tx
        .insert(tenantEmailSettings)
        .values({ tenantId: ctx.tenantId, ...values })
        .onConflictDoUpdate({ target: tenantEmailSettings.tenantId, set: values })
        .returning();
      const summary = (r: Row | undefined | null) =>
        r && {
          enabled: r.enabled,
          provider: r.provider,
          host: r.host,
          port: r.port,
          security: r.security,
          username: r.username,
          fromEmail: r.fromEmail,
          fromName: r.fromName,
          replyTo: r.replyTo,
        };
      await recordAudit(tx, ctx, {
        action: current ? 'email_settings.updated' : 'email_settings.created',
        entityType: 'email_settings',
        entityId: ctx.tenantId,
        before: summary(current) ?? undefined,
        // Never the password itself; only whether it changed.
        after: { ...summary(row), loginUpdated: password !== undefined },
      });
      return this.view(row);
    });
  }

  async remove(ctx: TenantContext) {
    await withTenant(this.db, ctx, async (tx) => {
      const [row] = await tx
        .delete(tenantEmailSettings)
        .where(eq(tenantEmailSettings.tenantId, ctx.tenantId))
        .returning({ host: tenantEmailSettings.host });
      if (row) {
        await recordAudit(tx, ctx, {
          action: 'email_settings.removed',
          entityType: 'email_settings',
          entityId: ctx.tenantId,
          before: { host: row.host },
        });
      }
    });
  }

  /** Send a test message with the saved settings to the signed-in user's own address. */
  async test(ctx: TenantContext, to: string) {
    const now = Date.now();
    const recent = (this.testLog.get(ctx.tenantId) ?? []).filter(
      (t) => now - t < TEST_LIMIT.windowMs,
    );
    if (recent.length >= TEST_LIMIT.max) {
      throw new ApiError('RATE_LIMITED', 'Too many test emails. Try again in a few minutes.');
    }
    this.testLog.set(ctx.tenantId, [...recent, now]);

    const { row, workspace } = await withTenant(this.db, ctx, async (tx) => {
      const [r] = await tx
        .select()
        .from(tenantEmailSettings)
        .where(eq(tenantEmailSettings.tenantId, ctx.tenantId));
      const [t] = await tx.select({ name: tenants.name }).from(tenants);
      return { row: r, workspace: t?.name ?? 'your workspace' };
    });
    if (!row) throw new ApiError('BAD_REQUEST', 'Save the email settings first');

    let error: string | undefined;
    try {
      await this.sendWith(row, {
        to,
        subject: `Test email from ${workspace} (Bloomstone)`,
        text: `This is a test email from Bloomstone.\n\nIf you can read this, ${workspace} can send email through ${row.host}.`,
      });
    } catch (e) {
      error = describeSmtpError(e).message;
    }
    await withTenant(this.db, ctx, async (tx) => {
      await tx
        .update(tenantEmailSettings)
        .set({ lastTestAt: new Date(), lastTestOk: !error, lastTestError: error ?? null })
        .where(eq(tenantEmailSettings.tenantId, ctx.tenantId));
      await recordAudit(tx, ctx, {
        action: 'email_settings.tested',
        entityType: 'email_settings',
        entityId: ctx.tenantId,
        after: { ok: !error, error: error ?? null },
      });
    });
    return { ok: !error, error: error ?? null, sentTo: to };
  }

  private async sendWith(row: Row, message: OutgoingEmail) {
    const password = row.passwordEncrypted
      ? this.box.decrypt(row.passwordEncrypted, row.tenantId)
      : null;
    await sendSmtp(
      {
        host: row.host,
        port: row.port,
        security: row.security as SmtpSecurity,
        username: row.username,
        password,
        from: row.fromName ? { name: row.fromName, address: row.fromEmail } : row.fromEmail,
        replyTo: row.replyTo,
      },
      message,
      { publicOnly: this.production },
    );
  }

  /**
   * Send a workspace email: the workspace's own SMTP when enabled, otherwise the system
   * mailer. Never throws; the caller reports whether the email was delivered.
   */
  async sendForTenant(ctx: TenantContext, message: OutgoingEmail): Promise<DeliveryResult> {
    const row = await withTenant(this.db, ctx, async (tx) => {
      const [r] = await tx
        .select()
        .from(tenantEmailSettings)
        .where(eq(tenantEmailSettings.tenantId, ctx.tenantId));
      return r;
    });
    if (row?.enabled) {
      try {
        await this.sendWith(row, message);
        return { delivered: true, via: 'workspace' };
      } catch (e) {
        const err = describeSmtpError(e);
        this.logger.warn({ reason: err.reason }, 'workspace email failed');
        return { delivered: false, via: 'workspace', error: err.message };
      }
    }
    try {
      await this.systemMailer.send(message);
      return {
        delivered: this.systemMailer.delivers,
        via: this.systemMailer.delivers ? 'system' : 'none',
      };
    } catch (e) {
      const err = describeSmtpError(e);
      this.logger.warn({ reason: err.reason }, 'system email failed');
      return { delivered: false, via: 'system', error: err.message };
    }
  }
}
