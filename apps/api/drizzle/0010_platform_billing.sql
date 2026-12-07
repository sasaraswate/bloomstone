CREATE TYPE "public"."billing_checkout_status" AS ENUM('created', 'completed', 'cancelled', 'expired');--> statement-breakpoint
CREATE TABLE "billing_checkouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"billing_interval" "billing_interval" NOT NULL,
	"provider" text NOT NULL,
	"provider_subscription_id" text NOT NULL,
	"checkout_url" text,
	"status" "billing_checkout_status" DEFAULT 'created' NOT NULL,
	"created_by_user_id" uuid,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"tenant_id" uuid,
	"provider_subscription_id" text,
	"payload" jsonb NOT NULL,
	"outcome" text DEFAULT 'received' NOT NULL,
	"error" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "payment_events_outcome" CHECK ("payment_events"."outcome" in ('received', 'applied', 'ignored', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "platform_admins" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "provider_plan_ids" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "provider_status" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "billing_checkouts" ADD CONSTRAINT "billing_checkouts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_checkouts" ADD CONSTRAINT "billing_checkouts_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_checkouts" ADD CONSTRAINT "billing_checkouts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_checkouts_provider_ref_key" ON "billing_checkouts" USING btree ("provider","provider_subscription_id");--> statement-breakpoint
CREATE INDEX "billing_checkouts_tenant_idx" ON "billing_checkouts" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_events_provider_event_key" ON "payment_events" USING btree ("provider","event_id");--> statement-breakpoint
CREATE INDEX "payment_events_tenant_idx" ON "payment_events" USING btree ("tenant_id","received_at");--> statement-breakpoint

-- ---------------------------------------------------------------------------------------
-- Hand-written (playbook Prompt 13): the platform role, plan limits and backfills.
-- Review carefully: this defines who may change billing state.
-- ---------------------------------------------------------------------------------------

-- 1. The platform role (scripts/db/bootstrap.sql) serves super-admin, billing and payment
--    webhooks. It is the only request-time role that may change plans and subscriptions.
--    The app role keeps read-only access to its own tenant's subscription and invoices.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bloomstone_platform') THEN
    RAISE EXCEPTION 'Role bloomstone_platform is missing: re-run scripts/db/setup-local.sh (or bootstrap.sql) before migrating';
  END IF;
END $$;--> statement-breakpoint

-- New tables are platform-only (default privileges granted them to the app role).
REVOKE ALL ON billing_checkouts, payment_events, platform_admins FROM bloomstone_app;--> statement-breakpoint
ALTER TABLE billing_checkouts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE payment_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO bloomstone_platform;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON plans, subscriptions, invoices, billing_checkouts, payment_events TO bloomstone_platform;--> statement-breakpoint
GRANT SELECT ON platform_admins, tenant_memberships, properties, units TO bloomstone_platform;--> statement-breakpoint
GRANT SELECT, UPDATE (status, updated_at) ON tenants TO bloomstone_platform;--> statement-breakpoint
GRANT SELECT (id, email, display_name, created_at) ON users TO bloomstone_platform;--> statement-breakpoint
GRANT SELECT, INSERT ON audit_logs TO bloomstone_platform;--> statement-breakpoint

CREATE POLICY plans_platform ON plans FOR ALL TO bloomstone_platform USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY subscriptions_platform ON subscriptions FOR ALL TO bloomstone_platform USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY invoices_platform ON invoices FOR ALL TO bloomstone_platform USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY billing_checkouts_platform ON billing_checkouts FOR ALL TO bloomstone_platform USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY payment_events_platform ON payment_events FOR ALL TO bloomstone_platform USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY platform_admins_platform ON platform_admins FOR SELECT TO bloomstone_platform USING (true);--> statement-breakpoint
CREATE POLICY tenants_platform ON tenants FOR ALL TO bloomstone_platform USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY tenant_memberships_platform ON tenant_memberships FOR SELECT TO bloomstone_platform USING (true);--> statement-breakpoint
CREATE POLICY properties_platform ON properties FOR SELECT TO bloomstone_platform USING (true);--> statement-breakpoint
CREATE POLICY units_platform ON units FOR SELECT TO bloomstone_platform USING (true);--> statement-breakpoint
CREATE POLICY users_platform ON users FOR SELECT TO bloomstone_platform USING (true);--> statement-breakpoint
CREATE POLICY audit_logs_platform_select ON audit_logs FOR SELECT TO bloomstone_platform USING (true);--> statement-breakpoint
CREATE POLICY audit_logs_platform_insert ON audit_logs FOR INSERT TO bloomstone_platform WITH CHECK (tenant_id IS NOT NULL);--> statement-breakpoint

-- 2. Plan limits, enforced by the database on every path (API, CSV import, invitations,
--    seed). The limits come from the tenant's current subscription (the live one, else the
--    latest). A tenant with no subscription at all has no limits (platform-created only).
--    A per-tenant advisory lock serialises concurrent inserts so two requests cannot both
--    take the last free slot. Errors use SQLSTATE BSL01; the API turns them into
--    PLAN_LIMIT_REACHED with the limit, the plan and the maximum.
CREATE FUNCTION app_tenant_plan_limits(p_tenant uuid)
RETURNS TABLE (plan_name text, max_properties integer, max_units integer, max_users integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.name, p.max_properties, p.max_units, p.max_users
    FROM subscriptions s JOIN plans p ON p.id = s.plan_id
   WHERE s.tenant_id = p_tenant
   ORDER BY (s.status IN ('trialing', 'active', 'past_due')) DESC, s.created_at DESC
   LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_tenant_plan_limits(uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION app_enforce_plan_limits() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  lim record;
  v_kind text;
  v_max integer;
  v_count integer;
BEGIN
  IF TG_TABLE_NAME = 'tenant_memberships' THEN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    v_kind := 'users';
  ELSIF TG_TABLE_NAME IN ('properties', 'units') THEN
    -- Only rows that start counting: new non-archived rows, or rows brought back from archive.
    IF NEW.status = 'archived' OR (TG_OP = 'UPDATE' AND OLD.status <> 'archived') THEN
      RETURN NEW;
    END IF;
    v_kind := TG_TABLE_NAME;
  ELSE
    RETURN NEW;
  END IF;

  SELECT * INTO lim FROM app_tenant_plan_limits(NEW.tenant_id);
  IF NOT FOUND THEN RETURN NEW; END IF;
  v_max := CASE v_kind WHEN 'users' THEN lim.max_users
                       WHEN 'properties' THEN lim.max_properties
                       ELSE lim.max_units END;
  IF v_max IS NULL THEN RETURN NEW; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('plan-limit:' || NEW.tenant_id::text, 0));
  IF v_kind = 'users' THEN
    SELECT count(*) INTO v_count FROM tenant_memberships WHERE tenant_id = NEW.tenant_id;
  ELSIF v_kind = 'properties' THEN
    SELECT count(*) INTO v_count FROM properties
     WHERE tenant_id = NEW.tenant_id AND status <> 'archived' AND id <> NEW.id;
  ELSE
    SELECT count(*) INTO v_count FROM units
     WHERE tenant_id = NEW.tenant_id AND status <> 'archived' AND id <> NEW.id;
  END IF;
  IF v_count >= v_max THEN
    RAISE EXCEPTION 'plan limit reached: % (% allowed on %)', v_kind, v_max, lim.plan_name
      USING ERRCODE = 'BSL01',
            DETAIL = json_build_object('limit', v_kind, 'max', v_max, 'plan', lim.plan_name)::text;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_enforce_plan_limits() FROM PUBLIC;--> statement-breakpoint

CREATE TRIGGER properties_plan_limit BEFORE INSERT OR UPDATE OF status ON properties
  FOR EACH ROW EXECUTE FUNCTION app_enforce_plan_limits();--> statement-breakpoint
CREATE TRIGGER units_plan_limit BEFORE INSERT OR UPDATE OF status ON units
  FOR EACH ROW EXECUTE FUNCTION app_enforce_plan_limits();--> statement-breakpoint
CREATE TRIGGER tenant_memberships_plan_limit BEFORE INSERT ON tenant_memberships
  FOR EACH ROW EXECUTE FUNCTION app_enforce_plan_limits();--> statement-breakpoint

-- 3. Initial feature entitlements for the example plans (only where still empty, so a
--    super-admin's edits are never overwritten).
UPDATE plans SET features = '{"market_intelligence": false, "channel_manager": false}'::jsonb
 WHERE code = 'starter' AND features = '{}'::jsonb;--> statement-breakpoint
UPDATE plans SET features = '{"market_intelligence": true, "channel_manager": true}'::jsonb
 WHERE code IN ('professional', 'business') AND features = '{}'::jsonb;--> statement-breakpoint

-- 4. Backfill: every workspace without a subscription gets a Starter trial, so limits and
--    trial dates apply to all of them. Adds rows only; changes nothing that exists.
INSERT INTO subscriptions (tenant_id, plan_id, status, trial_ends_at, current_period_start, current_period_end)
SELECT t.id, p.id, 'trialing', now() + interval '30 days', now(), now() + interval '30 days'
  FROM tenants t JOIN plans p ON p.code = 'starter'
 WHERE t.status <> 'closed'
   AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.tenant_id = t.id);
