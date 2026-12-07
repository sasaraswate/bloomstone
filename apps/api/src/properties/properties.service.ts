import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { ApiError } from '../common/errors/api-error.js';
import { planLimitError } from '../common/errors/all-exceptions.filter.js';
import { recordAudit } from '../db/audit.js';
import type { DatabaseHandle, Transaction } from '../db/client.js';
import { DATABASE } from '../db/database.module.js';
import {
  amenityIdsByKey,
  createUnitDefaults,
  ensureAmenityCatalogue,
} from '../db/inventory-defaults.js';
import {
  amenities,
  auditLogs,
  bookings,
  photos,
  pricingProfiles,
  properties,
  propertyAmenities,
  ratePlans,
  tenants,
  unitAmenities,
  units,
  users,
} from '../db/schema/index.js';
import { AMENITY_SEED, PROPERTY_SEED } from '../db/seed-data.js';
import { withTenant } from '../db/tenant-context.js';
import type { Actor } from '../tenancy/tenancy.service.js';
import {
  inventoryToCsv,
  planImport,
  type ExportProperty,
  type ImportIssue,
  type PlannedProperty,
  type PropertyImport,
} from './inventory-csv.js';
import {
  RATES_MSG,
  ratesInOrder,
  type CreatePhotoInput,
  type CreatePropertyInput,
  type CreateUnitInput,
  type ListPropertiesQuery,
  type ListUnitsQuery,
  type UpdatePropertyInput,
  type UpdateUnitInput,
} from './schemas.js';

type Property = typeof properties.$inferSelect;
type Unit = typeof units.$inferSelect;

export const MAX_PHOTOS_PER_PROPERTY = 50;
/** Bookings that still hold a unit: archiving is refused while any of these is upcoming. */
const LIVE_BOOKING = ['inquiry', 'pending', 'confirmed', 'checked_in'] as const;

function pgCode(e: unknown): string | undefined {
  const c = (e as { cause?: { code?: unknown } })?.cause?.code ?? (e as { code?: unknown })?.code;
  return typeof c === 'string' ? c : undefined;
}
function pgConstraint(e: unknown): string | undefined {
  const c =
    (e as { cause?: { constraint?: unknown } })?.cause?.constraint ??
    (e as { constraint?: unknown })?.constraint;
  return typeof c === 'string' ? c : undefined;
}

/** Translate constraint violations into stable API errors. */
function mapDbError(e: unknown): never {
  const code = pgCode(e);
  const constraint = pgConstraint(e);
  if (code === '23505' && constraint === 'properties_tenant_code_key') {
    throw new ApiError('CONFLICT', 'Another property already uses this code', { field: 'code' });
  }
  if (code === '23505' && constraint === 'units_property_code_key') {
    throw new ApiError('CONFLICT', 'Another unit in this property already uses this code', {
      field: 'code',
    });
  }
  if (code === '23514') {
    throw new ApiError('VALIDATION_FAILED', 'The values break a business rule', { constraint });
  }
  throw e;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Only the fields that changed, for compact audit entries. */
function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(after)) {
    if (v === undefined) continue;
    if (JSON.stringify(before[k]) !== JSON.stringify(v)) {
      b[k] = before[k];
      a[k] = v;
    }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}

const hhmm = (t: string) => t.slice(0, 5);
const propertyView = (p: Property) => ({
  ...p,
  checkInTime: hhmm(p.checkInTime),
  checkOutTime: hhmm(p.checkOutTime),
});

@Injectable()
export class PropertiesService {
  constructor(@Inject(DATABASE) private readonly handle: DatabaseHandle | null) {}

  private get db() {
    if (!this.handle) throw new ApiError('SERVICE_UNAVAILABLE', 'Database is not configured');
    return this.handle.db;
  }

  private run<T>(actor: Actor, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant(this.db, actor, (tx) => fn(tx)).catch(mapDbError);
  }

  // ------------------------------------------------------------------ reading

  /** Counts for the dashboard. */
  summary(actor: Actor) {
    return this.run(actor, async (tx) => {
      const [row] = await tx
        .execute<{
          properties_active: number;
          properties_archived: number;
          units_active: number;
          units_inactive: number;
          units_archived: number;
          bedrooms: number;
          max_guests: number;
        }>(
          sql`
        select
          (select count(*)::int from properties where tenant_id = ${actor.tenantId} and status = 'active') as properties_active,
          (select count(*)::int from properties where tenant_id = ${actor.tenantId} and status = 'archived') as properties_archived,
          (select count(*)::int from units u join properties p on p.tenant_id = u.tenant_id and p.id = u.property_id
             where u.tenant_id = ${actor.tenantId} and u.status = 'active' and p.status = 'active') as units_active,
          (select count(*)::int from units where tenant_id = ${actor.tenantId} and status = 'inactive') as units_inactive,
          (select count(*)::int from units where tenant_id = ${actor.tenantId} and status = 'archived') as units_archived,
          (select coalesce(sum(bedrooms), 0)::int from units where tenant_id = ${actor.tenantId} and status = 'active') as bedrooms,
          (select coalesce(sum(max_guests), 0)::int from units where tenant_id = ${actor.tenantId} and status = 'active') as max_guests
      `,
        )
        .then((r) => r.rows);
      const byType = await tx
        .select({ unitType: units.unitType, count: count() })
        .from(units)
        .where(and(eq(units.tenantId, actor.tenantId), eq(units.status, 'active')))
        .groupBy(units.unitType)
        .orderBy(asc(units.unitType));
      return {
        properties: { active: row!.properties_active, archived: row!.properties_archived },
        units: {
          active: row!.units_active,
          inactive: row!.units_inactive,
          archived: row!.units_archived,
          bedrooms: row!.bedrooms,
          maxGuests: row!.max_guests,
          byType,
        },
      };
    });
  }

  listProperties(actor: Actor, q: ListPropertiesQuery) {
    return this.run(actor, async (tx) => {
      const where: SQL[] = [eq(properties.tenantId, actor.tenantId)];
      if (q.status !== 'all') where.push(eq(properties.status, q.status));
      if (q.city) where.push(ilike(properties.city, escapeLike(q.city)));
      if (q.q) {
        const like = `%${escapeLike(q.q)}%`;
        where.push(
          or(
            ilike(properties.name, like),
            ilike(properties.code, like),
            ilike(properties.city, like),
            ilike(properties.state, like),
          )!,
        );
      }
      const cond = and(...where);
      const [{ total }] = (await tx.select({ total: count() }).from(properties).where(cond)) as [
        { total: number },
      ];
      const rows = await tx
        .select({
          property: properties,
          unitCount: sql<number>`(select count(*)::int from units u where u.tenant_id = properties.tenant_id and u.property_id = properties.id and u.status <> 'archived')`,
          photoCount: sql<number>`(select count(*)::int from photos ph where ph.tenant_id = properties.tenant_id and ph.property_id = properties.id)`,
        })
        .from(properties)
        .where(cond)
        .orderBy(asc(properties.name), asc(properties.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize);
      const cities = await tx
        .selectDistinct({ city: properties.city })
        .from(properties)
        .where(eq(properties.tenantId, actor.tenantId))
        .orderBy(asc(properties.city));
      return {
        items: rows.map((r) => ({
          ...propertyView(r.property),
          unitCount: r.unitCount,
          photoCount: r.photoCount,
        })),
        total,
        page: q.page,
        pageSize: q.pageSize,
        cities: cities.map((c) => c.city),
      };
    });
  }

  listUnits(actor: Actor, q: ListUnitsQuery) {
    return this.run(actor, async (tx) => {
      const where: SQL[] = [eq(units.tenantId, actor.tenantId)];
      if (q.status === 'current') where.push(ne(units.status, 'archived'));
      else if (q.status !== 'all') where.push(eq(units.status, q.status));
      if (q.propertyId) where.push(eq(units.propertyId, q.propertyId));
      if (q.unitType) where.push(eq(units.unitType, q.unitType));
      if (q.q) {
        const like = `%${escapeLike(q.q)}%`;
        where.push(or(ilike(units.name, like), ilike(units.code, like))!);
      }
      const cond = and(...where);
      const [{ total }] = (await tx.select({ total: count() }).from(units).where(cond)) as [
        { total: number },
      ];
      const rows = await tx
        .select({
          unit: units,
          propertyName: properties.name,
          propertyCode: properties.code,
          currency: properties.currency,
        })
        .from(units)
        .innerJoin(
          properties,
          and(eq(properties.tenantId, units.tenantId), eq(properties.id, units.propertyId)),
        )
        .where(cond)
        .orderBy(asc(properties.name), asc(units.code))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize);
      return {
        items: rows.map((r) => ({
          ...r.unit,
          propertyName: r.propertyName,
          propertyCode: r.propertyCode,
          currency: r.currency,
        })),
        total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  getProperty(actor: Actor, id: string) {
    return this.run(actor, (tx) => this.loadDetail(tx, actor.tenantId, id));
  }

  private async loadDetail(tx: Transaction, tenantId: string, id: string) {
    const property = await this.findProperty(tx, tenantId, id);
    const propertyAmenityRows = await tx
      .select({ key: amenities.key })
      .from(propertyAmenities)
      .innerJoin(
        amenities,
        and(
          eq(amenities.tenantId, propertyAmenities.tenantId),
          eq(amenities.id, propertyAmenities.amenityId),
        ),
      )
      .where(and(eq(propertyAmenities.tenantId, tenantId), eq(propertyAmenities.propertyId, id)))
      .orderBy(asc(amenities.key));
    const unitRows = await tx
      .select()
      .from(units)
      .where(and(eq(units.tenantId, tenantId), eq(units.propertyId, id)))
      .orderBy(asc(units.code));
    const unitAmenityRows = unitRows.length
      ? await tx
          .select({ unitId: unitAmenities.unitId, key: amenities.key })
          .from(unitAmenities)
          .innerJoin(
            amenities,
            and(
              eq(amenities.tenantId, unitAmenities.tenantId),
              eq(amenities.id, unitAmenities.amenityId),
            ),
          )
          .where(
            and(
              eq(unitAmenities.tenantId, tenantId),
              inArray(
                unitAmenities.unitId,
                unitRows.map((u) => u.id),
              ),
            ),
          )
          .orderBy(asc(amenities.key))
      : [];
    const photoRows = await tx
      .select()
      .from(photos)
      .where(and(eq(photos.tenantId, tenantId), eq(photos.propertyId, id)))
      .orderBy(asc(photos.sortOrder), asc(photos.createdAt));
    return {
      ...propertyView(property),
      amenityKeys: propertyAmenityRows.map((a) => a.key),
      units: unitRows.map((u) => ({
        ...u,
        amenityKeys: unitAmenityRows.filter((a) => a.unitId === u.id).map((a) => a.key),
      })),
      photos: photoRows.map((p) => ({ ...p, placeholder: p.storageKey === null })),
    };
  }

  /** Audit trail of a property, its units and photos. */
  history(actor: Actor, id: string, limit = 100) {
    return this.run(actor, async (tx) => {
      await this.findProperty(tx, actor.tenantId, id);
      const rows = await tx
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          before: auditLogs.before,
          after: auditLogs.after,
          createdAt: auditLogs.createdAt,
          actorName: users.displayName,
        })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.actorUserId))
        .where(
          and(
            eq(auditLogs.tenantId, actor.tenantId),
            or(
              and(eq(auditLogs.entityType, 'property'), eq(auditLogs.entityId, id)),
              sql`${auditLogs.after}->>'propertyId' = ${id}`,
              sql`${auditLogs.before}->>'propertyId' = ${id}`,
            ),
          ),
        )
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(limit);
      return { items: rows };
    });
  }

  amenityCatalogue(actor: Actor) {
    return this.run(actor, async (tx) => {
      const rows = await tx
        .select({ key: amenities.key, label: amenities.label, category: amenities.category })
        .from(amenities)
        .where(eq(amenities.tenantId, actor.tenantId))
        .orderBy(asc(amenities.category), asc(amenities.label));
      // A new workspace gets the default catalogue the first time it saves inventory.
      return { items: rows.length ? rows : AMENITY_SEED.map((a) => ({ ...a })) };
    });
  }

  createAmenity(actor: Actor, input: { label: string; category: string }) {
    return this.run(actor, async (tx) => {
      await ensureAmenityCatalogue(tx, actor.tenantId);
      const key = input.label
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40);
      if (!key) throw new ApiError('VALIDATION_FAILED', 'Use letters or digits in the name');
      const [row] = await tx
        .insert(amenities)
        .values({ tenantId: actor.tenantId, key, label: input.label, category: input.category })
        .onConflictDoNothing()
        .returning();
      if (!row) throw new ApiError('CONFLICT', 'This amenity already exists', { key });
      await recordAudit(tx, actor, {
        action: 'amenity.created',
        entityType: 'amenity',
        entityId: row.id,
        after: { key, label: input.label, category: input.category },
      });
      return { key: row.key, label: row.label, category: row.category };
    });
  }

  // ------------------------------------------------------------------ properties

  createProperty(actor: Actor, input: CreatePropertyInput, opts: { isDemo?: boolean } = {}) {
    return this.run(actor, async (tx) => {
      const id = await this.insertProperty(tx, actor, input, opts.isDemo ?? false);
      return this.loadDetail(tx, actor.tenantId, id);
    });
  }

  private async insertProperty(
    tx: Transaction,
    actor: Actor,
    input: CreatePropertyInput,
    isDemo: boolean,
  ): Promise<string> {
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, actor.tenantId));
    const { units: unitInputs, amenityKeys, ...fields } = input;
    const values = {
      ...fields,
      tenantId: actor.tenantId,
      code: fields.code ?? (await this.generatePropertyCode(tx, actor.tenantId, fields.name)),
      countryCode: fields.countryCode ?? tenant!.countryCode,
      currency: fields.currency ?? tenant!.defaultCurrency,
      timeZone: fields.timeZone ?? tenant!.defaultTimeZone,
      isDemo,
    };
    await ensureAmenityCatalogue(tx, actor.tenantId);
    const amenityIds = await this.resolveAmenities(tx, actor.tenantId, amenityKeys, 'amenityKeys');
    const [property] = await tx.insert(properties).values(values).returning();
    await this.setPropertyAmenities(tx, actor.tenantId, property!.id, amenityIds);
    await recordAudit(tx, actor, {
      action: 'property.created',
      entityType: 'property',
      entityId: property!.id,
      after: { ...propertyView(property!), amenityKeys },
    });
    if (unitInputs.length) await this.insertUnits(tx, actor, property!, unitInputs, isDemo);
    return property!.id;
  }

  updateProperty(actor: Actor, id: string, input: UpdatePropertyInput) {
    return this.run(actor, async (tx) => {
      const current = await this.findProperty(tx, actor.tenantId, id, true);
      if (current.status === 'archived') {
        throw new ApiError('CONFLICT', 'Restore the property before editing it');
      }
      await this.applyPropertyUpdate(tx, actor, current, input);
      return this.loadDetail(tx, actor.tenantId, id);
    });
  }

  private async applyPropertyUpdate(
    tx: Transaction,
    actor: Actor,
    current: Property,
    input: UpdatePropertyInput,
  ) {
    const { amenityKeys, ...fields } = input;
    const change = diff(propertyView(current) as Record<string, unknown>, fields);
    if (fields.currency && fields.currency !== current.currency) {
      await this.assertCurrencyChangeable(tx, actor.tenantId, current.id);
    }
    let amenityChange: { before: string[]; after: string[] } | null = null;
    if (amenityKeys) {
      await ensureAmenityCatalogue(tx, actor.tenantId);
      const before = await this.propertyAmenityKeys(tx, actor.tenantId, current.id);
      const sortedAfter = [...amenityKeys].sort();
      if (JSON.stringify(before) !== JSON.stringify(sortedAfter)) {
        const ids = await this.resolveAmenities(tx, actor.tenantId, amenityKeys, 'amenityKeys');
        await tx
          .delete(propertyAmenities)
          .where(
            and(
              eq(propertyAmenities.tenantId, actor.tenantId),
              eq(propertyAmenities.propertyId, current.id),
            ),
          );
        await this.setPropertyAmenities(tx, actor.tenantId, current.id, ids);
        amenityChange = { before, after: sortedAfter };
      }
    }
    if (!change.changed && !amenityChange) return false;
    if (change.changed) {
      await tx
        .update(properties)
        .set(change.after as Partial<Property>)
        .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.id, current.id)));
      if (change.after.currency) {
        // Keep the unit pricing set-up in the property's currency.
        const unitIds = tx
          .select({ id: units.id })
          .from(units)
          .where(and(eq(units.tenantId, actor.tenantId), eq(units.propertyId, current.id)));
        const currency = change.after.currency as string;
        await tx
          .update(ratePlans)
          .set({ currency })
          .where(and(eq(ratePlans.tenantId, actor.tenantId), inArray(ratePlans.unitId, unitIds)));
        await tx
          .update(pricingProfiles)
          .set({ currency })
          .where(
            and(
              eq(pricingProfiles.tenantId, actor.tenantId),
              inArray(pricingProfiles.unitId, unitIds),
            ),
          );
      }
    }
    await recordAudit(tx, actor, {
      action: 'property.updated',
      entityType: 'property',
      entityId: current.id,
      before: { ...change.before, ...(amenityChange && { amenityKeys: amenityChange.before }) },
      after: { ...change.after, ...(amenityChange && { amenityKeys: amenityChange.after }) },
    });
    return true;
  }

  /** Archive a property and its units. Refused while bookings are upcoming. */
  archiveProperty(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const current = await this.findProperty(tx, actor.tenantId, id, true);
      if (current.status === 'archived') return this.loadDetail(tx, actor.tenantId, id);
      const live = await this.liveBookings(tx, actor.tenantId, { propertyId: id });
      if (live > 0) {
        throw new ApiError(
          'CONFLICT',
          `This property has ${live} upcoming or current booking(s); cancel or move them first`,
          { upcomingBookings: live },
        );
      }
      await tx
        .update(properties)
        .set({ status: 'archived', archivedAt: sql`now()` })
        .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.id, id)));
      // now() is the transaction start time, so restore can find exactly these units.
      const archivedUnits = await tx
        .update(units)
        .set({ status: 'archived', archivedAt: sql`now()` })
        .where(
          and(
            eq(units.tenantId, actor.tenantId),
            eq(units.propertyId, id),
            ne(units.status, 'archived'),
          ),
        )
        .returning({ id: units.id, code: units.code });
      await recordAudit(tx, actor, {
        action: 'property.archived',
        entityType: 'property',
        entityId: id,
        before: { status: current.status },
        after: { status: 'archived', unitsArchived: archivedUnits.map((u) => u.code) },
      });
      return this.loadDetail(tx, actor.tenantId, id);
    });
  }

  /** Restore a property and the units that were archived together with it. */
  restoreProperty(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const current = await this.findProperty(tx, actor.tenantId, id, true);
      if (current.status !== 'archived') return this.loadDetail(tx, actor.tenantId, id);
      const restoredUnits = await tx
        .update(units)
        .set({ status: 'active', archivedAt: null })
        .where(
          and(
            eq(units.tenantId, actor.tenantId),
            eq(units.propertyId, id),
            eq(units.status, 'archived'),
            // Compared in SQL: timestamps keep microseconds that a JS Date would drop.
            sql`${units.archivedAt} = (select p.archived_at from properties p where p.tenant_id = ${actor.tenantId} and p.id = ${id})`,
          ),
        )
        .returning({ code: units.code });
      await tx
        .update(properties)
        .set({ status: 'active', archivedAt: null })
        .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.id, id)));
      await recordAudit(tx, actor, {
        action: 'property.restored',
        entityType: 'property',
        entityId: id,
        before: { status: 'archived' },
        after: { status: 'active', unitsRestored: restoredUnits.map((u) => u.code) },
      });
      return this.loadDetail(tx, actor.tenantId, id);
    });
  }

  // ------------------------------------------------------------------ units

  createUnits(actor: Actor, propertyId: string, inputs: CreateUnitInput[]) {
    return this.run(actor, async (tx) => {
      const property = await this.findProperty(tx, actor.tenantId, propertyId, true);
      if (property.status === 'archived') {
        throw new ApiError('CONFLICT', 'Restore the property before adding units');
      }
      await ensureAmenityCatalogue(tx, actor.tenantId);
      const created = await this.insertUnits(tx, actor, property, inputs, false);
      return { items: created };
    });
  }

  private async insertUnits(
    tx: Transaction,
    actor: Actor,
    property: Property,
    inputs: CreateUnitInput[],
    isDemo: boolean,
  ) {
    const codes = inputs.map((u) => u.code);
    const dup = codes.find((c, i) => codes.indexOf(c) !== i);
    if (dup) {
      throw new ApiError('VALIDATION_FAILED', 'Unit codes must be unique', [
        { path: 'units', message: `${dup} is used more than once` },
      ]);
    }
    const resolved: string[][] = [];
    for (const [i, u] of inputs.entries()) {
      resolved.push(
        await this.resolveAmenities(tx, actor.tenantId, u.amenityKeys, `units.${i}.amenityKeys`),
      );
    }
    const rows = await tx
      .insert(units)
      .values(
        inputs.map(({ amenityKeys: _a, ...u }) => ({
          ...u,
          tenantId: actor.tenantId,
          propertyId: property.id,
          isDemo,
        })),
      )
      .returning();
    const byCode = new Map(rows.map((r) => [r.code, r]));
    const links = inputs.flatMap((u, i) =>
      resolved[i]!.map((amenityId) => ({
        tenantId: actor.tenantId,
        unitId: byCode.get(u.code)!.id,
        amenityId,
      })),
    );
    if (links.length) await tx.insert(unitAmenities).values(links);
    await createUnitDefaults(
      tx,
      actor.tenantId,
      property.currency,
      rows.map((r) => r.id),
    );
    for (const [i, u] of inputs.entries()) {
      const row = byCode.get(u.code)!;
      await recordAudit(tx, actor, {
        action: 'unit.created',
        entityType: 'unit',
        entityId: row.id,
        after: { ...row, amenityKeys: inputs[i]!.amenityKeys },
      });
    }
    return inputs.map((u) => ({ ...byCode.get(u.code)!, amenityKeys: u.amenityKeys }));
  }

  updateUnit(actor: Actor, id: string, input: UpdateUnitInput) {
    return this.run(actor, async (tx) => {
      const current = await this.findUnit(tx, actor.tenantId, id, true);
      if (current.status === 'archived') {
        throw new ApiError('CONFLICT', 'Restore the unit before editing it');
      }
      await this.applyUnitUpdate(tx, actor, current, input);
      return this.unitDetail(tx, actor.tenantId, id);
    });
  }

  private async applyUnitUpdate(
    tx: Transaction,
    actor: Actor,
    current: Unit,
    input: UpdateUnitInput,
  ) {
    const { amenityKeys, ...fields } = input;
    const merged = { ...current, ...fields };
    if (!ratesInOrder(merged)) {
      throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
        { path: RATES_MSG.path.join('.'), message: RATES_MSG.message },
      ]);
    }
    const change = diff(current as Record<string, unknown>, fields);
    let amenityChange: { before: string[]; after: string[] } | null = null;
    if (amenityKeys) {
      await ensureAmenityCatalogue(tx, actor.tenantId);
      const before = await this.unitAmenityKeys(tx, actor.tenantId, current.id);
      const sortedAfter = [...amenityKeys].sort();
      if (JSON.stringify(before) !== JSON.stringify(sortedAfter)) {
        const ids = await this.resolveAmenities(tx, actor.tenantId, amenityKeys, 'amenityKeys');
        await tx
          .delete(unitAmenities)
          .where(
            and(eq(unitAmenities.tenantId, actor.tenantId), eq(unitAmenities.unitId, current.id)),
          );
        if (ids.length) {
          await tx
            .insert(unitAmenities)
            .values(
              ids.map((amenityId) => ({ tenantId: actor.tenantId, unitId: current.id, amenityId })),
            );
        }
        amenityChange = { before, after: sortedAfter };
      }
    }
    if (!change.changed && !amenityChange) return false;
    if (change.changed) {
      await tx
        .update(units)
        .set(change.after as Partial<Unit>)
        .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, current.id)));
    }
    await recordAudit(tx, actor, {
      action: 'unit.updated',
      entityType: 'unit',
      entityId: current.id,
      before: {
        propertyId: current.propertyId,
        ...change.before,
        ...(amenityChange && { amenityKeys: amenityChange.before }),
      },
      after: {
        propertyId: current.propertyId,
        code: current.code,
        ...change.after,
        ...(amenityChange && { amenityKeys: amenityChange.after }),
      },
    });
    return true;
  }

  archiveUnit(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const current = await this.findUnit(tx, actor.tenantId, id, true);
      if (current.status === 'archived') return this.unitDetail(tx, actor.tenantId, id);
      const live = await this.liveBookings(tx, actor.tenantId, { unitId: id });
      if (live > 0) {
        throw new ApiError(
          'CONFLICT',
          `This unit has ${live} upcoming or current booking(s); cancel or move them first`,
          { upcomingBookings: live },
        );
      }
      await tx
        .update(units)
        .set({ status: 'archived', archivedAt: sql`now()` })
        .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, id)));
      await recordAudit(tx, actor, {
        action: 'unit.archived',
        entityType: 'unit',
        entityId: id,
        before: { propertyId: current.propertyId, code: current.code, status: current.status },
        after: { propertyId: current.propertyId, code: current.code, status: 'archived' },
      });
      return this.unitDetail(tx, actor.tenantId, id);
    });
  }

  restoreUnit(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const current = await this.findUnit(tx, actor.tenantId, id, true);
      if (current.status !== 'archived') return this.unitDetail(tx, actor.tenantId, id);
      const property = await this.findProperty(tx, actor.tenantId, current.propertyId);
      if (property.status === 'archived') {
        throw new ApiError('CONFLICT', 'Restore the property first');
      }
      await tx
        .update(units)
        .set({ status: 'active', archivedAt: null })
        .where(and(eq(units.tenantId, actor.tenantId), eq(units.id, id)));
      await recordAudit(tx, actor, {
        action: 'unit.restored',
        entityType: 'unit',
        entityId: id,
        before: { propertyId: current.propertyId, code: current.code, status: 'archived' },
        after: { propertyId: current.propertyId, code: current.code, status: 'active' },
      });
      return this.unitDetail(tx, actor.tenantId, id);
    });
  }

  private async unitDetail(tx: Transaction, tenantId: string, id: string) {
    const unit = await this.findUnit(tx, tenantId, id);
    return { ...unit, amenityKeys: await this.unitAmenityKeys(tx, tenantId, id) };
  }

  // ------------------------------------------------------------------ photos

  addPhoto(actor: Actor, propertyId: string, input: CreatePhotoInput) {
    return this.run(actor, async (tx) => {
      await this.findProperty(tx, actor.tenantId, propertyId, true);
      if (input.unitId) {
        const unit = await this.findUnit(tx, actor.tenantId, input.unitId);
        if (unit.propertyId !== propertyId) {
          throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
            { path: 'unitId', message: 'unit belongs to another property' },
          ]);
        }
      }
      const [{ n }] = (await tx
        .select({ n: count() })
        .from(photos)
        .where(and(eq(photos.tenantId, actor.tenantId), eq(photos.propertyId, propertyId)))) as [
        { n: number },
      ];
      if (n >= MAX_PHOTOS_PER_PROPERTY) {
        throw new ApiError('CONFLICT', `At most ${MAX_PHOTOS_PER_PROPERTY} photos per property`);
      }
      // No file storage yet: the row is a placeholder (storage_key null) holding caption and order.
      const [row] = await tx
        .insert(photos)
        .values({
          tenantId: actor.tenantId,
          propertyId,
          unitId: input.unitId ?? null,
          caption: input.caption ?? null,
          sortOrder: input.sortOrder,
          storageKey: null,
        })
        .returning();
      await recordAudit(tx, actor, {
        action: 'photo.added',
        entityType: 'photo',
        entityId: row!.id,
        after: {
          propertyId,
          unitId: row!.unitId,
          caption: row!.caption,
          sortOrder: row!.sortOrder,
        },
      });
      return { ...row!, placeholder: true };
    });
  }

  updatePhoto(actor: Actor, id: string, input: { caption?: string | null; sortOrder?: number }) {
    return this.run(actor, async (tx) => {
      const current = await this.findPhoto(tx, actor.tenantId, id);
      const change = diff(current as Record<string, unknown>, input);
      if (!change.changed) return { ...current, placeholder: current.storageKey === null };
      const [row] = await tx
        .update(photos)
        .set(change.after)
        .where(and(eq(photos.tenantId, actor.tenantId), eq(photos.id, id)))
        .returning();
      await recordAudit(tx, actor, {
        action: 'photo.updated',
        entityType: 'photo',
        entityId: id,
        before: { propertyId: current.propertyId, ...change.before },
        after: { propertyId: current.propertyId, ...change.after },
      });
      return { ...row!, placeholder: row!.storageKey === null };
    });
  }

  /** Photo metadata is removed (the audit entry keeps what it was). */
  removePhoto(actor: Actor, id: string) {
    return this.run(actor, async (tx) => {
      const current = await this.findPhoto(tx, actor.tenantId, id);
      await tx.delete(photos).where(and(eq(photos.tenantId, actor.tenantId), eq(photos.id, id)));
      await recordAudit(tx, actor, {
        action: 'photo.removed',
        entityType: 'photo',
        entityId: id,
        before: {
          propertyId: current.propertyId,
          unitId: current.unitId,
          caption: current.caption,
          storageKey: current.storageKey,
        },
      });
    });
  }

  // ------------------------------------------------------------------ sample, import, export

  /**
   * Guided setup option: copy the sample inventory (seed data, marked as demo) into this
   * workspace. Properties whose code already exists are skipped, never overwritten.
   */
  loadSample(actor: Actor) {
    return this.run(actor, async (tx) => {
      const existing = await tx
        .select({ code: properties.code })
        .from(properties)
        .where(
          and(
            eq(properties.tenantId, actor.tenantId),
            inArray(
              properties.code,
              PROPERTY_SEED.map((p) => p.code),
            ),
          ),
        );
      const skip = new Set(existing.map((e) => e.code));
      const created: string[] = [];
      for (const p of PROPERTY_SEED) {
        if (skip.has(p.code)) continue;
        const { units: unitSeeds, amenities: amenityKeys, unitAmenities: unitKeys, ...rest } = p;
        await this.insertProperty(
          tx,
          actor,
          {
            ...rest,
            checkInTime: '14:00',
            checkOutTime: '11:00',
            amenityKeys: [...amenityKeys],
            units: unitSeeds.map((u) => ({
              ...u,
              status: 'active' as const,
              amenityKeys: [...unitKeys],
            })),
          },
          true,
        );
        created.push(p.code);
      }
      return { created, skipped: [...skip] };
    });
  }

  /** CSV template: the header plus the sample inventory as example rows. */
  csvTemplate(): string {
    return inventoryToCsv(
      PROPERTY_SEED.map((p) => ({
        code: p.code,
        name: p.name,
        addressLine1: null,
        addressLine2: null,
        city: p.city,
        state: p.state,
        countryCode: p.countryCode,
        postalCode: null,
        latitude: null,
        longitude: null,
        timeZone: p.timeZone,
        currency: p.currency,
        checkInTime: '14:00',
        checkOutTime: '11:00',
        description: p.description,
        houseRules: null,
        amenityKeys: [...p.amenities],
        units: p.units.map((u) => ({ ...u, status: 'active', amenityKeys: [...p.unitAmenities] })),
      })),
    );
  }

  exportCsv(actor: Actor) {
    return this.run(actor, async (tx) => {
      const props = await tx
        .select()
        .from(properties)
        .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.status, 'active')))
        .orderBy(asc(properties.code));
      const list: ExportProperty[] = [];
      for (const p of props) {
        const d = await this.loadDetail(tx, actor.tenantId, p.id);
        list.push({
          ...d,
          units: d.units
            .filter((u) => u.status !== 'archived')
            .map((u) => ({ ...u, amenityKeys: u.amenityKeys })),
        });
      }
      return inventoryToCsv(list);
    });
  }

  /**
   * Import (or dry-run) an inventory CSV. All rows are validated first; nothing is written
   * unless the whole file is valid, and the import is one transaction.
   */
  async importCsv(actor: Actor, text: string, dryRun: boolean) {
    const plan = planImport(text);
    if (!plan.ok) return { ok: false as const, dryRun, issues: plan.issues };
    try {
      return await this.run(actor, async (tx) => {
        await ensureAmenityCatalogue(tx, actor.tenantId);
        const issues: ImportIssue[] = [];
        const summary = {
          propertiesCreated: 0,
          propertiesUpdated: 0,
          propertiesUnchanged: 0,
          unitsCreated: 0,
          unitsUpdated: 0,
          unitsUnchanged: 0,
        };
        for (const p of plan.properties) {
          await this.importProperty(tx, actor, p, issues, summary);
        }
        if (issues.length) throw new ImportRejected(issues);
        if (dryRun) throw new DryRunDone(summary);
        await recordAudit(tx, actor, {
          action: 'inventory.imported',
          entityType: 'tenant',
          entityId: actor.tenantId,
          after: { rows: plan.rows, ...summary },
        });
        return { ok: true as const, dryRun, rows: plan.rows, summary };
      });
    } catch (e) {
      if (e instanceof DryRunDone) {
        return { ok: true as const, dryRun, rows: plan.rows, summary: e.summary };
      }
      if (e instanceof ImportRejected) return { ok: false as const, dryRun, issues: e.issues };
      if (e instanceof ApiError && e.code === 'CONFLICT') {
        return { ok: false as const, dryRun, issues: [{ row: 0, message: e.message }] };
      }
      const limit = planLimitError(e);
      if (limit) return { ok: false as const, dryRun, issues: [{ row: 0, message: limit }] };
      throw e;
    }
  }

  private async importProperty(
    tx: Transaction,
    actor: Actor,
    p: PlannedProperty,
    issues: ImportIssue[],
    summary: Record<string, number>,
  ) {
    const { amenityKeys, ...fields } = p.input as PropertyImport;
    const unknown = (
      await amenityIdsByKey(tx, actor.tenantId, [
        ...amenityKeys,
        ...p.units.flatMap((u) => u.input.amenityKeys),
      ])
    ).unknown;
    if (unknown.length) {
      issues.push({
        row: p.row,
        column: 'property_amenities',
        message: `Unknown amenity: ${unknown.join(', ')}. Add it to the amenity list first.`,
      });
      return;
    }
    let [existing] = await tx
      .select()
      .from(properties)
      .where(and(eq(properties.tenantId, actor.tenantId), eq(properties.code, fields.code)))
      .for('update');
    if (!existing) {
      const id = await this.insertProperty(tx, actor, { ...p.input, units: [] }, false);
      [existing] = await tx.select().from(properties).where(eq(properties.id, id));
      summary.propertiesCreated! += 1;
    } else {
      if (existing.status === 'archived') {
        issues.push({
          row: p.row,
          column: 'property_code',
          message: `${fields.code} is archived; restore it before importing`,
        });
        return;
      }
      if (fields.currency !== existing.currency) {
        const live = await this.countBookings(tx, actor.tenantId, existing.id);
        if (live > 0) {
          issues.push({
            row: p.row,
            column: 'currency',
            message: 'The currency cannot change once the property has bookings',
          });
          return;
        }
      }
      const changed = await this.applyPropertyUpdate(tx, actor, existing, {
        ...fields,
        amenityKeys,
      });
      summary[changed ? 'propertiesUpdated' : 'propertiesUnchanged']! += 1;
      [existing] = await tx.select().from(properties).where(eq(properties.id, existing.id));
    }

    const existingUnits = await tx
      .select()
      .from(units)
      .where(and(eq(units.tenantId, actor.tenantId), eq(units.propertyId, existing!.id)))
      .for('update');
    const toCreate: CreateUnitInput[] = [];
    for (const u of p.units) {
      const match = existingUnits.find((x) => x.code === u.input.code);
      if (!match) {
        toCreate.push(u.input);
        continue;
      }
      if (match.status === 'archived') {
        issues.push({
          row: u.row,
          column: 'unit_code',
          message: `${u.input.code} is archived; restore it before importing`,
        });
        continue;
      }
      const { code: _c, ...unitFields } = u.input;
      const changed = await this.applyUnitUpdate(tx, actor, match, unitFields);
      summary[changed ? 'unitsUpdated' : 'unitsUnchanged']! += 1;
    }
    if (toCreate.length) {
      await this.insertUnits(tx, actor, existing!, toCreate, false);
      summary.unitsCreated! += toCreate.length;
    }
  }

  // ------------------------------------------------------------------ helpers

  private async findProperty(tx: Transaction, tenantId: string, id: string, lock = false) {
    const q = tx
      .select()
      .from(properties)
      .where(and(eq(properties.tenantId, tenantId), eq(properties.id, id)));
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new ApiError('NOT_FOUND', 'Property not found');
    return row;
  }

  private async findUnit(tx: Transaction, tenantId: string, id: string, lock = false) {
    const q = tx
      .select()
      .from(units)
      .where(and(eq(units.tenantId, tenantId), eq(units.id, id)));
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new ApiError('NOT_FOUND', 'Unit not found');
    return row;
  }

  private async findPhoto(tx: Transaction, tenantId: string, id: string) {
    const [row] = await tx
      .select()
      .from(photos)
      .where(and(eq(photos.tenantId, tenantId), eq(photos.id, id)));
    if (!row) throw new ApiError('NOT_FOUND', 'Photo not found');
    return row;
  }

  private async resolveAmenities(
    tx: Transaction,
    tenantId: string,
    keys: readonly string[],
    path: string,
  ) {
    const { ids, unknown } = await amenityIdsByKey(tx, tenantId, keys);
    if (unknown.length) {
      throw new ApiError('VALIDATION_FAILED', 'Request validation failed', [
        { path, message: `unknown amenity: ${unknown.join(', ')}` },
      ]);
    }
    return ids;
  }

  private async setPropertyAmenities(
    tx: Transaction,
    tenantId: string,
    propertyId: string,
    amenityIds: string[],
  ) {
    if (amenityIds.length === 0) return;
    await tx
      .insert(propertyAmenities)
      .values(amenityIds.map((amenityId) => ({ tenantId, propertyId, amenityId })));
  }

  private async propertyAmenityKeys(tx: Transaction, tenantId: string, propertyId: string) {
    const rows = await tx
      .select({ key: amenities.key })
      .from(propertyAmenities)
      .innerJoin(
        amenities,
        and(
          eq(amenities.tenantId, propertyAmenities.tenantId),
          eq(amenities.id, propertyAmenities.amenityId),
        ),
      )
      .where(
        and(eq(propertyAmenities.tenantId, tenantId), eq(propertyAmenities.propertyId, propertyId)),
      )
      .orderBy(asc(amenities.key));
    return rows.map((r) => r.key);
  }

  private async unitAmenityKeys(tx: Transaction, tenantId: string, unitId: string) {
    const rows = await tx
      .select({ key: amenities.key })
      .from(unitAmenities)
      .innerJoin(
        amenities,
        and(
          eq(amenities.tenantId, unitAmenities.tenantId),
          eq(amenities.id, unitAmenities.amenityId),
        ),
      )
      .where(and(eq(unitAmenities.tenantId, tenantId), eq(unitAmenities.unitId, unitId)))
      .orderBy(asc(amenities.key));
    return rows.map((r) => r.key);
  }

  /** Bookings still holding a unit, ending today or later in the property's own time zone. */
  private async liveBookings(
    tx: Transaction,
    tenantId: string,
    by: { propertyId: string } | { unitId: string },
  ) {
    const target =
      'propertyId' in by ? eq(bookings.propertyId, by.propertyId) : eq(bookings.unitId, by.unitId);
    const [{ n }] = (await tx
      .select({ n: count() })
      .from(bookings)
      .innerJoin(
        properties,
        and(eq(properties.tenantId, bookings.tenantId), eq(properties.id, bookings.propertyId)),
      )
      .where(
        and(
          eq(bookings.tenantId, tenantId),
          target,
          inArray(bookings.status, [...LIVE_BOOKING]),
          sql`${bookings.checkOut} >= (now() at time zone ${properties.timeZone})::date`,
        ),
      )) as [{ n: number }];
    return n;
  }

  private async countBookings(tx: Transaction, tenantId: string, propertyId: string) {
    const [{ n }] = (await tx
      .select({ n: count() })
      .from(bookings)
      .where(and(eq(bookings.tenantId, tenantId), eq(bookings.propertyId, propertyId)))) as [
      { n: number },
    ];
    return n;
  }

  private async assertCurrencyChangeable(tx: Transaction, tenantId: string, propertyId: string) {
    if ((await this.countBookings(tx, tenantId, propertyId)) > 0) {
      throw new ApiError('CONFLICT', 'The currency cannot change once the property has bookings', {
        field: 'currency',
      });
    }
  }

  private async generatePropertyCode(tx: Transaction, tenantId: string, name: string) {
    const base =
      name
        .normalize('NFKD')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 24)
        .replace(/-+$/g, '') || 'PROPERTY';
    const taken = new Set(
      (
        await tx
          .select({ code: properties.code })
          .from(properties)
          .where(and(eq(properties.tenantId, tenantId), ilike(properties.code, `${base}%`)))
      ).map((r) => r.code),
    );
    if (!taken.has(base)) return base;
    for (let i = 2; i < 1000; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
    throw new ApiError('CONFLICT', 'Choose a property code');
  }
}

class DryRunDone extends Error {
  constructor(readonly summary: Record<string, number>) {
    super('dry run');
  }
}
class ImportRejected extends Error {
  constructor(readonly issues: ImportIssue[]) {
    super('import rejected');
  }
}
