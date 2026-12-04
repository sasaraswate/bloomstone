import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { can, ROLES, type Role } from '../../src/auth/permissions.js';
import { PROPERTY_SEED } from '../../src/db/seed-data.js';
import { seedPlatform } from '../../src/db/seed.js';
import { CSV_COLUMNS } from '../../src/properties/inventory-csv.js';
import { authConfigured } from '../db/env.js';
import { Client, createHarness, memberWithRole, type Harness } from '../auth/harness.js';

/**
 * Prompt 5 acceptance: property and unit management through the real API (guards, RLS,
 * audit), CSV import/export, guided-setup sample, dashboard counts.
 */
const P = '/api/v1/properties';

const unit = (code: string, over: Record<string, unknown> = {}) => ({
  code,
  name: `Unit ${code}`,
  unitType: '1bhk',
  bedrooms: 1,
  bathrooms: 1,
  maxGuests: 3,
  baseRate: '3500',
  minRate: '2500',
  maxRate: '7000',
  ...over,
});

const property = (over: Record<string, unknown> = {}) => ({
  name: 'Konkan Cottages',
  city: 'Dapoli',
  state: 'Maharashtra',
  latitude: 17.7589,
  longitude: 73.1856,
  amenityKeys: ['wifi', 'parking'],
  ...over,
});

describe.skipIf(!authConfigured)('properties and units', () => {
  let h: Harness;
  let owner: Client;
  let tenantId: string;

  beforeAll(async () => {
    h = await createHarness();
    // Bookings reference the channel catalogue; make sure it exists on a fresh database.
    await h.owner.db.transaction((tx) => seedPlatform(tx));
    owner = await new Client(h).signUp();
    tenantId = await owner.createWorkspace('Inventory Stays');
  });
  afterAll(async () => h?.close());

  const audits = async (entityId: string) =>
    (
      await h.owner.db.execute<{ action: string; actor_user_id: string | null }>(
        sql`select action, actor_user_id from audit_logs where tenant_id = ${tenantId}
              and (entity_id = ${entityId} or after->>'propertyId' = ${entityId}) order by created_at, id`,
      )
    ).rows;

  it('creates a property with units in one guided-setup step, using workspace defaults', async () => {
    const res = await owner.post(P, property({ units: [unit('C-1'), unit('C-2')] }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      code: 'KONKAN-COTTAGES',
      countryCode: 'IN',
      currency: 'INR',
      timeZone: 'Asia/Kolkata',
      checkInTime: '14:00',
      checkOutTime: '11:00',
      latitude: '17.758900',
      status: 'active',
      isDemo: false,
      amenityKeys: ['parking', 'wifi'],
    });
    expect(res.body.units.map((u: { code: string }) => u.code)).toEqual(['C-1', 'C-2']);
    expect(res.body.units[0]).toMatchObject({ baseRate: '3500.00', bathrooms: '1.0' });

    // Every unit gets a default rate plan and a manual pricing profile in the property currency.
    const { rows } = await h.owner.db.execute<{ plans: number; profiles: number }>(sql`
      select (select count(*)::int from rate_plans r join units u on u.id = r.unit_id
                where u.property_id = ${res.body.id} and r.is_default and r.currency = 'INR') as plans,
             (select count(*)::int from pricing_profiles pp join units u on u.id = pp.unit_id
                where u.property_id = ${res.body.id} and pp.mode = 'manual') as profiles`);
    expect(rows[0]).toEqual({ plans: 2, profiles: 2 });

    // Same transaction, same timestamp: compare as a sorted list.
    expect((await audits(res.body.id)).map((a) => a.action).sort()).toEqual([
      'property.created',
      'unit.created',
      'unit.created',
    ]);
    expect((await audits(res.body.id)).every((a) => a.actor_user_id === owner.id)).toBe(true);

    // The same name again gets a distinct generated code.
    const again = await owner.post(P, property());
    expect(again.body.code).toBe('KONKAN-COTTAGES-2');
  });

  it('validates property and unit input with field-level errors', async () => {
    const bad = await owner.post(P, {
      name: 'X',
      city: '',
      timeZone: 'Mars/Base',
      currency: 'RUPEES',
      checkInTime: '25:00',
      latitude: 91,
      longitude: 10,
      amenityKeys: ['Wi Fi!'],
      units: [unit('a b', { baseRate: '8000', maxGuests: 0, unitType: 'castle', bathrooms: 1.25 })],
    });
    expect(bad.status).toBe(400);
    const paths = bad.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'name',
        'city',
        'timeZone',
        'currency',
        'checkInTime',
        'latitude',
        'amenityKeys.0',
        'units.0.code',
        'units.0.maxGuests',
        'units.0.unitType',
        'units.0.bathrooms',
      ]),
    );
    const order = await owner.post(P, property({ units: [unit('R-1', { baseRate: '8000' })] }));
    expect(order.status).toBe(400);
    expect(order.body.error.details[0]).toMatchObject({ path: 'units.0.baseRate' });

    const coords = await owner.post(P, property({ longitude: undefined }));
    expect(coords.status).toBe(400);
    const unknownAmenity = await owner.post(P, property({ amenityKeys: ['helipad'] }));
    expect(unknownAmenity.status).toBe(400);
    expect(unknownAmenity.body.error.details[0].message).toMatch(/helipad/);
    const dupUnits = await owner.post(P, property({ units: [unit('X-1'), unit('x-1')] }));
    expect(dupUnits.status).toBe(400);
  });

  it('rejects duplicate codes with a conflict', async () => {
    const a = await owner.post(P, property({ code: 'dup-1' }));
    expect(a.status).toBe(201);
    const b = await owner.post(P, property({ code: 'DUP-1' }));
    expect(b.status).toBe(409);
    expect(b.body.error.details).toEqual({ field: 'code' });
    const u1 = await owner.post(`${P}/${a.body.id}/units`, { units: [unit('U-1')] });
    expect(u1.status).toBe(201);
    const u2 = await owner.post(`${P}/${a.body.id}/units`, { units: [unit('U-1')] });
    expect(u2.status).toBe(409);
  });

  it('edits a property and unit; only real changes are audited, with before and after', async () => {
    const p = (await owner.post(P, property({ code: 'EDIT-1', units: [unit('E-1')] }))).body;
    const res = await owner.patch(`${P}/${p.id}`, {
      name: 'Konkan Cottages Renamed',
      description: '',
      checkInTime: '13:00',
      houseRules: 'No smoking',
      amenityKeys: ['wifi', 'pool'],
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name: 'Konkan Cottages Renamed',
      description: null,
      checkInTime: '13:00',
      amenityKeys: ['pool', 'wifi'],
    });
    // Unchanged values produce no audit entry.
    await owner.patch(`${P}/${p.id}`, { name: 'Konkan Cottages Renamed' });

    const unitId = p.units[0].id;
    const u = await owner.patch(`/api/v1/units/${unitId}`, {
      baseRate: 4000,
      status: 'inactive',
      amenityKeys: ['air_conditioning'],
    });
    expect(u.status).toBe(200);
    expect(u.body).toMatchObject({
      baseRate: '4000.00',
      status: 'inactive',
      amenityKeys: ['air_conditioning'],
    });
    // Rates are checked against the stored values too.
    const bad = await owner.patch(`/api/v1/units/${unitId}`, { maxRate: '3000' });
    expect(bad.status).toBe(400);
    expect((await owner.patch(`/api/v1/units/${unitId}`, { status: 'archived' })).status).toBe(400);

    const { rows } = await h.owner.db.execute<{
      action: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    }>(
      sql`select action, before, after from audit_logs where tenant_id = ${tenantId}
            and action in ('property.updated', 'unit.updated')
            and (entity_id = ${p.id} or entity_id = ${unitId}) order by created_at, id`,
    );
    expect(rows.map((r) => r.action)).toEqual(['property.updated', 'unit.updated']);
    expect(rows[0]!.before).toMatchObject({
      name: 'Konkan Cottages',
      checkInTime: '14:00',
      amenityKeys: ['parking', 'wifi'],
    });
    expect(rows[0]!.after).toMatchObject({
      name: 'Konkan Cottages Renamed',
      checkInTime: '13:00',
      houseRules: 'No smoking',
    });
    expect(rows[1]!.after).toMatchObject({
      baseRate: '4000.00',
      status: 'inactive',
      propertyId: p.id,
    });

    const history = await owner.get(`${P}/${p.id}/history`);
    expect(history.status).toBe(200);
    expect(history.body.items.map((i: { action: string }) => i.action)).toEqual(
      expect.arrayContaining([
        'property.created',
        'unit.created',
        'property.updated',
        'unit.updated',
      ]),
    );
    expect(history.body.items[0].actorName).toBe('Test User');
  });

  it('archives and restores; archiving is refused while bookings are upcoming', async () => {
    const p = (await owner.post(P, property({ code: 'ARCH-1', units: [unit('A-1'), unit('A-2')] })))
      .body;
    const [u1, u2] = p.units as { id: string }[];
    // A unit archived on its own stays archived when the property is restored.
    expect((await owner.post(`/api/v1/units/${u2!.id}/archive`)).body.status).toBe('archived');

    await h.owner.db.execute(sql`
      insert into bookings (tenant_id, reference, property_id, unit_id, status, check_in, check_out, currency)
      values (${tenantId}, ${`R-${randomUUID().slice(0, 8)}`}, ${p.id}, ${u1!.id}, 'confirmed',
              current_date + 5, current_date + 7, 'INR')`);
    const blocked = await owner.post(`${P}/${p.id}/archive`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details).toEqual({ upcomingBookings: 1 });
    expect((await owner.post(`/api/v1/units/${u1!.id}/archive`)).status).toBe(409);
    // Currency cannot change once bookings exist.
    expect((await owner.patch(`${P}/${p.id}`, { currency: 'USD' })).status).toBe(409);

    await h.owner.db.execute(
      sql`update bookings set status = 'cancelled', cancelled_at = now() where unit_id = ${u1!.id}`,
    );
    const archived = await owner.post(`${P}/${p.id}/archive`);
    expect(archived.status).toBe(200);
    expect(archived.body.status).toBe('archived');
    expect(archived.body.units.map((u: { status: string }) => u.status)).toEqual([
      'archived',
      'archived',
    ]);
    expect((await owner.patch(`${P}/${p.id}`, { name: 'Nope' })).status).toBe(409);
    expect((await owner.post(`${P}/${p.id}/units`, { units: [unit('A-3')] })).status).toBe(409);
    expect((await owner.post(`/api/v1/units/${u1!.id}/restore`)).status).toBe(409);

    const restored = await owner.post(`${P}/${p.id}/restore`);
    expect(restored.body.status).toBe('active');
    expect(
      restored.body.units.map((u: { code: string; status: string }) => [u.code, u.status]),
    ).toEqual([
      ['A-1', 'active'],
      ['A-2', 'archived'],
    ]);
    expect((await owner.post(`/api/v1/units/${u2!.id}/restore`)).body.status).toBe('active');
    expect((await audits(p.id)).map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'property.archived',
        'property.restored',
        'unit.archived',
        'unit.restored',
      ]),
    );
  });

  it('changing the currency (no bookings) moves rate plans and pricing profiles with it', async () => {
    const p = (await owner.post(P, property({ code: 'CUR-1', units: [unit('C-1')] }))).body;
    expect((await owner.patch(`${P}/${p.id}`, { currency: 'usd' })).body.currency).toBe('USD');
    const { rows } = await h.owner.db.execute<{ c: string }>(sql`
      select r.currency as c from rate_plans r join units u on u.id = r.unit_id where u.property_id = ${p.id}
      union all
      select pp.currency from pricing_profiles pp join units u on u.id = pp.unit_id where u.property_id = ${p.id}`);
    expect(rows.map((r) => r.c)).toEqual(['USD', 'USD']);
  });

  it('searches, filters and paginates properties and units', async () => {
    const c = await new Client(h).signUp();
    await c.createWorkspace('Search Stays');
    for (const [i, city] of ['Goa', 'Goa', 'Pune', 'Alibag', 'Goa'].entries()) {
      await c.post(
        P,
        property({
          name: `Stay ${i + 1} 100%`,
          code: `S-${i + 1}`,
          city,
          units: [unit(`U${i}`, { unitType: i === 0 ? '2bhk' : '1bhk' })],
        }),
      );
    }
    await c.post(`${P}/${(await c.get(`${P}?q=S-5`)).body.items[0].id}/archive`);

    const page1 = await c.get(`${P}?pageSize=2&page=1`);
    expect(page1.body).toMatchObject({ total: 4, page: 1, pageSize: 2 });
    expect(page1.body.items.map((p: { code: string }) => p.code)).toEqual(['S-1', 'S-2']);
    expect(page1.body.items[0].unitCount).toBe(1);
    expect(page1.body.cities).toEqual(['Alibag', 'Goa', 'Pune']);
    const page2 = await c.get(`${P}?pageSize=2&page=2`);
    expect(page2.body.items.map((p: { code: string }) => p.code)).toEqual(['S-3', 'S-4']);

    expect((await c.get(`${P}?city=goa`)).body.total).toBe(2);
    expect((await c.get(`${P}?status=archived`)).body.items[0].code).toBe('S-5');
    expect((await c.get(`${P}?status=all`)).body.total).toBe(5);
    expect((await c.get(`${P}?q=pune`)).body.total).toBe(1);
    // LIKE wildcards in the search are literal.
    expect((await c.get(`${P}?q=${encodeURIComponent('%')}`)).body.total).toBe(4);
    expect((await c.get(`${P}?q=${encodeURIComponent('_')}`)).body.total).toBe(0);
    expect((await c.get(`${P}?pageSize=500`)).status).toBe(400);
    expect((await c.get(`${P}?status=deleted`)).status).toBe(400);

    const units = await c.get('/api/v1/units?unitType=2bhk');
    expect(units.body.total).toBe(1);
    expect(units.body.items[0]).toMatchObject({ code: 'U0', propertyCode: 'S-1', currency: 'INR' });
    expect((await c.get('/api/v1/units')).body.total).toBe(4); // archived excluded by default
    expect((await c.get('/api/v1/units?status=all')).body.total).toBe(5);
  });

  it('stores photo metadata as placeholders until storage is configured', async () => {
    const p = (await owner.post(P, property({ code: 'PH-1', units: [unit('P-1')] }))).body;
    const other = (await owner.post(P, property({ code: 'PH-2', units: [unit('P-2')] }))).body;
    const add = await owner.post(`${P}/${p.id}/photos`, {
      caption: 'Sea view',
      unitId: p.units[0].id,
      sortOrder: 2,
    });
    expect(add.status).toBe(201);
    expect(add.body).toMatchObject({ caption: 'Sea view', storageKey: null, placeholder: true });
    const wrongUnit = await owner.post(`${P}/${p.id}/photos`, { unitId: other.units[0].id });
    expect(wrongUnit.status).toBe(400);
    expect((await owner.post(`${P}/${p.id}/photos`, { storageKey: 's3://x' })).status).toBe(400);

    const upd = await owner.patch(`/api/v1/photos/${add.body.id}`, { caption: 'Balcony' });
    expect(upd.body.caption).toBe('Balcony');
    expect((await owner.get(`${P}/${p.id}`)).body.photos).toHaveLength(1);
    expect((await owner.delete(`/api/v1/photos/${add.body.id}`)).status).toBe(204);
    expect((await owner.get(`${P}/${p.id}`)).body.photos).toHaveLength(0);
    expect((await audits(p.id)).map((a) => a.action)).toEqual(
      expect.arrayContaining(['photo.added', 'photo.updated']),
    );
    const { rows } = await h.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_logs where action = 'photo.removed' and entity_id = ${add.body.id}`,
    );
    expect(rows[0]!.n).toBe(1);
  });

  it('amenity catalogue: defaults for new workspaces, custom additions', async () => {
    const c = await new Client(h).signUp();
    await c.createWorkspace('Amenity Stays');
    const list = await c.get('/api/v1/amenities');
    expect(list.body.items.map((a: { key: string }) => a.key)).toContain('wifi');
    const add = await c.post('/api/v1/amenities', {
      label: 'Sea-facing balcony',
      category: 'outdoor',
    });
    expect(add.status).toBe(201);
    expect(add.body.key).toBe('sea_facing_balcony');
    expect((await c.post('/api/v1/amenities', { label: 'Sea facing balcony' })).status).toBe(409);
    const p = await c.post(P, property({ amenityKeys: ['sea_facing_balcony', 'wifi'] }));
    expect(p.body.amenityKeys).toEqual(['sea_facing_balcony', 'wifi']);
    // Another workspace does not see it.
    expect((await owner.post(P, property({ amenityKeys: ['sea_facing_balcony'] }))).status).toBe(
      400,
    );
  });

  it('loads the pilot sample from seed data (marked demo) and reports dashboard counts', async () => {
    const c = await new Client(h).signUp();
    await c.createWorkspace('Pilot Stays');
    const empty = await c.get(`${P}/summary`);
    expect(empty.body.properties).toEqual({ active: 0, archived: 0 });

    const res = await c.post(`${P}/sample`);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ created: PROPERTY_SEED.map((p) => p.code), skipped: [] });
    expect((await c.post(`${P}/sample`)).body).toMatchObject({
      created: [],
      skipped: expect.any(Array),
    });

    const s = await c.get(`${P}/summary`);
    const expectedUnits = PROPERTY_SEED.reduce((n, p) => n + p.units.length, 0);
    expect(s.body.properties).toEqual({ active: PROPERTY_SEED.length, archived: 0 });
    expect(s.body.units).toMatchObject({ active: expectedUnits, inactive: 0, archived: 0 });
    expect(s.body.units.byType).toEqual([
      { unitType: '1bhk', count: 10 },
      { unitType: '2bhk', count: 1 },
    ]);
    const list = await c.get(`${P}?status=all`);
    expect(list.body.items.every((p: { isDemo: boolean }) => p.isDemo)).toBe(true);
    expect(list.body.items.map((p: { unitCount: number }) => p.unitCount).sort()).toEqual([3, 8]);
  });

  describe('CSV import and export', () => {
    const header = CSV_COLUMNS.join(',');
    const line = (v: Record<string, string>) => CSV_COLUMNS.map((c) => v[c] ?? '').join(',');
    const base = {
      property_code: 'CSV-1',
      property_name: 'Imported Villas',
      city: 'Alibag',
      country_code: 'IN',
      time_zone: 'Asia/Kolkata',
      currency: 'INR',
      property_amenities: 'wifi;pool',
      unit_type: '1bhk',
      bedrooms: '1',
      bathrooms: '1',
      max_guests: '2',
      base_rate: '5000',
      min_rate: '4000',
      max_rate: '9000',
    };

    it('serves a template built from the sample data', async () => {
      const res = await owner.get(`${P}/import/template`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.headers['content-disposition']).toMatch(/attachment/);
      const lines = res.text
        .replace(/^\uFEFF/, '')
        .trim()
        .split('\r\n');
      expect(lines[0]).toBe(header);
      expect(lines).toHaveLength(1 + PROPERTY_SEED.reduce((n, p) => n + p.units.length, 0));
    });

    it('dry run validates without writing; import creates, then re-import updates', async () => {
      const c = await new Client(h).signUp();
      await c.createWorkspace('CSV Stays');
      const csv = [
        header,
        line({ ...base, unit_code: 'V-1', unit_name: 'Villa 1' }),
        line({
          property_code: 'CSV-1',
          unit_code: 'V-2',
          unit_name: 'Villa 2',
          unit_type: '2bhk',
          bedrooms: '2',
          bathrooms: '2',
          max_guests: '4',
          base_rate: '8000',
          min_rate: '6000',
          max_rate: '15000',
        }),
        line({
          ...base,
          property_code: 'CSV-2',
          property_name: 'Empty Plot',
          property_amenities: '',
          unit_type: '',
          bedrooms: '',
          bathrooms: '',
          max_guests: '',
          base_rate: '',
          min_rate: '',
          max_rate: '',
        }),
      ].join('\r\n');

      const dry = await c.postCsv(`${P}/import?dryRun=true`, csv);
      expect(dry.status).toBe(200);
      expect(dry.body).toMatchObject({
        ok: true,
        dryRun: true,
        summary: { propertiesCreated: 2, unitsCreated: 2 },
      });
      expect((await c.get(P)).body.total).toBe(0);

      const real = await c.postCsv(`${P}/import`, csv);
      expect(real.body).toMatchObject({
        ok: true,
        dryRun: false,
        summary: { propertiesCreated: 2, unitsCreated: 2 },
      });
      const list = (await c.get(P)).body;
      expect(
        list.items.map((p: { code: string; unitCount: number }) => [p.code, p.unitCount]),
      ).toEqual([
        ['CSV-2', 0],
        ['CSV-1', 2],
      ]);

      // Export, change one rate, re-import: one unit updated, the rest unchanged.
      const exported = (await c.get(`${P}/export`)).text;
      const edited = exported.replace(',8000.00,', ',8500.00,');
      const again = await c.postCsv(`${P}/import`, edited);
      expect(again.body.summary).toEqual({
        propertiesCreated: 0,
        propertiesUpdated: 0,
        propertiesUnchanged: 2,
        unitsCreated: 0,
        unitsUpdated: 1,
        unitsUnchanged: 1,
      });
      const v2 = (await c.get('/api/v1/units?q=V-2')).body.items[0];
      expect(v2.baseRate).toBe('8500.00');
    });

    it('rejects an invalid file as a whole and reports each problem', async () => {
      const c = await new Client(h).signUp();
      await c.createWorkspace('Bad CSV Stays');
      const csv = [
        header,
        line({ ...base, unit_code: 'V-1', unit_name: 'Villa 1' }),
        line({
          ...base,
          unit_code: 'V-2',
          unit_name: 'Villa 2',
          base_rate: '99999',
          property_amenities: 'wifi;helipad',
        }),
      ].join('\n');
      const res = await c.postCsv(`${P}/import`, csv);
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(false);
      expect(res.body.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ row: 3, column: 'base_rate' })]),
      );
      expect((await c.get(P)).body.total).toBe(0);

      // Amenity problems are found against the workspace catalogue; still nothing written.
      const amen = await c.postCsv(
        `${P}/import`,
        [
          header,
          line({ ...base, property_amenities: 'helipad', unit_code: 'V-1', unit_name: 'V' }),
        ].join('\n'),
      );
      expect(amen.body).toMatchObject({
        ok: false,
        issues: [{ row: 2, column: 'property_amenities' }],
      });
      expect((await c.get(P)).body.total).toBe(0);

      expect((await c.post(`${P}/import`, { csv: 'x' })).status).toBe(400);
      const big = await c.postCsv(`${P}/import`, 'x'.repeat(3 * 1024 * 1024));
      expect(big.status).toBe(413);
    });
  });

  describe('roles and tenant isolation', () => {
    let pid: string;
    let uid: string;
    const byRole = {} as Record<Role, Client>;
    beforeAll(async () => {
      const p = (await owner.post(P, property({ code: 'ROLE-1', units: [unit('R-1')] }))).body;
      pid = p.id;
      uid = p.units[0].id;
      byRole.owner = owner;
      for (const role of ROLES.filter((r) => r !== 'owner'))
        byRole[role] = await memberWithRole(h, owner, role);
    });

    const routes: { name: string; write: boolean; run: (c: Client) => Promise<number> }[] = [
      { name: 'GET /properties', write: false, run: async (c) => (await c.get(P)).status },
      {
        name: 'GET /properties/:id',
        write: false,
        run: async (c) => (await c.get(`${P}/${pid}`)).status,
      },
      {
        name: 'GET /properties/summary',
        write: false,
        run: async (c) => (await c.get(`${P}/summary`)).status,
      },
      { name: 'GET /units', write: false, run: async (c) => (await c.get('/api/v1/units')).status },
      {
        name: 'GET /properties/export',
        write: false,
        run: async (c) => (await c.get(`${P}/export`)).status,
      },
      {
        name: 'POST /properties',
        write: true,
        run: async (c) => (await c.post(P, property())).status,
      },
      {
        name: 'PATCH /properties/:id',
        write: true,
        run: async (c) => (await c.patch(`${P}/${pid}`, { houseRules: randomUUID() })).status,
      },
      {
        name: 'PATCH /units/:id',
        write: true,
        run: async (c) => (await c.patch(`/api/v1/units/${uid}`, { name: randomUUID() })).status,
      },
      {
        name: 'POST /properties/:id/photos',
        write: true,
        run: async (c) => (await c.post(`${P}/${pid}/photos`, {})).status,
      },
      {
        name: 'POST /properties/import',
        write: true,
        run: async (c) =>
          (await c.postCsv(`${P}/import?dryRun=1`, `${CSV_COLUMNS.join(',')}\n`)).status,
      },
      {
        name: 'GET /properties/:id/history',
        write: true,
        run: async (c) => (await c.get(`${P}/${pid}/history`)).status,
      },
    ];
    for (const role of ROLES) {
      for (const r of routes) {
        const allowed = can(role, r.write ? 'properties.write' : 'properties.read');
        it(`${role} ${allowed ? 'may' : 'may not'} ${r.name}`, async () => {
          const status = await r.run(byRole[role]);
          if (allowed) expect(status).toBeLessThan(300);
          else expect(status).toBe(403);
        });
      }
    }

    it('another workspace cannot read or change these records (404, not 403)', async () => {
      const outsider = await new Client(h).signUp();
      await outsider.createWorkspace('Outsider Stays');
      expect((await outsider.get(`${P}/${pid}`)).status).toBe(404);
      expect((await outsider.patch(`${P}/${pid}`, { name: 'Hacked' })).status).toBe(404);
      expect((await outsider.post(`${P}/${pid}/archive`)).status).toBe(404);
      expect((await outsider.post(`${P}/${pid}/units`, { units: [unit('Z-1')] })).status).toBe(404);
      expect((await outsider.patch(`/api/v1/units/${uid}`, { name: 'Hacked' })).status).toBe(404);
      expect((await outsider.post(`${P}/${pid}/photos`, {})).status).toBe(404);
      expect((await outsider.get(`${P}/${pid}/history`)).status).toBe(404);
      const list = await outsider.get(`${P}?status=all`);
      expect(list.body.total).toBe(0);
      expect((await outsider.get('/api/v1/units?status=all')).body.total).toBe(0);
      // Naming the other workspace explicitly is refused.
      outsider.tenantHeader = tenantId;
      expect((await outsider.get(`${P}/${pid}`)).status).toBe(403);
      // The record is unchanged.
      expect((await owner.get(`${P}/${pid}`)).body.name).not.toBe('Hacked');
    });

    it('unauthenticated requests are rejected', async () => {
      const anon = new Client(h);
      expect((await anon.get(P)).status).toBe(401);
      expect((await anon.get(`${P}/import/template`)).status).toBe(401);
    });
  });
});
