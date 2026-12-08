import { eq } from 'drizzle-orm';
import type { Database } from '../../src/db/client.js';
import * as s from '../../src/db/schema/index.js';
import { seedPlatform } from '../../src/db/seed.js';

/**
 * Inserts at least one row into EVERY tenant-owned table for `tenantId` (owner role, so RLS
 * does not apply). The all-tables isolation test fails if a tenant table is left empty here,
 * so new tables must be added. Returns ids used by rule tests.
 */
export async function populateTenant(db: Database, tenantId: string, userId: string, tag: string) {
  await db.transaction(async (tx) => seedPlatform(tx));
  const [plan] = await db.select().from(s.plans).where(eq(s.plans.code, 'starter'));
  const one = async <T>(p: Promise<T[]>): Promise<T> => (await p)[0]!;

  const subscription = await one(
    db.insert(s.subscriptions).values({ tenantId, planId: plan!.id }).returning(),
  );
  await db.insert(s.invoices).values({
    tenantId,
    subscriptionId: subscription.id,
    number: `INV-${tag}`,
    currency: 'INR',
    subtotal: '1000.00',
    taxAmount: '180.00',
    total: '1180.00',
  });

  const property = await one(
    db
      .insert(s.properties)
      .values({
        tenantId,
        name: `P ${tag}`,
        code: `P-${tag}`,
        city: 'Dapoli',
        countryCode: 'IN',
        timeZone: 'Asia/Kolkata',
        currency: 'INR',
      })
      .returning(),
  );
  const unit = await one(
    db
      .insert(s.units)
      .values({
        tenantId,
        propertyId: property.id,
        name: 'U1',
        code: 'U1',
        unitType: '1bhk',
        bedrooms: 1,
        bathrooms: '1.0',
        maxGuests: 3,
        baseRate: '3500.00',
        minRate: '2500.00',
        maxRate: '7000.00',
      })
      .returning(),
  );
  const unit2 = await one(
    db
      .insert(s.units)
      .values({
        tenantId,
        propertyId: property.id,
        name: 'U2',
        code: 'U2',
        unitType: '2bhk',
        bedrooms: 2,
        bathrooms: '2.0',
        maxGuests: 5,
        baseRate: '6000.00',
        minRate: '4000.00',
        maxRate: '12000.00',
      })
      .returning(),
  );
  const amenity = await one(
    db.insert(s.amenities).values({ tenantId, key: 'wifi', label: 'Wi-Fi' }).returning(),
  );
  await db
    .insert(s.propertyAmenities)
    .values({ tenantId, propertyId: property.id, amenityId: amenity.id });
  await db.insert(s.unitAmenities).values({ tenantId, unitId: unit.id, amenityId: amenity.id });
  await db
    .insert(s.photos)
    .values({ tenantId, propertyId: property.id, unitId: unit.id, caption: 'placeholder' });
  const ratePlan = await one(
    db
      .insert(s.ratePlans)
      .values({
        tenantId,
        unitId: unit.id,
        code: 'STD',
        name: 'Standard',
        isDefault: true,
        currency: 'INR',
      })
      .returning(),
  );

  const account = await one(
    db
      .insert(s.channelAccounts)
      .values({ tenantId, channelKey: 'mock', displayName: 'Mock' })
      .returning(),
  );
  await db.insert(s.channelCredentials).values({
    tenantId,
    channelAccountId: account.id,
    kind: 'api_key',
    fieldKey: 'apiKey',
    encryptedValue: 'v1.fixture.not-a-real-secret',
  });
  const listing = await one(
    db
      .insert(s.channelListings)
      .values({ tenantId, channelAccountId: account.id, externalListingId: `L-${tag}` })
      .returning(),
  );
  await db
    .insert(s.channelMappings)
    .values({ tenantId, channelListingId: listing.id, unitId: unit.id, ratePlanId: ratePlan.id });
  const feed = await one(
    db
      .insert(s.calendarFeeds)
      .values({
        tenantId,
        unitId: unit.id,
        direction: 'import',
        label: 'Airbnb iCal',
        url: 'https://example.test/feed.ics',
      })
      .returning(),
  );
  const job = await one(
    db
      .insert(s.syncJobs)
      .values({
        tenantId,
        channelAccountId: account.id,
        calendarFeedId: feed.id,
        jobType: 'ical.import',
        idempotencyKey: `job-${tag}`,
      })
      .returning(),
  );
  await db.insert(s.syncLogs).values({ tenantId, syncJobId: job.id, message: 'started' });
  await db
    .insert(s.calendarSyncRuns)
    .values({ tenantId, calendarFeedId: feed.id, syncJobId: job.id });
  await db.insert(s.webhookEvents).values({
    tenantId,
    provider: 'mock',
    eventId: `evt-${tag}`,
    eventType: 'test',
    signatureValid: true,
    payload: {},
  });

  const guest = await one(
    db.insert(s.guests).values({ tenantId, fullName: 'Test Guest' }).returning(),
  );
  const booking = await one(
    db
      .insert(s.bookings)
      .values({
        tenantId,
        reference: `BK-${tag}`,
        propertyId: property.id,
        unitId: unit.id,
        guestId: guest.id,
        ratePlanId: ratePlan.id,
        status: 'confirmed',
        checkIn: '2027-01-10',
        checkOut: '2027-01-13',
        currency: 'INR',
      })
      .returning(),
  );
  await db.insert(s.bookingFinancials).values({
    tenantId,
    bookingId: booking.id,
    currency: 'INR',
    roomRevenue: '9000.00',
    cleaningFee: '500.00',
    taxAmount: '475.00',
    grossAmount: '9975.00',
    otaCommission: '1500.00',
    netAmount: '8475.00',
  });
  await db.insert(s.bookingTaxLines).values({
    tenantId,
    bookingId: booking.id,
    name: 'GST',
    rate: '0.0500',
    taxableAmount: '9500.00',
    amount: '475.00',
  });
  await db.insert(s.bookingChannelRefs).values({
    tenantId,
    bookingId: booking.id,
    channelKey: 'mock',
    channelAccountId: account.id,
    externalBookingId: `EXT-${tag}`,
  });
  await db.insert(s.payments).values({
    tenantId,
    bookingId: booking.id,
    method: 'upi',
    amount: '9975.00',
    currency: 'INR',
    paidAt: new Date(),
  });
  await db.insert(s.bookingEvents).values({
    tenantId,
    bookingId: booking.id,
    eventType: 'booking.created',
    toStatus: 'confirmed',
    actorUserId: userId,
  });

  const maintenance = await one(
    db
      .insert(s.maintenanceTasks)
      .values({ tenantId, propertyId: property.id, unitId: unit2.id, title: 'Fix tap' })
      .returning(),
  );
  await db.insert(s.inventoryBlocks).values({
    tenantId,
    unitId: unit2.id,
    blockType: 'maintenance',
    startDate: '2027-02-01',
    endDate: '2027-02-03',
    maintenanceTaskId: maintenance.id,
  });
  await db.insert(s.inventoryBlocks).values({
    tenantId,
    unitId: unit.id,
    blockType: 'external',
    startDate: '2027-03-01',
    endDate: '2027-03-04',
    calendarFeedId: feed.id,
    externalUid: `uid-${tag}`,
  });
  await db
    .insert(s.dailyAvailability)
    .values({ tenantId, unitId: unit.id, date: '2027-01-20', isOpen: false });
  await db.insert(s.expenses).values({
    tenantId,
    propertyId: property.id,
    unitId: unit.id,
    category: 'cleaning',
    amount: '800.00',
    currency: 'INR',
    expenseDate: '2027-01-13',
  });
  // The booking's checkout clean is created by the database trigger (migration 0009); add a
  // manual task as well so the table holds both kinds.
  await db.insert(s.housekeepingTasks).values({
    tenantId,
    unitId: unit.id,
    bookingId: booking.id,
    taskType: 'deep_clean',
    dueDate: '2027-01-14',
  });

  await db.insert(s.pricingProfiles).values({ tenantId, unitId: unit.id, currency: 'INR' });
  const rule = await one(
    db
      .insert(s.pricingRules)
      .values({
        tenantId,
        name: 'Weekend',
        scope: 'unit',
        unitId: unit.id,
        ruleType: 'weekday_weekend',
        adjustmentType: 'percent',
        adjustmentValue: '15',
      })
      .returning(),
  );
  await db.insert(s.dailyPrices).values({
    tenantId,
    unitId: unit.id,
    date: '2027-01-15',
    currency: 'INR',
    price: '4000.00',
    recommendedPrice: '4000.00',
    source: 'recommendation',
  });
  await db.insert(s.pricingLogs).values({
    tenantId,
    unitId: unit.id,
    date: '2027-01-15',
    action: 'recommended',
    currency: 'INR',
    resultPrice: '4000.00',
    appliedRuleIds: [rule.id],
    inputSnapshot: { base: '3500.00' },
    explanation: 'Weekend +15%, rounded',
  });
  const competitor = await one(
    db.insert(s.competitorProperties).values({ tenantId, name: 'Nearby villa' }).returning(),
  );
  await db.insert(s.competitorRates).values({
    tenantId,
    competitorPropertyId: competitor.id,
    stayDate: '2027-01-15',
    nightlyRate: '3800.00',
    currency: 'INR',
    capturedAt: new Date(),
    source: 'manual',
  });
  await db.insert(s.marketData).values({
    tenantId,
    provider: 'manual',
    marketKey: 'dapoli',
    metric: 'adr',
    periodDate: '2027-01-01',
    value: '3600',
    currency: 'INR',
    fetchedAt: new Date(),
    provenance: { enteredBy: 'test' },
  });
  await db.insert(s.notifications).values({
    tenantId,
    userId,
    type: 'booking.created',
    title: 'New booking',
    dedupeKey: `n-${tag}`,
  });
  await db.insert(s.tenantInvitations).values({
    tenantId,
    email: `invitee-${tag}@example.test`,
    role: 'operations',
    tokenHash: `hash-${tag}`,
    invitedByUserId: userId,
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  await db.insert(s.tenantEmailSettings).values({
    tenantId,
    host: 'smtp.example.test',
    port: 587,
    security: 'starttls',
    fromEmail: `mail-${tag}@example.test`,
  });
  await db.insert(s.feedback).values({ tenantId, userId, kind: 'idea', message: `Idea ${tag}` });
  await db.insert(s.productEvents).values({ tenantId, name: 'test.populated', props: { n: 1 } });
  await db
    .insert(s.auditLogs)
    .values({ tenantId, action: 'test.populated', entityType: 'tenant', entityId: tenantId });

  return { property, unit, unit2, guest, booking, account, feed, ratePlan };
}

export type Populated = Awaited<ReturnType<typeof populateTenant>>;
