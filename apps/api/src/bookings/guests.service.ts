import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { ApiError } from '../common/errors/api-error.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import { bookings, guests, payments, syncJobs, webhookEvents } from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';

export const ERASED_GUEST_NAME = 'Erased guest';
/** Bookings that still need the guest's contact details. */
const OPEN_STATUSES = ['inquiry', 'pending', 'confirmed', 'checked_in'] as const;
const ERASED_PAYLOAD = sql`'{"erased": true}'::jsonb`;

/**
 * Erasure of a guest's personal data on request (India DPDP Act 2023; docs/SECURITY.md).
 * Booking, payment and tax amounts are kept for the accounts; what identifies the person
 * is removed: the guest's name and contact details, free-text notes on their bookings and
 * payments, and raw channel messages that mention them. Audit and booking history never
 * held guest details, so nothing there needs changing.
 */
@Injectable()
export class GuestsService {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  async erase(actor: Actor, guestId: string) {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return withTenant(this.handle.db, actor, async (tx) => {
      const [guest] = await tx
        .select()
        .from(guests)
        .where(and(eq(guests.tenantId, actor.tenantId), eq(guests.id, guestId)))
        .for('update');
      if (!guest) throw new ApiError('NOT_FOUND', 'Guest not found');
      if (guest.erasedAt) return { guestId, erasedAt: guest.erasedAt, alreadyErased: true };

      const theirs = await tx
        .select({ id: bookings.id, status: bookings.status })
        .from(bookings)
        .where(and(eq(bookings.tenantId, actor.tenantId), eq(bookings.guestId, guestId)));
      const open = theirs.filter((b) => (OPEN_STATUSES as readonly string[]).includes(b.status));
      if (open.length) {
        throw new ApiError(
          'CONFLICT',
          'This guest has a stay that is not finished. Complete or cancel it before erasing the guest’s data.',
          { reason: 'open_bookings', bookings: open.length },
        );
      }

      // What to look for in raw channel messages: the identifying values being removed.
      const needles = [guest.email, guest.phone, guest.fullName]
        .filter((v): v is string => typeof v === 'string' && v.trim().length >= 4)
        .map((v) => v.trim().toLowerCase());

      const erasedAt = new Date();
      await tx
        .update(guests)
        .set({
          fullName: ERASED_GUEST_NAME,
          email: null,
          phone: null,
          countryCode: null,
          notes: null,
          erasedAt,
        })
        .where(eq(guests.id, guestId));

      const bookingIds = theirs.map((b) => b.id);
      if (bookingIds.length) {
        await tx
          .update(bookings)
          .set({ internalNotes: null, cancellationReason: null })
          .where(and(eq(bookings.tenantId, actor.tenantId), inArray(bookings.id, bookingIds)));
        await tx
          .update(payments)
          .set({ notes: null })
          .where(
            and(eq(payments.tenantId, actor.tenantId), inArray(payments.bookingId, bookingIds)),
          );
      }

      let messages = 0;
      if (needles.length) {
        const mentions = (col: typeof webhookEvents.payload | typeof syncJobs.payload) =>
          sql`lower(${col}::text) like any (array[${sql.join(
            needles.map((n) => sql`${'%' + n.replace(/[\\%_]/g, '\\$&') + '%'}`),
            sql`, `,
          )}])`;
        const w = await tx
          .update(webhookEvents)
          .set({ payload: ERASED_PAYLOAD })
          .where(and(eq(webhookEvents.tenantId, actor.tenantId), mentions(webhookEvents.payload)))
          .returning({ id: webhookEvents.id });
        const j = await tx
          .update(syncJobs)
          .set({ payload: ERASED_PAYLOAD })
          .where(and(eq(syncJobs.tenantId, actor.tenantId), mentions(syncJobs.payload)))
          .returning({ id: syncJobs.id });
        messages = w.length + j.length;
      }

      await recordAudit(tx, actor, {
        action: 'guest.erased',
        entityType: 'guest',
        entityId: guestId,
        // Counts only: the erased values must not survive in the audit log.
        after: { bookings: bookingIds.length, channelMessages: messages },
      });
      return {
        guestId,
        erasedAt,
        alreadyErased: false,
        bookings: bookingIds.length,
        channelMessages: messages,
      };
    });
  }
}
