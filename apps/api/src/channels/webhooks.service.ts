import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PinoLogger } from 'nestjs-pino';
import { ApiError } from '../common/errors/api-error.js';
import { webhookEvents } from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import { AdapterError } from './adapters/types.js';
import { ChannelsService, WEBHOOK_SECRET_FIELD } from './channels.service.js';
import { supports } from './registry.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Inbound channel webhooks: POST /api/v1/channels/webhooks/:accountId (public).
 *
 * 1. The connection is looked up without trusting anything in the body.
 * 2. The signature is checked over the raw bytes with the connection's signing secret
 *    (constant-time). Unsigned or wrongly signed requests are refused and not stored.
 * 3. The event is stored once: a repeated delivery of the same event id is acknowledged
 *    and ignored (unique per connection).
 * 4. Processing happens in the sync queue (idempotency key webhook:<account>:<event>), so
 *    the sender gets a fast 202 and failures are retried.
 */
@Injectable()
export class ChannelWebhooksService {
  constructor(
    private readonly channels: ChannelsService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext('ChannelWebhooks');
  }

  async receive(
    accountId: string,
    rawBody: Buffer | undefined,
    headers: Record<string, string | undefined>,
  ) {
    const notFound = new ApiError('NOT_FOUND', 'Unknown webhook endpoint');
    if (!UUID.test(accountId)) throw notFound;
    const { rows } = await this.channels.db.execute<{ tenant_id: string; channel_key: string }>(
      sql`select * from app_channel_account_for_webhook(${accountId}::uuid)`,
    );
    const hit = rows[0];
    if (!hit) throw notFound;
    const adapter = this.channels.adapterFor(hit.channel_key);
    if (!supports(adapter, 'receiveWebhooks') || !adapter.verifyWebhook || !adapter.parseWebhook) {
      throw notFound;
    }
    if (!rawBody?.length) throw new ApiError('BAD_REQUEST', 'Send the event as a JSON body');
    const ctx = { tenantId: hit.tenant_id, actorUserId: null, requestId: `webhook:${accountId}` };

    return withTenant(this.channels.db, ctx, async (tx) => {
      const secrets = await this.channels.readSecrets(tx, hit.tenant_id, accountId);
      const secret = secrets[WEBHOOK_SECRET_FIELD];
      if (!secret || !adapter.verifyWebhook!(rawBody, headers, secret)) {
        this.logger.warn({ accountId, hasSecret: Boolean(secret) }, 'webhook signature rejected');
        throw new ApiError('UNAUTHENTICATED', 'Invalid webhook signature');
      }
      let event;
      try {
        event = adapter.parseWebhook!(rawBody, headers);
      } catch (e) {
        throw new ApiError('BAD_REQUEST', e instanceof AdapterError ? e.message : 'Invalid event');
      }
      const inserted = await tx
        .insert(webhookEvents)
        .values({
          tenantId: hit.tenant_id,
          channelAccountId: accountId,
          provider: hit.channel_key,
          eventId: event.eventId,
          eventType: event.type,
          signatureValid: true,
          status: 'received',
          payload: JSON.parse(rawBody.toString('utf8')) as object,
        })
        .onConflictDoNothing()
        .returning({ id: webhookEvents.id });
      if (!inserted[0]) return { received: true, duplicate: true, jobId: null };
      const job = await this.channels.enqueue(ctx, accountId, 'process_webhook', {
        idempotencyKey: `webhook:${accountId}:${event.eventId}`,
        payload: { webhookEventId: inserted[0].id, event },
        trigger: 'webhook',
        tx,
      });
      return { received: true, duplicate: false, jobId: job.id };
    });
  }
}
