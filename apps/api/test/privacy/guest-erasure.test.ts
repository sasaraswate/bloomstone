import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../../src/bookings/dates.js';
import { seedPlatform } from '../../src/db/seed.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';

/**
 * Prompt 14: a guest's personal data can be erased on request (DPDP), keeping the money
 * records, and only by owners and admins of the guest's own workspace.
 */
const today = todayIn('Asia/Kolkata');
const day = (offset: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!authConfigured)('guest erasure', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;
  let unitId: string;
  const email = `meera.${randomUUID().slice(0, 8)}@example.com`;

  beforeAll(async () => {
    h = await createHarness();
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Privacy Stays');
    const res = await owner.post('/api/v1/properties', {
      name: 'Hill View',
      city: 'Munnar',
      units: [
        {
          code: 'H1',
          name: 'Room 1',
          unitType: '1bhk',
          bedrooms: 1,
          bathrooms: 1,
          maxGuests: 2,
          baseRate: '3000',
          minRate: '2000',
          maxRate: '6000',
        },
      ],
    });
    expect(res.status).toBe(201);
    unitId = res.body.units[0].id;
  });
  afterAll(async () => h?.close());

  it('erases name, contact details, notes and channel messages; keeps the money', async () => {
    const created = await owner.post('/api/v1/bookings', {
      unitId,
      checkIn: day(40),
      checkOut: day(42),
      adults: 2,
      status: 'confirmed',
      internalNotes: 'Meera prefers a ground-floor room',
      guest: { fullName: 'Meera Krishnan', email, phone: '+91 98000 22222' },
    });
    expect(created.status).toBe(201);
    const bookingId = created.body.id as string;
    const guestId = created.body.guest.id as string;
    const pay = await owner.post(`/api/v1/bookings/${bookingId}/payments`, {
      amount: '1000.00',
      method: 'upi',
      paidAt: `${today}T10:00:00Z`,
      notes: 'Paid by Meera Krishnan',
    });
    expect(pay.status).toBe(201);
    // A raw channel message that mentions the guest.
    await h.owner.db.execute(sql`
      insert into webhook_events (tenant_id, provider, event_id, event_type, signature_valid, payload)
      values (${tenantId}, 'test', ${randomUUID()}, 'reservation.created', true,
              ${JSON.stringify({ guest: { email: email.toUpperCase() } })}::jsonb)`);

    // An open stay blocks erasure: staff still need to reach the guest.
    const blocked = await owner.post(`/api/v1/guests/${guestId}/erase`, {});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details.reason).toBe('open_bookings');

    const cancel = await owner.post(`/api/v1/bookings/${bookingId}/cancel`, {
      reason: 'Meera changed plans',
    });
    expect(cancel.status).toBe(200);

    // Other roles cannot erase.
    const manager = await memberWithRole(h, owner, 'manager');
    expect((await manager.post(`/api/v1/guests/${guestId}/erase`, {})).status).toBe(403);

    const res = await owner.post(`/api/v1/guests/${guestId}/erase`, {});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ alreadyErased: false, bookings: 1, channelMessages: 1 });

    const b = await owner.get(`/api/v1/bookings/${bookingId}`);
    expect(b.body.guest).toMatchObject({ fullName: 'Erased guest', email: null, phone: null });
    expect(b.body.guest.erasedAt).toBeTruthy();
    expect(b.body.internalNotes ?? null).toBeNull();
    expect(b.body.financials.grossTotal).toBe(created.body.financials.grossTotal);

    // Nothing anywhere in the workspace still holds the erased values.
    const rows = await h.owner.db.execute<{ t: string; n: number }>(sql`
      select 'guests' t, count(*)::int n from guests g where g.tenant_id = ${tenantId} and g::text ilike ${'%' + email + '%'}
      union all select 'bookings', count(*)::int from bookings x where x.tenant_id = ${tenantId} and x::text ilike '%Meera%'
      union all select 'payments', count(*)::int from payments x where x.tenant_id = ${tenantId} and x::text ilike '%Meera%'
      union all select 'webhook_events', count(*)::int from webhook_events x where x.tenant_id = ${tenantId} and x::text ilike ${'%' + email + '%'}
      union all select 'audit_logs', count(*)::int from audit_logs x where x.tenant_id = ${tenantId} and (x::text ilike '%Meera%' or x::text ilike ${'%' + email + '%'})
      union all select 'booking_events', count(*)::int from booking_events x where x.tenant_id = ${tenantId} and x::text ilike '%Meera%'`);
    expect(rows.rows.filter((r) => r.n > 0)).toEqual([]);

    // Repeating is harmless.
    const again = await owner.post(`/api/v1/guests/${guestId}/erase`, {});
    expect(again.status).toBe(200);
    expect(again.body.alreadyErased).toBe(true);
  });

  it('cannot reach a guest of another workspace', async () => {
    const other = await new Client(h).signUp();
    await other.createWorkspace('Elsewhere');
    const [g] = (
      await h.owner.db.execute<{ id: string }>(
        sql`select id from guests where tenant_id = ${tenantId} limit 1`,
      )
    ).rows;
    const res = await other.post(`/api/v1/guests/${g!.id}/erase`, {});
    expect([403, 404]).toContain(res.status);
  });
});
