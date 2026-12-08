import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { ApiError } from '../common/errors/api-error.js';
import { toCsv } from '../common/csv.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import { tenants } from '../db/schema/index.js';
import { withTenant } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import {
  buildReport,
  SOLD_STATUSES,
  UNAVAILABLE_REASONS,
  type BookingFact,
  type CashFact,
  type ExpenseFact,
  type Figures,
  type NightFact,
  type OccupancyFact,
  type Report,
  type ReportFacts,
} from './report-math.js';
import type { ReportExport, ReportQuery } from './schemas.js';

const SOLD = sql.raw(SOLD_STATUSES.map((s) => `'${s}'`).join(', '));
const big = (v: unknown) => BigInt(String(v ?? '0'));

interface Scope {
  tenantId: string;
  from: string;
  to: string;
  currency: string;
  propertyId?: string;
}

/**
 * Finance and operations reports (playbook Prompt 12). Facts are loaded with SQL and turned
 * into figures by report-math.ts; definitions are in docs/REPORTS.md. Only properties (and
 * their bookings, payments and expenses) in the report currency are included: amounts in other
 * currencies are counted and listed, never converted.
 */
@Injectable()
export class ReportsService {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private propertyFilter(s: Scope, alias = 'p') {
    return s.propertyId ? sql` and ${sql.raw(alias)}.id = ${s.propertyId}` : sql``;
  }

  /** Sold nights in [from, to], money split evenly over each stay's nights (see splitBooking). */
  async nightFacts(tx: Transaction, s: Scope): Promise<NightFact[]> {
    const rows = (
      await tx.execute(sql`
        with b as (
          select b.id, b.property_id, b.channel_key, b.check_in, b.nights as n,
                 (f.room_revenue * 100)::bigint as room, (f.cleaning_fee * 100)::bigint as cleaning,
                 (f.extra_fees * 100)::bigint as extras, (f.discount_amount * 100)::bigint as discount,
                 (f.tax_amount * 100)::bigint as tax, (f.ota_commission * 100)::bigint as commission,
                 (f.payment_fees * 100)::bigint as fees
            from bookings b
            join booking_financials f on f.tenant_id = b.tenant_id and f.booking_id = b.id
            join properties p on p.tenant_id = b.tenant_id and p.id = b.property_id
           where b.tenant_id = ${s.tenantId} and b.status in (${SOLD})
             and p.currency = ${s.currency} and b.currency = ${s.currency}
             and b.check_in <= ${s.to}::date and b.check_out > ${s.from}::date
             ${this.propertyFilter(s)}
        ), c as (
          select b.*,
                 greatest(room - discount, 0) as room_net,
                 greatest(cleaning - greatest(discount - room, 0), 0) as cleaning_net,
                 extras - greatest(discount - room - cleaning, 0) as extras_net
            from b
        ), x as (
          select c.*, (c.check_in + (g.i - 1)::int) as d, (g.i - 1) as i
            from c, generate_series(1, c.n) with ordinality as g(v, i)
        )
        select d::text as date, property_id as "propertyId", channel_key as "channelKey",
               count(*)::int as nights,
               sum(room_net / n + case when i < room_net % n then 1 else 0 end)::text as room,
               sum(cleaning_net / n + case when i < cleaning_net % n then 1 else 0 end)::text as cleaning,
               sum(extras_net / n + case when i < extras_net % n then 1 else 0 end)::text as extras,
               sum(tax / n + case when i < tax % n then 1 else 0 end)::text as tax,
               sum(commission / n + case when i < commission % n then 1 else 0 end)::text as commission,
               sum(fees / n + case when i < fees % n then 1 else 0 end)::text as fees
          from x
         where d between ${s.from}::date and ${s.to}::date
         group by 1, 2, 3
      `)
    ).rows as Record<string, unknown>[];
    return rows.map((r) => ({
      date: String(r.date),
      propertyId: String(r.propertyId),
      channelKey: String(r.channelKey),
      nights: Number(r.nights),
      room: big(r.room),
      cleaning: big(r.cleaning),
      extras: big(r.extras),
      tax: big(r.tax),
      commission: big(r.commission),
      fees: big(r.fees),
    }));
  }

  /**
   * Every unit-night in the period: sold (a sold booking covers it) or, if not sold, the first
   * reason it could not be sold: owner block, maintenance block, hold, unit inactive, closed
   * by hand, booked on another site (iCal). Archived units count only before archiving.
   */
  async occupancyFacts(tx: Transaction, s: Scope): Promise<OccupancyFact[]> {
    const rows = (
      await tx.execute(sql`
        with u as (
          select u.id, u.property_id, u.status,
                 (u.archived_at at time zone p.time_zone)::date as archived_on
            from units u
            join properties p on p.tenant_id = u.tenant_id and p.id = u.property_id
           where u.tenant_id = ${s.tenantId} and p.currency = ${s.currency}
             ${this.propertyFilter(s)}
        ), un as (
          select u.*, g.d::date as d
            from u, generate_series(${s.from}::date, ${s.to}::date, interval '1 day') as g(d)
           where u.archived_on is null or g.d::date < u.archived_on
        ), k as materialized (
          -- MATERIALIZED: computed once per unit-night. Inlined, the CASE below would run the
          -- correlated subqueries again for every reference (20x slower; docs/TESTING.md).
          select un.d, un.property_id,
                 exists (
                   select 1 from bookings b
                    where b.tenant_id = ${s.tenantId} and b.unit_id = un.id
                      and b.status in (${SOLD}) and b.currency = ${s.currency}
                      and b.check_in <= un.d and b.check_out > un.d
                 ) as sold,
                 (select min(case ib.block_type when 'owner' then 1 when 'maintenance' then 2
                                                when 'hold' then 3 else 6 end)
                    from inventory_blocks ib
                   where ib.tenant_id = ${s.tenantId} and ib.unit_id = un.id and ib.status = 'active'
                     and ib.start_date <= un.d and ib.end_date > un.d) as block_rank,
                 un.status = 'inactive' as inactive,
                 exists (
                   select 1 from daily_availability da
                    where da.tenant_id = ${s.tenantId} and da.unit_id = un.id
                      and da.date = un.d and not da.is_open
                 ) as closed
            from un
        ), r as (
          select d, property_id, sold,
                 case when sold then null
                      when block_rank = 1 then 'owner'
                      when block_rank = 2 then 'maintenance'
                      when block_rank = 3 then 'hold'
                      when inactive then 'inactive'
                      when closed then 'closed'
                      when block_rank = 6 then 'external'
                 end as reason
            from k
        )
        select d::text as date, property_id as "propertyId", count(*)::int as "unitNights",
               count(*) filter (where sold)::int as sold,
               ${sql.join(
                 UNAVAILABLE_REASONS.map(
                   (reason) =>
                     sql`count(*) filter (where reason = ${reason})::int as ${sql.raw(`"u_${reason}"`)}`,
                 ),
                 sql`, `,
               )}
          from r
         group by 1, 2
      `)
    ).rows as Record<string, unknown>[];
    return rows.map((r) => ({
      date: String(r.date),
      propertyId: String(r.propertyId),
      unitNights: Number(r.unitNights),
      sold: Number(r.sold),
      unavailable: Object.fromEntries(
        UNAVAILABLE_REASONS.map((reason) => [reason, Number(r[`u_${reason}`])]),
      ) as OccupancyFact['unavailable'],
    }));
  }

  /** Bookings made in the period or starting in it. */
  async bookingFacts(tx: Transaction, s: Scope): Promise<BookingFact[]> {
    const rows = (
      await tx.execute(sql`
        select b.property_id as "propertyId", b.channel_key as "channelKey", b.status,
               (b.created_at at time zone p.time_zone)::date::text as "madeOn",
               b.check_in::text as "checkIn", b.nights,
               (coalesce(f.gross_amount, 0) * 100)::bigint::text as gross
          from bookings b
          join properties p on p.tenant_id = b.tenant_id and p.id = b.property_id
          left join booking_financials f on f.tenant_id = b.tenant_id and f.booking_id = b.id
         where b.tenant_id = ${s.tenantId} and p.currency = ${s.currency}
           and b.currency = ${s.currency}
           and ((b.created_at at time zone p.time_zone)::date between ${s.from}::date and ${s.to}::date
                or b.check_in between ${s.from}::date and ${s.to}::date)
           ${this.propertyFilter(s)}
      `)
    ).rows as Record<string, unknown>[];
    return rows.map((r) => ({
      propertyId: String(r.propertyId),
      channelKey: String(r.channelKey),
      status: String(r.status),
      madeOn: String(r.madeOn),
      checkIn: String(r.checkIn),
      nights: Number(r.nights),
      gross: big(r.gross),
    }));
  }

  /** Succeeded payments and refunds by the local date they were made. */
  async cashFacts(tx: Transaction, s: Scope): Promise<CashFact[]> {
    const rows = (
      await tx.execute(sql`
        select (pm.paid_at at time zone p.time_zone)::date::text as date,
               b.property_id as "propertyId",
               (coalesce(sum(pm.amount) filter (where pm.kind = 'payment'), 0) * 100)::bigint::text as received,
               (coalesce(sum(pm.amount) filter (where pm.kind = 'refund'), 0) * 100)::bigint::text as refunded
          from payments pm
          join bookings b on b.tenant_id = pm.tenant_id and b.id = pm.booking_id
          join properties p on p.tenant_id = b.tenant_id and p.id = b.property_id
         where pm.tenant_id = ${s.tenantId} and pm.status = 'succeeded'
           and pm.currency = ${s.currency} and p.currency = ${s.currency}
           and (pm.paid_at at time zone p.time_zone)::date between ${s.from}::date and ${s.to}::date
           ${this.propertyFilter(s)}
         group by 1, 2
      `)
    ).rows as Record<string, unknown>[];
    return rows.map((r) => ({
      date: String(r.date),
      propertyId: String(r.propertyId),
      received: big(r.received),
      refunded: big(r.refunded),
    }));
  }

  async expenseFacts(tx: Transaction, s: Scope): Promise<ExpenseFact[]> {
    const rows = (
      await tx.execute(sql`
        select e.expense_date::text as date, e.property_id as "propertyId", e.category::text as category,
               (sum(e.amount) * 100)::bigint::text as amount
          from expenses e
          join properties p on p.tenant_id = e.tenant_id and p.id = e.property_id
         where e.tenant_id = ${s.tenantId} and e.currency = ${s.currency}
           and e.expense_date between ${s.from}::date and ${s.to}::date
           ${this.propertyFilter(s)}
         group by 1, 2, 3
      `)
    ).rows as Record<string, unknown>[];
    return rows.map((r) => ({
      date: String(r.date),
      propertyId: String(r.propertyId),
      category: String(r.category),
      amount: big(r.amount),
    }));
  }

  async facts(tx: Transaction, s: Scope): Promise<ReportFacts> {
    return {
      from: s.from,
      to: s.to,
      nights: await this.nightFacts(tx, s),
      occupancy: await this.occupancyFacts(tx, s),
      bookings: await this.bookingFacts(tx, s),
      cash: await this.cashFacts(tx, s),
      expenses: await this.expenseFacts(tx, s),
    };
  }

  private async scope(tx: Transaction, actor: Actor, q: ReportQuery): Promise<Scope> {
    const [t] = await tx
      .select({ currency: tenants.defaultCurrency })
      .from(tenants)
      .where(eq(tenants.id, actor.tenantId));
    if (q.propertyId) {
      const hit = (
        await tx.execute(
          sql`select 1 from properties where tenant_id = ${actor.tenantId} and id = ${q.propertyId}`,
        )
      ).rows;
      if (!hit.length) throw new ApiError('NOT_FOUND', 'Property not found');
    }
    return {
      tenantId: actor.tenantId,
      from: q.from,
      to: q.to,
      currency: q.currency ?? t?.currency ?? 'INR',
      propertyId: q.propertyId,
    };
  }

  /** The report, with property and channel names and what was left out by currency. */
  report(actor: Actor, q: ReportQuery) {
    return withTenant(this.db, actor, async (tx) => {
      const s = await this.scope(tx, actor, q);
      const report = buildReport(await this.facts(tx, s), q.groupBy);
      const names = (
        await tx.execute(sql`
          select id, name, currency, status from properties where tenant_id = ${actor.tenantId}
          order by name
        `)
      ).rows as { id: string; name: string; currency: string; status: string }[];
      const channels = (await tx.execute(sql`select key, name from channels`)).rows as {
        key: string;
        name: string;
      }[];
      const otherCurrencies = (
        await tx.execute(sql`
          select p.currency, count(distinct p.id)::int as properties
            from properties p
           where p.tenant_id = ${actor.tenantId} and p.currency <> ${s.currency}
           group by 1 order by 1
        `)
      ).rows as { currency: string; properties: number }[];
      const propertyName = new Map(names.map((p) => [p.id, p.name]));
      const channelName = new Map(channels.map((c) => [c.key, c.name]));
      return {
        currency: s.currency,
        propertyId: s.propertyId ?? null,
        ...report,
        properties: report.properties
          .map((p) => ({ ...p, propertyName: propertyName.get(p.propertyId) ?? 'Unknown' }))
          .sort((a, b) => a.propertyName.localeCompare(b.propertyName)),
        channels: report.channels.map((c) => ({
          ...c,
          channelName: channelName.get(c.channelKey) ?? c.channelKey,
        })),
        propertyOptions: names.map((p) => ({
          id: p.id,
          name: p.name,
          currency: p.currency,
          archived: p.status === 'archived',
        })),
        otherCurrencies,
      };
    });
  }

  /** One report table as CSV. */
  async exportCsv(actor: Actor, q: ReportQuery, which: ReportExport): Promise<string> {
    const r = await this.report(actor, q);
    const figureCols: [string, (f: Figures) => string | number | null][] = [
      ['Booking value (made)', (f) => f.bookingValue],
      ['Bookings made', (f) => f.bookingsMade],
      ['Cancelled', (f) => f.cancelledBookings],
      ['Cancellation rate %', (f) => f.cancellationRate],
      ['Room revenue', (f) => f.roomRevenue],
      ['Cleaning fees', (f) => f.cleaningFees],
      ['Extra fees', (f) => f.extraFees],
      ['Earned revenue (excl. tax)', (f) => f.earnedRevenue],
      ['Tax collected', (f) => f.taxCollected],
      ['OTA commission', (f) => f.otaCommission],
      ['Payment fees', (f) => f.paymentFees],
      ['Net revenue', (f) => f.netRevenue],
      ['Cash received', (f) => f.cashReceived],
      ['Cash refunded', (f) => f.cashRefunded],
      ['Expenses', (f) => f.expenses],
      ['Operating profit', (f) => f.operatingProfit],
      ['Sold nights', (f) => f.soldNights],
      ['Available nights', (f) => f.availableNights],
      ['Occupancy %', (f) => f.occupancy],
      ['ADR', (f) => f.adr],
      ['RevPAR', (f) => f.revpar],
      ['Average length of stay', (f) => f.averageLengthOfStay],
    ];
    const occupancyCols: [string, (f: Figures) => number | string | null][] = [
      ['Unit-nights', (f) => f.unitNights],
      ['Sold', (f) => f.soldNights],
      ...UNAVAILABLE_REASONS.map(
        (reason) =>
          [`Unavailable: ${reason}`, (f: Figures) => f.unavailable[reason]] as [
            string,
            (f: Figures) => number,
          ],
      ),
      ['Available', (f) => f.availableNights],
      ['Occupancy %', (f) => f.occupancy],
    ];
    const head = [`Currency ${r.currency}`, `From ${r.from}`, `To ${r.to}`];
    switch (which) {
      case 'series':
        return toCsv([
          [r.groupBy === 'day' ? 'Date' : 'Month', ...figureCols.map(([h]) => h)],
          ...r.series.map((p) => [p.period, ...figureCols.map(([, f]) => f(p))]),
          ['Total', ...figureCols.map(([, f]) => f(r.totals))],
          head,
        ]);
      case 'properties':
        return toCsv([
          ['Property', ...figureCols.map(([h]) => h)],
          ...r.properties.map((p) => [p.propertyName, ...figureCols.map(([, f]) => f(p))]),
          ['Total', ...figureCols.map(([, f]) => f(r.totals))],
          head,
        ]);
      case 'occupancy':
        return toCsv([
          [r.groupBy === 'day' ? 'Date' : 'Month', ...occupancyCols.map(([h]) => h)],
          ...r.series.map((p) => [p.period, ...occupancyCols.map(([, f]) => f(p))]),
          ['Total', ...occupancyCols.map(([, f]) => f(r.totals))],
          head,
        ]);
      case 'channels':
        return toCsv([
          [
            'Channel',
            'Stays started',
            'Sold nights',
            'Share of nights %',
            'Room revenue',
            'Earned revenue (excl. tax)',
            'Share of revenue %',
            'OTA commission',
            'Net revenue',
          ],
          ...r.channels.map((c) => [
            c.channelName,
            c.staysStarted,
            c.soldNights,
            c.shareOfNights,
            c.roomRevenue,
            c.earnedRevenue,
            c.shareOfRevenue,
            c.otaCommission,
            c.netRevenue,
          ]),
          head,
        ]);
      case 'bookings':
        return this.bookingsCsv(actor, q, r.currency);
    }
  }

  /** Per-booking reconciliation: each booking's figures and the part earned in the period. */
  private bookingsCsv(actor: Actor, q: ReportQuery, currency: string) {
    return withTenant(this.db, actor, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select b.reference, p.name as property, u.code as unit, b.channel_key, b.status,
                 b.check_in::text, b.check_out::text, b.nights,
                 f.room_revenue::text, f.cleaning_fee::text, f.extra_fees::text,
                 f.discount_amount::text, f.tax_amount::text, f.gross_amount::text,
                 f.ota_commission::text, f.payment_fees::text, f.net_amount::text,
                 greatest(0, least(b.check_out, ${q.to}::date + 1) - greatest(b.check_in, ${q.from}::date))::int
                   as nights_in_period
            from bookings b
            join properties p on p.tenant_id = b.tenant_id and p.id = b.property_id
            join units u on u.tenant_id = b.tenant_id and u.id = b.unit_id
            join booking_financials f on f.tenant_id = b.tenant_id and f.booking_id = b.id
           where b.tenant_id = ${actor.tenantId} and b.currency = ${currency}
             and p.currency = ${currency}
             and b.check_in <= ${q.to}::date and b.check_out > ${q.from}::date
             ${q.propertyId ? sql` and p.id = ${q.propertyId}` : sql``}
           order by b.check_in, b.reference
        `)
      ).rows as Record<string, string | number | null>[];
      const cols = [
        'reference',
        'property',
        'unit',
        'channel_key',
        'status',
        'check_in',
        'check_out',
        'nights',
        'nights_in_period',
        'room_revenue',
        'cleaning_fee',
        'extra_fees',
        'discount_amount',
        'tax_amount',
        'gross_amount',
        'ota_commission',
        'payment_fees',
        'net_amount',
      ];
      return toCsv([cols, ...rows.map((r) => cols.map((c) => r[c] ?? null))]);
    });
  }
}

export type ReportView = Awaited<ReturnType<ReportsService['report']>> & Report;
