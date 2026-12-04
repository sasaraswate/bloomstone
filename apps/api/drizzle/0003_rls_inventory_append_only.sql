-- Playbook Prompt 3: tenant isolation for every module table, overlap prevention and
-- append-only history. Hand-written; this file is part of the security boundary (ADR 0002).
-- Policy model:
--   standard tenant tables : ALL operations only where tenant_id = app_current_tenant_id()
--   plans, channels        : global catalogues, read-only for the app role
--   subscriptions, invoices: read-only for the app role (billing changes are platform operations)
--   inventory_claims       : read-only for the app role; written only by SECURITY DEFINER triggers
--   webhook_events         : tenant rows only; unmatched (tenant_id null) rows are platform-only

CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint

-- Standard tenant isolation
ALTER TABLE "amenities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "amenities_tenant_isolation" ON "amenities" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "booking_channel_refs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "booking_channel_refs_tenant_isolation" ON "booking_channel_refs" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "booking_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "booking_events_tenant_isolation" ON "booking_events" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "booking_financials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "booking_financials_tenant_isolation" ON "booking_financials" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "booking_tax_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "booking_tax_lines_tenant_isolation" ON "booking_tax_lines" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "bookings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "bookings_tenant_isolation" ON "bookings" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "calendar_feeds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "calendar_feeds_tenant_isolation" ON "calendar_feeds" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "calendar_sync_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "calendar_sync_runs_tenant_isolation" ON "calendar_sync_runs" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "channel_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_accounts_tenant_isolation" ON "channel_accounts" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "channel_listings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_listings_tenant_isolation" ON "channel_listings" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "channel_mappings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_mappings_tenant_isolation" ON "channel_mappings" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "competitor_properties" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "competitor_properties_tenant_isolation" ON "competitor_properties" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "competitor_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "competitor_rates_tenant_isolation" ON "competitor_rates" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "daily_availability" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "daily_availability_tenant_isolation" ON "daily_availability" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "daily_prices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "daily_prices_tenant_isolation" ON "daily_prices" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "expenses_tenant_isolation" ON "expenses" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "guests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "guests_tenant_isolation" ON "guests" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "housekeeping_tasks_tenant_isolation" ON "housekeeping_tasks" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "inventory_blocks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "inventory_blocks_tenant_isolation" ON "inventory_blocks" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "maintenance_tasks_tenant_isolation" ON "maintenance_tasks" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "market_data" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "market_data_tenant_isolation" ON "market_data" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "notifications_tenant_isolation" ON "notifications" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "payments_tenant_isolation" ON "payments" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "photos_tenant_isolation" ON "photos" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "pricing_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "pricing_logs_tenant_isolation" ON "pricing_logs" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "pricing_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "pricing_profiles_tenant_isolation" ON "pricing_profiles" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "pricing_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "pricing_rules_tenant_isolation" ON "pricing_rules" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "properties" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "properties_tenant_isolation" ON "properties" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "property_amenities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "property_amenities_tenant_isolation" ON "property_amenities" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "rate_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "rate_plans_tenant_isolation" ON "rate_plans" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "sync_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "sync_jobs_tenant_isolation" ON "sync_jobs" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "sync_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "sync_logs_tenant_isolation" ON "sync_logs" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "unit_amenities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "unit_amenities_tenant_isolation" ON "unit_amenities" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "units" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "units_tenant_isolation" ON "units" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "webhook_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "webhook_events_tenant_isolation" ON "webhook_events" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint

-- Global catalogues: readable by every tenant, writable only by the owner role.
ALTER TABLE "plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "plans_read" ON "plans" FOR SELECT USING (true);--> statement-breakpoint
ALTER TABLE "channels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channels_read" ON "channels" FOR SELECT USING (true);--> statement-breakpoint

-- Billing: tenants read their own subscription and invoices; changes go through the platform.
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "subscriptions_read_own" ON "subscriptions" FOR SELECT
  USING (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "invoices_read_own" ON "invoices" FOR SELECT
  USING (tenant_id = app_current_tenant_id());--> statement-breakpoint

-- sync_jobs -> calendar_feeds (declared here because the two schema modules reference each other).
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_feed_fk"
  FOREIGN KEY ("tenant_id", "calendar_feed_id") REFERENCES "calendar_feeds"("tenant_id", "id")
  ON DELETE CASCADE;--> statement-breakpoint

-- ===== Double-booking prevention ==========================================================
-- Nights are [start, end). The exclusion constraint rejects two claims on the same unit whose
-- night ranges overlap, atomically and under concurrency (a second concurrent insert waits for
-- the first transaction, then fails). Back-to-back stays ([1,3) and [3,5)) do not overlap.
ALTER TABLE "inventory_claims" ADD CONSTRAINT "inventory_claims_nights_not_empty"
  CHECK (NOT isempty(nights));--> statement-breakpoint
ALTER TABLE "inventory_claims" ADD CONSTRAINT "inventory_claims_no_overlap"
  EXCLUDE USING gist (unit_id WITH =, nights WITH &&);--> statement-breakpoint
ALTER TABLE "inventory_claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "inventory_claims_read_own" ON "inventory_claims" FOR SELECT
  USING (tenant_id = app_current_tenant_id());--> statement-breakpoint

-- Which bookings hold inventory: confirmed and in-house/completed stays. inquiry/pending do
-- not (they are not commitments); cancelled/no_show release their nights.
CREATE FUNCTION app_sync_booking_claim() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  DELETE FROM inventory_claims WHERE booking_id = NEW.id;
  IF NEW.status IN ('confirmed', 'checked_in', 'checked_out') THEN
    INSERT INTO inventory_claims (tenant_id, unit_id, nights, booking_id)
    VALUES (NEW.tenant_id, NEW.unit_id, daterange(NEW.check_in, NEW.check_out, '[)'), NEW.id);
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER bookings_sync_claim
  AFTER INSERT OR UPDATE OF status, unit_id, check_in, check_out ON "bookings"
  FOR EACH ROW EXECUTE FUNCTION app_sync_booking_claim();--> statement-breakpoint

-- Owner, maintenance and hold blocks claim inventory. External (iCal) blocks never do: an
-- external block overlapping a stay is a conflict to surface, not to reject.
CREATE FUNCTION app_sync_block_claim() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
BEGIN
  DELETE FROM inventory_claims WHERE block_id = NEW.id;
  IF NEW.status = 'active' AND NEW.block_type IN ('owner', 'maintenance', 'hold') THEN
    INSERT INTO inventory_claims (tenant_id, unit_id, nights, block_id)
    VALUES (NEW.tenant_id, NEW.unit_id, daterange(NEW.start_date, NEW.end_date, '[)'), NEW.id);
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER inventory_blocks_sync_claim
  AFTER INSERT OR UPDATE OF status, block_type, unit_id, start_date, end_date ON "inventory_blocks"
  FOR EACH ROW EXECUTE FUNCTION app_sync_block_claim();--> statement-breakpoint

-- SECURITY DEFINER functions must not be callable directly by other roles.
REVOKE ALL ON FUNCTION app_sync_booking_claim() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_sync_block_claim() FROM PUBLIC;--> statement-breakpoint

-- ===== Append-only history =================================================================
CREATE FUNCTION app_reject_change() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% rejected)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint
CREATE TRIGGER booking_events_append_only
  BEFORE UPDATE OR DELETE ON "booking_events"
  FOR EACH ROW EXECUTE FUNCTION app_reject_change();--> statement-breakpoint
CREATE TRIGGER booking_events_no_truncate
  BEFORE TRUNCATE ON "booking_events"
  FOR EACH STATEMENT EXECUTE FUNCTION app_reject_change();--> statement-breakpoint
CREATE TRIGGER pricing_logs_append_only
  BEFORE UPDATE OR DELETE ON "pricing_logs"
  FOR EACH ROW EXECUTE FUNCTION app_reject_change();--> statement-breakpoint
CREATE TRIGGER pricing_logs_no_truncate
  BEFORE TRUNCATE ON "pricing_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION app_reject_change();
