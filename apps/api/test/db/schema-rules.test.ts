import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appUrl, dbConfigured, ownerUrl } from './env.js';
import { createWorld, type World } from './fixtures.js';
import { asTenant, sqlState, SQLSTATE } from './pg.js';
import { populateTenant, type Populated } from './populate.js';

/** Database-enforced business rules, exercised as the app role inside tenant A. */
describe.skipIf(!dbConfigured)('schema rules (PostgreSQL constraints and triggers)', () => {
  let w: World;
  let a: Populated;
  let b: Populated;
  let seq = 0;
  const A = (text: string, params: unknown[] = []) =>
    asTenant(w.app.pool, w.tenantA.id, text, params);
  const ref = () => `R-${Date.now()}-${++seq}`;

  /** Inserts a booking for tenant A; returns its id. */
  const book = async (
    unitId: string,
    checkIn: string,
    checkOut: string,
    status = 'confirmed',
    propertyId = a.property.id,
  ) =>
    (
      await A(
        `insert into bookings (tenant_id, reference, property_id, unit_id, status, check_in, check_out, currency, cancelled_at)
         values ($1, $2, $3, $4, $5, $6, $7, 'INR', $8) returning id`,
        [
          w.tenantA.id,
          ref(),
          propertyId,
          unitId,
          status,
          checkIn,
          checkOut,
          status === 'cancelled' ? new Date() : null,
        ],
      )
    ).rows[0].id as string;

  beforeAll(async () => {
    w = await createWorld(appUrl!, ownerUrl!);
    a = await populateTenant(
      w.owner.db,
      w.tenantA.id,
      w.userA.id,
      `ra-${w.tenantA.id.slice(0, 8)}`,
    );
    b = await populateTenant(
      w.owner.db,
      w.tenantB.id,
      w.userB.id,
      `rb-${w.tenantB.id.slice(0, 8)}`,
    );
  });
  afterAll(async () => {
    await w?.app.close();
    await w?.owner.close();
  });

  describe('cross-tenant references (composite foreign keys)', () => {
    it('a unit cannot be attached to another tenant’s property', async () => {
      expect(
        await sqlState(
          A(
            `insert into units (tenant_id, property_id, name, code, unit_type, bedrooms, bathrooms, max_guests, base_rate, min_rate, max_rate)
             values ($1, $2, 'X', 'X1', '1bhk', 1, 1, 2, 100, 50, 200)`,
            [w.tenantA.id, b.property.id],
          ),
        ),
      ).toBe(SQLSTATE.foreignKeyViolation);
    });

    it('a booking cannot use another tenant’s unit or guest', async () => {
      expect(
        await sqlState(book(b.unit.id, '2028-01-01', '2028-01-02', 'pending', b.property.id)),
      ).toBe(SQLSTATE.foreignKeyViolation);
      expect(
        await sqlState(
          A(`update bookings set guest_id = $2 where id = $1`, [a.booking.id, b.guest.id]),
        ),
      ).toBe(SQLSTATE.foreignKeyViolation);
    });

    it('a booking’s unit must belong to the booking’s property', async () => {
      const other = await A(
        `insert into properties (tenant_id, name, code, city, country_code, time_zone, currency)
         values ($1, 'Other', $2, 'Goa', 'IN', 'Asia/Kolkata', 'INR') returning id`,
        [w.tenantA.id, ref()],
      );
      expect(
        await sqlState(book(a.unit.id, '2028-01-01', '2028-01-02', 'pending', other.rows[0].id)),
      ).toBe(SQLSTATE.foreignKeyViolation);
    });
  });

  describe('dates, money and value checks', () => {
    it('rejects checkout on or before check-in, and generates nights', async () => {
      expect(await sqlState(book(a.unit.id, '2028-02-05', '2028-02-05', 'pending'))).toBe(
        SQLSTATE.checkViolation,
      );
      // Reversed dates fail even earlier: the generated `stay` daterange cannot be built (22000 data exception).
      expect(await sqlState(book(a.unit.id, '2028-02-05', '2028-02-04', 'pending'))).toMatch(
        /^(22000|23514)$/,
      );
      const id = await book(a.unit.id, '2028-02-05', '2028-02-08', 'pending');
      const row = (await A(`select nights, stay::text from bookings where id = $1`, [id])).rows[0];
      expect(row).toEqual({ nights: 3, stay: '[2028-02-05,2028-02-08)' });
    });

    it('rejects unit rates outside min <= base <= max', async () => {
      expect(await sqlState(A(`update units set min_rate = 9999 where id = $1`, [a.unit.id]))).toBe(
        SQLSTATE.checkViolation,
      );
    });

    it('stores money exactly as decimals (no float drift)', async () => {
      const row = (
        await A(`select gross_amount, net_amount from booking_financials where booking_id = $1`, [
          a.booking.id,
        ])
      ).rows[0];
      expect(row).toEqual({ gross_amount: '9975.00', net_amount: '8475.00' });
    });

    it('enforces the booking financial identities', async () => {
      expect(
        await sqlState(
          A(
            `update booking_financials set gross_amount = gross_amount + 0.01 where booking_id = $1`,
            [a.booking.id],
          ),
        ),
      ).toBe(SQLSTATE.checkViolation);
      expect(
        await sqlState(
          A(`update booking_financials set net_amount = 1 where booking_id = $1`, [a.booking.id]),
        ),
      ).toBe(SQLSTATE.checkViolation);
      expect(
        await sqlState(
          A(
            `update booking_financials set discount_amount = -1, gross_amount = gross_amount + 1, net_amount = net_amount + 1 where booking_id = $1`,
            [a.booking.id],
          ),
        ),
      ).toBe(SQLSTATE.checkViolation);
    });

    it('rejects non-positive payments and expenses', async () => {
      expect(
        await sqlState(
          A(
            `insert into payments (tenant_id, booking_id, method, amount, currency, paid_at) values ($1, $2, 'cash', 0, 'INR', now())`,
            [w.tenantA.id, a.booking.id],
          ),
        ),
      ).toBe(SQLSTATE.checkViolation);
      expect(
        await sqlState(
          A(
            `insert into expenses (tenant_id, property_id, category, amount, currency, expense_date) values ($1, $2, 'other', -5, 'INR', '2028-01-01')`,
            [w.tenantA.id, a.property.id],
          ),
        ),
      ).toBe(SQLSTATE.checkViolation);
    });
  });

  describe('external booking ids', () => {
    const insertRef = (
      bookingId: string,
      channelKey: string,
      accountId: string | null,
      externalId: string,
    ) =>
      A(
        `insert into booking_channel_refs (tenant_id, booking_id, channel_key, channel_account_id, external_booking_id)
         values ($1, $2, $3, $4, $5)`,
        [w.tenantA.id, bookingId, channelKey, accountId, externalId],
      );

    it('are unique per channel account', async () => {
      const ext = ref();
      await insertRef(a.booking.id, 'mock', a.account.id, ext);
      expect(await sqlState(insertRef(a.booking.id, 'mock', a.account.id, ext))).toBe(
        SQLSTATE.uniqueViolation,
      );
    });

    it('may repeat across different accounts', async () => {
      const ext = ref();
      const acct2 = (
        await A(
          `insert into channel_accounts (tenant_id, channel_key, display_name) values ($1, 'mock', 'Mock 2') returning id`,
          [w.tenantA.id],
        )
      ).rows[0].id;
      await insertRef(a.booking.id, 'mock', a.account.id, ext);
      expect(await sqlState(insertRef(a.booking.id, 'mock', acct2, ext))).toBeNull();
    });

    it('are unique per channel for manually entered bookings without an account', async () => {
      const ext = ref();
      await insertRef(a.booking.id, 'airbnb', null, ext);
      expect(await sqlState(insertRef(a.booking.id, 'airbnb', null, ext))).toBe(
        SQLSTATE.uniqueViolation,
      );
      expect(await sqlState(insertRef(a.booking.id, 'agoda', null, ext))).toBeNull();
    });

    it('must name the channel the account belongs to', async () => {
      expect(await sqlState(insertRef(a.booking.id, 'airbnb', a.account.id, ref()))).toBe(
        SQLSTATE.foreignKeyViolation,
      );
    });
  });

  describe('double-booking prevention (inventory claims)', () => {
    // Fresh unit per test so cases don't interfere.
    const freshUnit = async () =>
      (
        await A(
          `insert into units (tenant_id, property_id, name, code, unit_type, bedrooms, bathrooms, max_guests, base_rate, min_rate, max_rate)
           values ($1, $2, 'Claim test', $3, '1bhk', 1, 1, 2, 3000, 2000, 6000) returning id`,
          [w.tenantA.id, a.property.id, ref()],
        )
      ).rows[0].id as string;

    it('rejects overlapping confirmed stays on the same unit', async () => {
      const u = await freshUnit();
      await book(u, '2028-03-10', '2028-03-13');
      expect(await sqlState(book(u, '2028-03-12', '2028-03-14'))).toBe(SQLSTATE.exclusionViolation);
      expect(await sqlState(book(u, '2028-03-09', '2028-03-20'))).toBe(SQLSTATE.exclusionViolation);
    });

    it('allows back-to-back stays (checkout day = next check-in)', async () => {
      const u = await freshUnit();
      await book(u, '2028-03-10', '2028-03-13');
      expect(await sqlState(book(u, '2028-03-13', '2028-03-15'))).toBeNull();
      expect(await sqlState(book(u, '2028-03-08', '2028-03-10'))).toBeNull();
    });

    it('two open transactions cannot both commit overlapping stays (the second waits, then fails)', async () => {
      const u = await freshUnit();
      const insert = `insert into bookings (tenant_id, reference, property_id, unit_id, status, check_in, check_out, currency)
         values ($1, $2, $3, $4, 'confirmed', $5, $6, 'INR')`;
      // Two separate connections (the shared test pool has one on purpose).
      const c1 = new pg.Client({ connectionString: appUrl });
      const c2 = new pg.Client({ connectionString: appUrl });
      await c1.connect();
      await c2.connect();
      try {
        for (const c of [c1, c2]) {
          await c.query('begin');
          await c.query(`select set_config('app.tenant_id', $1, true)`, [w.tenantA.id]);
        }
        // T1 holds the nights but has not committed yet.
        await c1.query(insert, [w.tenantA.id, ref(), a.property.id, u, '2028-09-10', '2028-09-13']);
        let settled = false;
        // sqlState attaches the rejection handler now, so the failure is never "unhandled"
        // while the test is still awaiting the commit below.
        const second = sqlState(
          c2
            .query(insert, [w.tenantA.id, ref(), a.property.id, u, '2028-09-12', '2028-09-14'])
            .finally(() => (settled = true)),
        );
        await new Promise((r) => setTimeout(r, 300));
        expect(settled).toBe(false); // T2 is blocked on T1's uncommitted claim
        await c1.query('commit');
        expect(await second).toBe(SQLSTATE.exclusionViolation);
        await c2.query('rollback');
      } finally {
        await c1.end();
        await c2.end();
      }
      const n = await A(`select count(*)::int as n from bookings where unit_id = $1`, [u]);
      expect(n.rows[0].n).toBe(1);
    });

    it('pending/inquiry bookings do not hold inventory; confirming an overlap fails', async () => {
      const u = await freshUnit();
      await book(u, '2028-04-01', '2028-04-05');
      const pending = await book(u, '2028-04-03', '2028-04-06', 'pending');
      expect(
        await sqlState(A(`update bookings set status = 'confirmed' where id = $1`, [pending])),
      ).toBe(SQLSTATE.exclusionViolation);
    });

    it('cancelling a stay releases its nights', async () => {
      const u = await freshUnit();
      const first = await book(u, '2028-05-01', '2028-05-04');
      await A(`update bookings set status = 'cancelled', cancelled_at = now() where id = $1`, [
        first,
      ]);
      expect(await sqlState(book(u, '2028-05-02', '2028-05-03'))).toBeNull();
    });

    it('changing dates re-checks availability', async () => {
      const u = await freshUnit();
      await book(u, '2028-06-01', '2028-06-03');
      const second = await book(u, '2028-06-05', '2028-06-07');
      expect(
        await sqlState(A(`update bookings set check_in = '2028-06-02' where id = $1`, [second])),
      ).toBe(SQLSTATE.exclusionViolation);
    });

    it('owner/maintenance blocks conflict with confirmed stays; external (iCal) blocks do not', async () => {
      const u = await freshUnit();
      await book(u, '2028-07-10', '2028-07-12');
      const block = (
        type: string,
        s: string,
        e: string,
        feed: string | null = null,
        uid: string | null = null,
      ) =>
        A(
          `insert into inventory_blocks (tenant_id, unit_id, block_type, start_date, end_date, calendar_feed_id, external_uid)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [w.tenantA.id, u, type, s, e, feed, uid],
        );
      expect(await sqlState(block('owner', '2028-07-11', '2028-07-13'))).toBe(
        SQLSTATE.exclusionViolation,
      );
      expect(await sqlState(block('maintenance', '2028-07-09', '2028-07-11'))).toBe(
        SQLSTATE.exclusionViolation,
      );
      expect(await sqlState(block('owner', '2028-07-12', '2028-07-14'))).toBeNull();
      // External blocks are recorded even when they overlap: they signal a possible double booking.
      expect(
        await sqlState(block('external', '2028-07-10', '2028-07-11', a.feed.id, ref())),
      ).toBeNull();
    });

    it('a stay cannot be confirmed over an active owner block', async () => {
      const u = await freshUnit();
      await A(
        `insert into inventory_blocks (tenant_id, unit_id, block_type, start_date, end_date) values ($1, $2, 'owner', '2028-08-01', '2028-08-05')`,
        [w.tenantA.id, u],
      );
      expect(await sqlState(book(u, '2028-08-04', '2028-08-06'))).toBe(SQLSTATE.exclusionViolation);
    });

    it('the app role cannot write inventory claims directly', async () => {
      expect(
        await sqlState(
          A(
            `insert into inventory_claims (tenant_id, unit_id, nights, booking_id) values ($1, $2, '[2029-01-01,2029-01-02)', $3)`,
            [w.tenantA.id, a.unit.id, a.booking.id],
          ),
        ),
      ).toBe(SQLSTATE.insufficientPrivilege);
      expect((await A(`delete from inventory_claims`)).rowCount).toBe(0);
    });
  });

  describe('append-only history and idempotency', () => {
    it('booking events and pricing logs cannot be changed or deleted', async () => {
      for (const t of ['booking_events', 'pricing_logs']) {
        expect(
          await sqlState(
            A(
              `update ${t} set created_at = created_at`.replace(
                'created_at = created_at',
                t === 'booking_events' ? 'event_type = event_type' : 'explanation = explanation',
              ),
            ),
          ),
        ).toBe(SQLSTATE.insufficientPrivilege);
        expect(await sqlState(A(`delete from ${t}`))).toBe(SQLSTATE.insufficientPrivilege);
        expect(
          await sqlState(
            w.owner.pool.query(`delete from ${t} where tenant_id = $1`, [w.tenantA.id]),
          ),
        ).toBe(SQLSTATE.insufficientPrivilege);
      }
    });

    it('only one checkout clean can exist per booking', async () => {
      expect(
        await sqlState(
          A(
            `insert into housekeeping_tasks (tenant_id, unit_id, booking_id, task_type, due_date) values ($1, $2, $3, 'checkout_clean', '2027-01-13')`,
            [w.tenantA.id, a.unit.id, a.booking.id],
          ),
        ),
      ).toBe(SQLSTATE.uniqueViolation);
    });

    it('duplicate webhook events are rejected by (provider, event_id)', async () => {
      const id = ref();
      await A(
        `insert into webhook_events (tenant_id, provider, event_id, event_type, signature_valid, payload) values ($1, 'mock', $2, 't', true, '{}')`,
        [w.tenantA.id, id],
      );
      expect(
        await sqlState(
          A(
            `insert into webhook_events (tenant_id, provider, event_id, event_type, signature_valid, payload) values ($1, 'mock', $2, 't', true, '{}')`,
            [w.tenantA.id, id],
          ),
        ),
      ).toBe(SQLSTATE.uniqueViolation);
    });
  });

  describe('global catalogues and platform-only tables', () => {
    it('plans and channels are readable but not writable by the app role', async () => {
      expect(Number((await A(`select count(*) from plans`)).rows[0].count)).toBeGreaterThanOrEqual(
        3,
      );
      expect(
        Number(
          (
            await A(
              `select count(*) from channels where integration_status = 'awaiting_partner_approval'`,
            )
          ).rows[0].count,
        ),
      ).toBe(5);
      expect(await sqlState(A(`insert into plans (code, name) values ($1, 'Free')`, [ref()]))).toBe(
        SQLSTATE.insufficientPrivilege,
      );
      expect((await A(`update channels set integration_status = 'available'`)).rowCount).toBe(0);
    });

    it('OTA channels declare no capabilities until approved', async () => {
      const rows = (await A(`select key, capabilities from channels where kind = 'ota_api'`))
        .rows as { capabilities: Record<string, boolean> }[];
      expect(rows.length).toBe(5);
      for (const r of rows)
        expect(Object.values(r.capabilities).every((v) => v === false)).toBe(true);
    });

    it('subscriptions are read-only for the app role', async () => {
      expect((await A(`update subscriptions set status = 'active'`)).rowCount).toBe(0);
      expect(
        await sqlState(
          A(`insert into subscriptions (tenant_id, plan_id) select $1, id from plans limit 1`, [
            w.tenantA.id,
          ]),
        ),
      ).toBe(SQLSTATE.insufficientPrivilege);
    });

    it('unmatched webhook events (no tenant) are invisible to the app role', async () => {
      await w.owner.pool.query(
        `insert into webhook_events (provider, event_id, event_type, signature_valid, payload) values ('razorpay', $1, 't', false, '{}')`,
        [ref()],
      );
      expect(
        Number(
          (await A(`select count(*) from webhook_events where tenant_id is null`)).rows[0].count,
        ),
      ).toBe(0);
    });
  });
});
