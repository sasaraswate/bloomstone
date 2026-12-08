import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedPlatform } from '../../src/db/seed.js';
import { IcalScheduler } from '../../src/ical/ical.scheduler.js';
import { backoffMinutes } from '../../src/ical/ical.service.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';
import { day, fixture } from './fixtures.js';

/**
 * Prompt 8 acceptance: iCal import (sync engine) and export, using local fixture files served
 * by a local HTTP server. No live OTA feed is contacted.
 */
describe.skipIf(!authConfigured)('iCal import and export', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;
  const unit: string[] = [];
  let server: Server;
  let base = '';
  const files = new Map<string, { body: string; status?: number; etag?: string }>();
  const hits = new Map<string, number>();

  beforeAll(async () => {
    server = createServer((req, res) => {
      const path = (req.url ?? '').split('?')[0]!;
      hits.set(path, (hits.get(path) ?? 0) + 1);
      const f = files.get(path);
      if (!f) return void res.writeHead(404).end();
      if (f.etag && req.headers['if-none-match'] === f.etag) return void res.writeHead(304).end();
      res.writeHead(f.status ?? 200, {
        'Content-Type': 'text/calendar',
        ...(f.etag ? { ETag: f.etag } : {}),
      });
      res.end(f.body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    h = await createHarness({ ICAL_ALLOW_PRIVATE_NETWORK: 'true', ICAL_SYNC_ENABLED: 'false' });
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('iCal Stays');
    const res = await owner.post('/api/v1/properties', {
      name: 'Sea Breeze',
      city: 'Goa',
      units: ['S1', 'S2', 'S3'].map((code) => ({
        code,
        name: `Suite ${code}`,
        unitType: '1bhk',
        bedrooms: 1,
        bathrooms: 1,
        maxGuests: 3,
        baseRate: '3000',
        minRate: '2000',
        maxRate: '6000',
      })),
    });
    expect(res.status).toBe(201);
    unit.push(...res.body.units.map((u: { id: string }) => u.id));
  });
  afterAll(async () => {
    await h?.close();
    await new Promise<void>((r) => server?.close(() => r()));
  });

  const blocksOf = async (feedId: string) =>
    (
      await h.owner.db.execute<{
        external_uid: string;
        start_date: string;
        end_date: string;
        status: string;
      }>(
        sql`select external_uid, start_date::text, end_date::text, status from inventory_blocks
            where calendar_feed_id = ${feedId} order by start_date, external_uid`,
      )
    ).rows;
  const feedRow = async (feedId: string) =>
    (
      await h.owner.db.execute<Record<string, unknown>>(
        sql`select * from calendar_feeds where id = ${feedId}`,
      )
    ).rows[0]!;
  /** Let the next manual sync through (the API refuses one within 30 s of the last). */
  const allowSync = (feedId: string) =>
    h.owner.db.execute(
      sql`update calendar_feeds set last_attempt_at = now() - interval '1 hour' where id = ${feedId}`,
    );
  const sync = async (feedId: string) => {
    await allowSync(feedId);
    return owner.post(`/api/v1/calendar-feeds/${feedId}/sync`);
  };

  let airbnbFeed = '';

  it('connects a feed, stores the link encrypted and imports upcoming events as external blocks', async () => {
    files.set('/airbnb.ics', { body: fixture('airbnb.ics') });
    const res = await owner.post('/api/v1/calendar-feeds/import', {
      unitId: unit[0],
      sourceKey: 'airbnb',
      url: `${base}/airbnb.ics?s=secret-token-123`,
      pollIntervalMinutes: 30,
    });
    expect(res.status).toBe(201);
    airbnbFeed = res.body.id;
    expect(res.body.run).toMatchObject({
      status: 'succeeded',
      eventsSeen: 3,
      eventsSkipped: 1,
      blocksCreated: 2,
    });

    expect(await blocksOf(airbnbFeed)).toEqual([
      {
        external_uid: '1418fb94e984-a1@airbnb.fixture',
        start_date: day(5),
        end_date: day(8),
        status: 'active',
      },
      {
        external_uid: '1418fb94e984-a2@airbnb.fixture',
        start_date: day(10),
        end_date: day(12),
        status: 'active',
      },
    ]);

    const row = await feedRow(airbnbFeed);
    expect(String(row.url)).toMatch(/^v1\./); // encrypted at rest
    expect(String(row.url)).not.toContain('secret-token-123');
    expect(row.url_host).toBe('127.0.0.1');

    const list = await owner.get('/api/v1/calendar-feeds');
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain('secret-token-123');
    expect(list.body.imports[0]).toMatchObject({
      id: airbnbFeed,
      sourceKey: 'airbnb',
      sourceName: 'Airbnb',
      urlHost: '127.0.0.1',
      status: 'active',
      upcomingBlocks: 2,
      stale: false,
    });
    expect(list.body.imports[0].nextRunAt).toBeTruthy();
    expect(list.body.imports[0].url).toBeUndefined();

    // The audit trail records the host, never the secret link.
    const audit = await h.owner.db.execute<{ after: unknown }>(
      sql`select after from audit_logs where tenant_id = ${tenantId} and action = 'calendar_feed.created'`,
    );
    expect(JSON.stringify(audit.rows)).not.toContain('secret-token-123');
  });

  it('refuses the same link twice on one unit', async () => {
    const res = await owner.post('/api/v1/calendar-feeds/import', {
      unitId: unit[0],
      sourceKey: 'airbnb',
      url: `${base}/airbnb.ics?s=secret-token-123`,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.details[0].path).toBe('url');
  });

  it('re-syncing an unchanged feed changes nothing; changes, deletions and cancellations are applied', async () => {
    let r = await sync(airbnbFeed);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      status: 'succeeded',
      blocksCreated: 0,
      blocksUpdated: 0,
      blocksRemoved: 0,
    });

    // Event a1 moves by a day, a2 disappears, a new one appears; the cancelled one is removed.
    files.set('/airbnb.ics', {
      body: fixture('airbnb.ics')
        .replace(day(8).replaceAll('-', ''), day(9).replaceAll('-', ''))
        .replace(
          /BEGIN:VEVENT\r\nDTEND;VALUE=DATE:\d+\r\nDTSTART;VALUE=DATE:\d+\r\nUID:1418fb94e984-a2[\s\S]*?END:VEVENT\r\n/,
          '',
        )
        .replace(
          'END:VCALENDAR',
          [
            'BEGIN:VEVENT',
            `DTSTART;VALUE=DATE:${day(15).replaceAll('-', '')}`,
            `DTEND;VALUE=DATE:${day(17).replaceAll('-', '')}`,
            'UID:new-3@airbnb.fixture',
            'SUMMARY:Reserved',
            'END:VEVENT',
            'END:VCALENDAR',
          ].join('\r\n'),
        ),
    });
    r = await sync(airbnbFeed);
    expect(r.body).toMatchObject({
      status: 'succeeded',
      blocksCreated: 1,
      blocksUpdated: 1,
      blocksRemoved: 1,
    });
    expect(r.body.changes).toEqual(
      expect.arrayContaining([
        {
          action: 'updated',
          uid: '1418fb94e984-a1@airbnb.fixture',
          startDate: day(5),
          endDate: day(9),
        },
        { action: 'created', uid: 'new-3@airbnb.fixture', startDate: day(15), endDate: day(17) },
        {
          action: 'removed',
          uid: '1418fb94e984-a2@airbnb.fixture',
          startDate: day(10),
          endDate: day(12),
        },
      ]),
    );
    expect((await blocksOf(airbnbFeed)).map((b) => `${b.external_uid}:${b.status}`)).toEqual([
      '1418fb94e984-a1@airbnb.fixture:active',
      '1418fb94e984-a2@airbnb.fixture:cancelled',
      'new-3@airbnb.fixture:active',
    ]);

    // The removed event comes back (e.g. a cancellation was reversed): the block is reused.
    files.set('/airbnb.ics', { body: fixture('airbnb.ics') });
    r = await sync(airbnbFeed);
    expect(r.body).toMatchObject({ blocksCreated: 0, blocksUpdated: 2, blocksRemoved: 1 });
    const runs = await owner.get(`/api/v1/calendar-feeds/${airbnbFeed}/runs`);
    expect(runs.body.items.length).toBe(4);
    expect(runs.body.items[0]).toMatchObject({
      status: 'succeeded',
      trigger: 'manual',
      blocksUpdated: 2,
    });
  });

  it('uses conditional requests: an unchanged file is not downloaded again', async () => {
    files.set('/airbnb.ics', { body: fixture('airbnb.ics'), etag: '"e1"' });
    await sync(airbnbFeed);
    const r = await sync(airbnbFeed);
    expect(r.body).toMatchObject({ status: 'succeeded', notModified: true, blocksRemoved: 0 });
    expect((await blocksOf(airbnbFeed)).filter((b) => b.status === 'active')).toHaveLength(2);
  });

  it('a broken download keeps existing blocks, backs off, and marks the feed as failing after 3 tries', async () => {
    files.set('/airbnb.ics', { body: fixture('login-page.html') });
    const before = await blocksOf(airbnbFeed);
    for (let i = 1; i <= 3; i++) {
      const r = await sync(airbnbFeed);
      expect(r.body).toMatchObject({
        status: 'failed',
        error: expect.stringMatching(/not an iCalendar/),
      });
      const row = await feedRow(airbnbFeed);
      expect(row.consecutive_failures).toBe(i);
      expect(row.status).toBe(i >= 3 ? 'error' : 'active');
      const wait = (new Date(row.next_run_at as string).getTime() - Date.now()) / 60_000;
      expect(wait).toBeGreaterThan(backoffMinutes(30, i) * 0.95);
    }
    expect(await blocksOf(airbnbFeed)).toEqual(before);

    files.delete('/airbnb.ics'); // 404: the link was reset on the other site
    let r = await sync(airbnbFeed);
    expect(r.body.error).toMatch(/not found/);
    expect((await feedRow(airbnbFeed)).last_http_status).toBe(404);

    // The calendar's sync summary reports it as failing.
    const cal = await owner.get(`/api/v1/calendar?from=${day(0)}&to=${day(31)}`);
    expect(cal.body.sync.failing).toBe(1);

    files.set('/airbnb.ics', { body: fixture('airbnb.ics') });
    r = await sync(airbnbFeed);
    expect(r.body.status).toBe('succeeded');
    const row = await feedRow(airbnbFeed);
    expect(row).toMatchObject({ status: 'active', consecutive_failures: 0, last_error: null });
    expect(backoffMinutes(30, 1)).toBe(30);
    expect(backoffMinutes(30, 4)).toBe(240);
    expect(backoffMinutes(360, 10)).toBe(24 * 60);
  });

  it('refuses a second manual sync within 30 seconds', async () => {
    await sync(airbnbFeed);
    const r = await owner.post(`/api/v1/calendar-feeds/${airbnbFeed}/sync`);
    expect(r.status).toBe(429);
  });

  it('an imported block that overlaps a confirmed stay is flagged as a conflict', async () => {
    const stay = {
      unitId: unit[0],
      checkIn: day(6),
      checkOut: day(7),
      adults: 2,
      guest: { fullName: 'Overlap Guest' },
    };
    // A new booking on nights the other site sold is refused until the user confirms
    // (pilot defect D-02); then it is saved and flagged.
    const refused = await owner.post('/api/v1/bookings', stay);
    expect(refused.status).toBe(409);
    expect(refused.body.error.details.reason).toBe('external_block');
    const b = await owner.post('/api/v1/bookings', { ...stay, acceptExternalOverlap: true });
    expect(b.status).toBe(201);
    const cal = await owner.get(`/api/v1/calendar?from=${day(0)}&to=${day(31)}`);
    const c = cal.body.conflicts.find((x: { type: string }) => x.type === 'external_overlap');
    expect(c).toMatchObject({ unitId: unit[0], from: day(6), to: day(7) });
    await owner.post(`/api/v1/bookings/${b.body.id}/cancel`, { reason: 'test cleanup' });
  });

  it('timed events and the property time zone (Booking.com-style fixture)', async () => {
    files.set('/booking.ics', { body: fixture('booking.ics') });
    const res = await owner.post('/api/v1/calendar-feeds/import', {
      unitId: unit[1],
      sourceKey: 'booking_com',
      url: `${base}/booking.ics`,
      pollIntervalMinutes: 60,
    });
    expect(res.status).toBe(201);
    expect(res.body.run).toMatchObject({ status: 'succeeded', blocksCreated: 4, eventsSkipped: 2 });
    expect((await blocksOf(res.body.id)).map((b) => `${b.start_date}/${b.end_date}`)).toEqual([
      `${day(20)}/${day(22)}`,
      `${day(30)}/${day(31)}`,
      `${day(40)}/${day(43)}`,
      `${day(45)}/${day(46)}`,
    ]);
  });

  it('pausing stops scheduled syncs; the scheduler claims only due feeds, once', async () => {
    const scheduler = h.app.get(IcalScheduler);
    await h.owner.db.execute(
      sql`update calendar_feeds set next_run_at = now() + interval '1 hour' where direction = 'import'`,
    );
    expect(await scheduler.tick()).toBe(0);

    await h.owner.db.execute(
      sql`update calendar_feeds set next_run_at = now() - interval '1 minute' where id = ${airbnbFeed}`,
    );
    const before = hits.get('/airbnb.ics') ?? 0;
    expect(await scheduler.tick()).toBe(1);
    expect(hits.get('/airbnb.ics')).toBe(before + 1);
    const runs = await owner.get(`/api/v1/calendar-feeds/${airbnbFeed}/runs`);
    expect(runs.body.items[0]).toMatchObject({ trigger: 'scheduled', status: 'succeeded' });
    // next_run_at moved forward by about the interval
    const next = new Date((await feedRow(airbnbFeed)).next_run_at as string).getTime();
    expect(next - Date.now()).toBeGreaterThan(25 * 60_000);

    // Lease: a claimed feed is not handed out twice.
    await h.owner.db.execute(
      sql`update calendar_feeds set next_run_at = now() - interval '1 minute' where id = ${airbnbFeed}`,
    );
    const first = await h.owner.db.execute(
      sql`select * from app_claim_due_calendar_feeds(10, 300)`,
    );
    const second = await h.owner.db.execute(
      sql`select * from app_claim_due_calendar_feeds(10, 300)`,
    );
    expect(first.rows.map((r) => r.feed_id)).toContain(airbnbFeed);
    expect(second.rows.map((r) => r.feed_id)).not.toContain(airbnbFeed);

    // Paused feeds are skipped by the scheduler.
    expect(
      (await owner.patch(`/api/v1/calendar-feeds/${airbnbFeed}`, { paused: true })).status,
    ).toBe(200);
    await h.owner.db.execute(
      sql`update calendar_feeds set next_run_at = now() - interval '1 minute' where id = ${airbnbFeed}`,
    );
    expect(await scheduler.tick()).toBe(0);
    expect(
      (await owner.patch(`/api/v1/calendar-feeds/${airbnbFeed}`, { paused: false })).status,
    ).toBe(200);
    expect((await feedRow(airbnbFeed)).status).toBe('active');
  });

  describe('export', () => {
    let exportUrl = '';
    let exportId = '';
    const path = (url: string) => new URL(url).pathname;
    const fetchFeed = (url: string) => request(h.app.getHttpServer()).get(path(url));

    it('publishes confirmed stays and blocks as "Not available", with no guest data', async () => {
      const stay = await owner.post('/api/v1/bookings', {
        unitId: unit[0],
        checkIn: day(20),
        checkOut: day(23),
        adults: 2,
        guest: {
          fullName: 'Private Person',
          phone: '+91 98000 11111',
          email: 'private@example.test',
        },
        internalNotes: 'door code 4321',
      });
      expect(stay.status).toBe(201);
      const pending = await owner.post('/api/v1/bookings', {
        unitId: unit[0],
        checkIn: day(25),
        checkOut: day(26),
        adults: 1,
        status: 'pending',
        guest: { fullName: 'Pending Person' },
      });
      expect(pending.status).toBe(201);
      const owned = await owner.post('/api/v1/blocks', {
        unitId: unit[0],
        blockType: 'owner',
        startDate: day(27),
        endDate: day(29),
        reason: 'family visit',
      });
      expect(owned.status).toBe(201);

      const res = await owner.post('/api/v1/calendar-feeds/export', {
        unitId: unit[0],
        sourceKey: 'booking_com',
      });
      expect(res.status).toBe(201);
      exportId = res.body.id;
      exportUrl = res.body.url;
      expect(exportUrl).toMatch(/^http:\/\/localhost:3000\/api\/v1\/ical\/[A-Za-z0-9_-]{32}\.ics$/);

      const feed = await fetchFeed(exportUrl);
      expect(feed.status).toBe(200);
      expect(feed.headers['content-type']).toMatch(/^text\/calendar/);
      const body = feed.text;
      const compact = (d: string) => d.replaceAll('-', '');
      expect(body).toContain(`UID:stay-${stay.body.id}@bloomstone`);
      expect(body).toContain(
        `DTSTART;VALUE=DATE:${compact(day(20))}\r\nDTEND;VALUE=DATE:${compact(day(23))}`,
      );
      expect(body).toContain(
        `DTSTART;VALUE=DATE:${compact(day(27))}\r\nDTEND;VALUE=DATE:${compact(day(29))}`,
      );
      // Airbnb blocks are passed on to Booking.com (the site reading this link).
      expect(body).toContain(`DTSTART;VALUE=DATE:${compact(day(5))}`);
      expect(body).not.toContain(compact(day(25))); // pending stays do not block
      for (const secret of [
        'Private Person',
        '98000',
        'private@example.test',
        '4321',
        'family visit',
        stay.body.reference,
        'Pending',
      ]) {
        expect(body).not.toContain(secret);
      }
      expect(body.match(/SUMMARY:(.*)\r\n/g)!.every((l) => l === 'SUMMARY:Not available\r\n')).toBe(
        true,
      );

      // UIDs are stable between downloads.
      const again = await fetchFeed(exportUrl);
      const uids = (t: string) => t.match(/^UID:.*$/gm)!.sort();
      expect(uids(again.text)).toEqual(uids(body));
      await owner.post(`/api/v1/bookings/${pending.body.id}/cancel`, { reason: 'cleanup' });
    });

    it('does not echo a site its own blocks', async () => {
      const res = await owner.post('/api/v1/calendar-feeds/export', {
        unitId: unit[0],
        sourceKey: 'airbnb',
      });
      const body = (await fetchFeed(res.body.url)).text;
      expect(body).not.toContain(`DTSTART;VALUE=DATE:${day(5).replaceAll('-', '')}`);
      expect(body).toContain(`DTSTART;VALUE=DATE:${day(20).replaceAll('-', '')}`);
    });

    it('shows when the link was last read; rotation and revocation take effect at once', async () => {
      const list = await owner.get('/api/v1/calendar-feeds');
      const e = list.body.exports.find((x: { id: string }) => x.id === exportId);
      expect(e.lastFetchedAt).toBeTruthy();
      expect(JSON.stringify(list.body)).not.toContain(
        path(exportUrl).split('/').pop()!.slice(0, 32),
      );

      const rot = await owner.post(`/api/v1/calendar-feeds/${exportId}/rotate`);
      expect(rot.status).toBe(200);
      expect(rot.body.url).not.toBe(exportUrl);
      expect((await fetchFeed(exportUrl)).status).toBe(404);
      expect((await fetchFeed(rot.body.url)).status).toBe(200);

      expect((await owner.post(`/api/v1/calendar-feeds/${exportId}/remove`)).status).toBe(200);
      expect((await fetchFeed(rot.body.url)).status).toBe(404);
      expect(
        (await request(h.app.getHttpServer()).get('/api/v1/ical/not-a-token.ics')).status,
      ).toBe(404);
      const db = await h.owner.db.execute(
        sql`select export_token_hash from calendar_feeds where id = ${exportId}`,
      );
      expect(String(db.rows[0]!.export_token_hash)).toMatch(/^[0-9a-f]{64}$/); // only a hash is stored
    });
  });

  it('disconnecting an import releases its upcoming blocks', async () => {
    const r = await owner.post(`/api/v1/calendar-feeds/${airbnbFeed}/remove`);
    expect(r.status).toBe(200);
    expect(r.body.blocksReleased).toBe(2);
    expect((await blocksOf(airbnbFeed)).every((b) => b.status === 'cancelled')).toBe(true);
    expect((await owner.post(`/api/v1/calendar-feeds/${airbnbFeed}/sync`)).status).toBe(404);
    // The same link can be connected again after disconnecting.
    files.set('/airbnb.ics', { body: fixture('airbnb.ics') });
    const again = await owner.post('/api/v1/calendar-feeds/import', {
      unitId: unit[0],
      sourceKey: 'airbnb',
      url: `${base}/airbnb.ics?s=secret-token-123`,
    });
    expect(again.status).toBe(201);
  });

  it('validates input', async () => {
    const bad = (body: object) =>
      owner.post('/api/v1/calendar-feeds/import', {
        unitId: unit[2],
        sourceKey: 'airbnb',
        ...body,
      });
    expect((await bad({ url: 'ftp://example.com/a.ics' })).body.error.details[0]).toMatchObject({
      path: 'url',
    });
    expect((await bad({ url: 'https://u:p@example.com/a.ics' })).status).toBe(400);
    expect((await bad({ url: `${base}/x.ics`, pollIntervalMinutes: 7 })).status).toBe(400);
    expect((await bad({ url: `${base}/x.ics`, sourceKey: 'nope' })).status).toBe(400);
  });

  it('roles: operations can sync but not connect; read-only can only view; other workspaces see nothing', async () => {
    const [feed] = (await owner.get('/api/v1/calendar-feeds')).body.imports;
    const ops = await memberWithRole(h, owner, 'operations');
    await allowSync(feed.id);
    expect((await ops.post(`/api/v1/calendar-feeds/${feed.id}/sync`)).status).toBe(200);
    expect(
      (
        await ops.post('/api/v1/calendar-feeds/import', {
          unitId: unit[2],
          sourceKey: 'airbnb',
          url: `${base}/a.ics`,
        })
      ).status,
    ).toBe(403);
    expect((await ops.post(`/api/v1/calendar-feeds/${feed.id}/remove`)).status).toBe(403);

    const ro = await memberWithRole(h, owner, 'read_only');
    expect((await ro.get('/api/v1/calendar-feeds')).status).toBe(200);
    expect((await ro.post(`/api/v1/calendar-feeds/${feed.id}/sync`)).status).toBe(403);
    expect((await ro.post('/api/v1/calendar-feeds/export', { unitId: unit[2] })).status).toBe(403);

    const other = await new Client(h).signUp();
    await other.createWorkspace('Other Stays');
    expect((await other.get('/api/v1/calendar-feeds')).body).toEqual({ imports: [], exports: [] });
    expect((await other.post(`/api/v1/calendar-feeds/${feed.id}/sync`)).status).toBe(404);
    expect((await other.get(`/api/v1/calendar-feeds/${feed.id}/runs`)).status).toBe(404);
  });
});
