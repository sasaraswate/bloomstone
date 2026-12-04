CREATE TYPE "public"."billing_interval" AS ENUM('monthly', 'annual');--> statement-breakpoint
CREATE TYPE "public"."invoice_status" AS ENUM('draft', 'issued', 'paid', 'void', 'failed');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('trialing', 'active', 'past_due', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."property_status" AS ENUM('active', 'archived');--> statement-breakpoint
CREATE TYPE "public"."unit_status" AS ENUM('active', 'inactive', 'archived');--> statement-breakpoint
CREATE TYPE "public"."unit_type" AS ENUM('studio', '1bhk', '2bhk', '3bhk', '4bhk_plus', 'villa', 'room', 'other');--> statement-breakpoint
CREATE TYPE "public"."channel_account_status" AS ENUM('not_connected', 'connected', 'error', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."channel_integration_status" AS ENUM('available', 'calendar_only', 'dev_only', 'awaiting_partner_approval');--> statement-breakpoint
CREATE TYPE "public"."channel_kind" AS ENUM('direct', 'manual', 'ical', 'ota_api', 'mock');--> statement-breakpoint
CREATE TYPE "public"."log_level" AS ENUM('info', 'warn', 'error');--> statement-breakpoint
CREATE TYPE "public"."sync_job_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'dead');--> statement-breakpoint
CREATE TYPE "public"."webhook_event_status" AS ENUM('received', 'processed', 'failed', 'ignored');--> statement-breakpoint
CREATE TYPE "public"."calendar_feed_direction" AS ENUM('import', 'export');--> statement-breakpoint
CREATE TYPE "public"."calendar_feed_status" AS ENUM('active', 'paused', 'error', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."sync_run_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('inquiry', 'pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show');--> statement-breakpoint
CREATE TYPE "public"."payment_kind" AS ENUM('payment', 'refund');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('cash', 'upi', 'bank_transfer', 'card', 'ota_payout', 'other');--> statement-breakpoint
CREATE TYPE "public"."payment_record_status" AS ENUM('pending', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('unpaid', 'partially_paid', 'paid', 'partially_refunded', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."expense_category" AS ENUM('rent', 'utilities', 'cleaning', 'toiletries', 'marketing', 'maintenance', 'commissions', 'other');--> statement-breakpoint
CREATE TYPE "public"."housekeeping_status" AS ENUM('pending', 'assigned', 'in_progress', 'completed', 'inspected', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."housekeeping_task_type" AS ENUM('checkout_clean', 'deep_clean', 'inspection', 'other');--> statement-breakpoint
CREATE TYPE "public"."maintenance_priority" AS ENUM('low', 'medium', 'high', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."maintenance_status" AS ENUM('open', 'in_progress', 'resolved', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."block_status" AS ENUM('active', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."block_type" AS ENUM('owner', 'maintenance', 'external', 'hold');--> statement-breakpoint
CREATE TYPE "public"."pricing_adjustment_type" AS ENUM('percent', 'fixed', 'set_price', 'restriction');--> statement-breakpoint
CREATE TYPE "public"."price_source" AS ENUM('base', 'recommendation', 'manual_override');--> statement-breakpoint
CREATE TYPE "public"."pricing_log_action" AS ENUM('recommended', 'approved', 'overridden', 'override_expired', 'published');--> statement-breakpoint
CREATE TYPE "public"."pricing_mode" AS ENUM('manual', 'assisted', 'automated');--> statement-breakpoint
CREATE TYPE "public"."pricing_rule_scope" AS ENUM('tenant', 'property', 'unit');--> statement-breakpoint
CREATE TYPE "public"."pricing_rule_type" AS ENUM('weekday_weekend', 'season', 'date_range', 'occupancy', 'lead_time', 'event', 'competitor', 'min_stay', 'gap_night');--> statement-breakpoint
CREATE TYPE "public"."notification_channel" AS ENUM('in_app', 'email');--> statement-breakpoint
CREATE TYPE "public"."notification_status" AS ENUM('pending', 'sent', 'failed', 'read');--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"number" text NOT NULL,
	"status" "invoice_status" DEFAULT 'draft' NOT NULL,
	"currency" char(3) NOT NULL,
	"subtotal" numeric(14, 2) NOT NULL,
	"tax_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"period_start" date,
	"period_end" date,
	"issued_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"provider" text,
	"provider_invoice_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_amounts" CHECK ("invoices"."subtotal" >= 0 and "invoices"."tax_amount" >= 0 and "invoices"."total" = "invoices"."subtotal" + "invoices"."tax_amount")
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"max_properties" integer,
	"max_units" integer,
	"max_users" integer,
	"features" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"monthly_price" numeric(14, 2),
	"annual_price" numeric(14, 2),
	"currency" char(3) DEFAULT 'INR' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_limits_positive" CHECK (coalesce("plans"."max_properties", 1) > 0 and coalesce("plans"."max_units", 1) > 0 and coalesce("plans"."max_users", 1) > 0),
	CONSTRAINT "plans_prices_non_negative" CHECK (coalesce("plans"."monthly_price", 0) >= 0 and coalesce("plans"."annual_price", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"status" "subscription_status" DEFAULT 'trialing' NOT NULL,
	"billing_interval" "billing_interval" DEFAULT 'monthly' NOT NULL,
	"trial_ends_at" timestamp with time zone,
	"current_period_start" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"grace_until" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp with time zone,
	"provider" text,
	"provider_subscription_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "amenities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amenities_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "amenities_tenant_key_key" UNIQUE("tenant_id","key")
);
--> statement-breakpoint
CREATE TABLE "photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"unit_id" uuid,
	"storage_key" text,
	"caption" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "properties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"description" text,
	"address_line1" text,
	"address_line2" text,
	"city" text NOT NULL,
	"state" text,
	"country_code" char(2) NOT NULL,
	"postal_code" text,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"time_zone" text NOT NULL,
	"currency" char(3) NOT NULL,
	"check_in_time" time DEFAULT '14:00' NOT NULL,
	"check_out_time" time DEFAULT '11:00' NOT NULL,
	"house_rules" text,
	"status" "property_status" DEFAULT 'active' NOT NULL,
	"archived_at" timestamp with time zone,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "properties_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "properties_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "properties_lat_range" CHECK ("properties"."latitude" is null or "properties"."latitude" between -90 and 90),
	CONSTRAINT "properties_lng_range" CHECK ("properties"."longitude" is null or "properties"."longitude" between -180 and 180),
	CONSTRAINT "properties_archived_consistent" CHECK (("properties"."status" = 'archived') = ("properties"."archived_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "property_amenities" (
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"amenity_id" uuid NOT NULL,
	CONSTRAINT "property_amenities_pk" PRIMARY KEY("tenant_id","property_id","amenity_id")
);
--> statement-breakpoint
CREATE TABLE "rate_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"currency" char(3) NOT NULL,
	"min_stay" smallint DEFAULT 1 NOT NULL,
	"max_stay" smallint,
	"cancellation_policy" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_plans_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "rate_plans_unit_code_key" UNIQUE("tenant_id","unit_id","code"),
	CONSTRAINT "rate_plans_stay" CHECK ("rate_plans"."min_stay" >= 1 and ("rate_plans"."max_stay" is null or "rate_plans"."max_stay" >= "rate_plans"."min_stay"))
);
--> statement-breakpoint
CREATE TABLE "unit_amenities" (
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"amenity_id" uuid NOT NULL,
	CONSTRAINT "unit_amenities_pk" PRIMARY KEY("tenant_id","unit_id","amenity_id")
);
--> statement-breakpoint
CREATE TABLE "units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"unit_type" "unit_type" NOT NULL,
	"bedrooms" smallint NOT NULL,
	"bathrooms" numeric(3, 1) NOT NULL,
	"max_guests" smallint NOT NULL,
	"base_rate" numeric(14, 2) NOT NULL,
	"min_rate" numeric(14, 2) NOT NULL,
	"max_rate" numeric(14, 2) NOT NULL,
	"status" "unit_status" DEFAULT 'active' NOT NULL,
	"archived_at" timestamp with time zone,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "units_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "units_tenant_property_id_key" UNIQUE("tenant_id","property_id","id"),
	CONSTRAINT "units_property_code_key" UNIQUE("tenant_id","property_id","code"),
	CONSTRAINT "units_counts" CHECK ("units"."bedrooms" >= 0 and "units"."bathrooms" >= 0 and "units"."max_guests" >= 1),
	CONSTRAINT "units_rates" CHECK ("units"."min_rate" >= 0 and "units"."min_rate" <= "units"."base_rate" and "units"."base_rate" <= "units"."max_rate"),
	CONSTRAINT "units_archived_consistent" CHECK (("units"."status" = 'archived') = ("units"."archived_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "channel_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel_key" text NOT NULL,
	"display_name" text NOT NULL,
	"status" "channel_account_status" DEFAULT 'not_connected' NOT NULL,
	"external_account_id" text,
	"credential_ref" text,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_accounts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "channel_accounts_tenant_id_channel_key" UNIQUE("tenant_id","id","channel_key")
);
--> statement-breakpoint
CREATE TABLE "channel_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel_account_id" uuid NOT NULL,
	"external_listing_id" text NOT NULL,
	"name" text,
	"url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_listings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "channel_listings_account_external_key" UNIQUE("channel_account_id","external_listing_id")
);
--> statement-breakpoint
CREATE TABLE "channel_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel_listing_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"rate_plan_id" uuid,
	"sync_availability" boolean DEFAULT false NOT NULL,
	"sync_rates" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channels" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" "channel_kind" NOT NULL,
	"integration_status" "channel_integration_status" NOT NULL,
	"capabilities" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel_account_id" uuid,
	"calendar_feed_id" uuid,
	"job_type" text NOT NULL,
	"status" "sync_job_status" DEFAULT 'queued' NOT NULL,
	"idempotency_key" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"last_error" text,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_jobs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "sync_jobs_idempotency_key" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "sync_jobs_attempts" CHECK ("sync_jobs"."attempts" >= 0 and "sync_jobs"."max_attempts" >= 1)
);
--> statement-breakpoint
CREATE TABLE "sync_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sync_job_id" uuid NOT NULL,
	"level" "log_level" DEFAULT 'info' NOT NULL,
	"message" text NOT NULL,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"signature_valid" boolean NOT NULL,
	"status" "webhook_event_status" DEFAULT 'received' NOT NULL,
	"payload" jsonb NOT NULL,
	"error" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "webhook_events_provider_event_key" UNIQUE("provider","event_id")
);
--> statement-breakpoint
CREATE TABLE "calendar_feeds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"channel_account_id" uuid,
	"direction" "calendar_feed_direction" NOT NULL,
	"label" text NOT NULL,
	"url" text,
	"export_token_hash" text,
	"status" "calendar_feed_status" DEFAULT 'active' NOT NULL,
	"poll_interval_minutes" integer DEFAULT 30 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"last_error" text,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_feeds_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "calendar_feeds_direction_fields" CHECK (("calendar_feeds"."direction" = 'import' and "calendar_feeds"."url" is not null and "calendar_feeds"."export_token_hash" is null)
       or ("calendar_feeds"."direction" = 'export' and "calendar_feeds"."url" is null and "calendar_feeds"."export_token_hash" is not null)),
	CONSTRAINT "calendar_feeds_poll_interval" CHECK ("calendar_feeds"."poll_interval_minutes" between 5 and 1440)
);
--> statement-breakpoint
CREATE TABLE "calendar_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"calendar_feed_id" uuid NOT NULL,
	"sync_job_id" uuid,
	"status" "sync_run_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"http_status" integer,
	"events_seen" integer DEFAULT 0 NOT NULL,
	"blocks_created" integer DEFAULT 0 NOT NULL,
	"blocks_updated" integer DEFAULT 0 NOT NULL,
	"blocks_removed" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "booking_channel_refs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"channel_key" text NOT NULL,
	"channel_account_id" uuid,
	"external_booking_id" text NOT NULL,
	"external_status" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_channel_refs_external_id" CHECK (length(trim("booking_channel_refs"."external_booking_id")) > 0)
);
--> statement-breakpoint
CREATE TABLE "booking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"from_status" "booking_status",
	"to_status" "booking_status",
	"payload" jsonb,
	"actor_user_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booking_financials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"room_revenue" numeric(14, 2) DEFAULT '0' NOT NULL,
	"cleaning_fee" numeric(14, 2) DEFAULT '0' NOT NULL,
	"extra_fees" numeric(14, 2) DEFAULT '0' NOT NULL,
	"discount_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"tax_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"gross_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"ota_commission" numeric(14, 2) DEFAULT '0' NOT NULL,
	"payment_fees" numeric(14, 2) DEFAULT '0' NOT NULL,
	"net_amount" numeric(14, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_financials_booking_key" UNIQUE("tenant_id","booking_id"),
	CONSTRAINT "booking_financials_non_negative" CHECK ("booking_financials"."room_revenue" >= 0 and "booking_financials"."cleaning_fee" >= 0 and "booking_financials"."extra_fees" >= 0 and "booking_financials"."discount_amount" >= 0
        and "booking_financials"."tax_amount" >= 0 and "booking_financials"."ota_commission" >= 0 and "booking_financials"."payment_fees" >= 0 and "booking_financials"."gross_amount" >= 0),
	CONSTRAINT "booking_financials_gross_identity" CHECK ("booking_financials"."gross_amount" = "booking_financials"."room_revenue" + "booking_financials"."cleaning_fee" + "booking_financials"."extra_fees" - "booking_financials"."discount_amount" + "booking_financials"."tax_amount"),
	CONSTRAINT "booking_financials_net_identity" CHECK ("booking_financials"."net_amount" = "booking_financials"."gross_amount" - "booking_financials"."ota_commission" - "booking_financials"."payment_fees")
);
--> statement-breakpoint
CREATE TABLE "booking_tax_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"name" text NOT NULL,
	"rate" numeric(7, 4) NOT NULL,
	"taxable_amount" numeric(14, 2) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_tax_lines_values" CHECK ("booking_tax_lines"."rate" >= 0 and "booking_tax_lines"."rate" <= 1 and "booking_tax_lines"."taxable_amount" >= 0 and "booking_tax_lines"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"property_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"guest_id" uuid,
	"rate_plan_id" uuid,
	"channel_key" text DEFAULT 'manual' NOT NULL,
	"status" "booking_status" DEFAULT 'pending' NOT NULL,
	"payment_status" "payment_status" DEFAULT 'unpaid' NOT NULL,
	"check_in" date NOT NULL,
	"check_out" date NOT NULL,
	"nights" integer GENERATED ALWAYS AS ((check_out - check_in)) STORED,
	"stay" daterange GENERATED ALWAYS AS (daterange(check_in, check_out, '[)')) STORED,
	"adults" smallint DEFAULT 1 NOT NULL,
	"children" smallint DEFAULT 0 NOT NULL,
	"infants" smallint DEFAULT 0 NOT NULL,
	"currency" char(3) NOT NULL,
	"confirmed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancellation_reason" text,
	"internal_notes" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "bookings_tenant_reference_key" UNIQUE("tenant_id","reference"),
	CONSTRAINT "bookings_dates" CHECK ("bookings"."check_out" > "bookings"."check_in"),
	CONSTRAINT "bookings_guests" CHECK ("bookings"."adults" >= 1 and "bookings"."children" >= 0 and "bookings"."infants" >= 0),
	CONSTRAINT "bookings_cancelled_consistent" CHECK (("bookings"."status" = 'cancelled') = ("bookings"."cancelled_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "guests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"email" text,
	"phone" text,
	"country_code" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guests_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" "payment_kind" DEFAULT 'payment' NOT NULL,
	"method" "payment_method" NOT NULL,
	"status" "payment_record_status" DEFAULT 'succeeded' NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	"reference" text,
	"provider" text,
	"provider_payment_id" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"unit_id" uuid,
	"category" "expense_category" NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"expense_date" date NOT NULL,
	"vendor" text,
	"notes" text,
	"receipt_ref" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_amount_positive" CHECK ("expenses"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "housekeeping_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"booking_id" uuid,
	"task_type" "housekeeping_task_type" NOT NULL,
	"status" "housekeeping_status" DEFAULT 'pending' NOT NULL,
	"due_date" date NOT NULL,
	"due_by" timestamp with time zone,
	"assigned_to_user_id" uuid,
	"notes" text,
	"completed_at" timestamp with time zone,
	"inspected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "maintenance_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"unit_id" uuid,
	"title" text NOT NULL,
	"description" text,
	"priority" "maintenance_priority" DEFAULT 'medium' NOT NULL,
	"status" "maintenance_status" DEFAULT 'open' NOT NULL,
	"reported_by_user_id" uuid,
	"assigned_to_user_id" uuid,
	"due_date" date,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_tasks_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "daily_availability" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"date" date NOT NULL,
	"is_open" boolean DEFAULT true NOT NULL,
	"min_stay" smallint,
	"max_stay" smallint,
	"closed_to_arrival" boolean DEFAULT false NOT NULL,
	"closed_to_departure" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_availability_unit_date_key" UNIQUE("tenant_id","unit_id","date"),
	CONSTRAINT "daily_availability_stay" CHECK (("daily_availability"."min_stay" is null or "daily_availability"."min_stay" >= 1) and ("daily_availability"."max_stay" is null or "daily_availability"."max_stay" >= coalesce("daily_availability"."min_stay", 1)))
);
--> statement-breakpoint
CREATE TABLE "inventory_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"block_type" "block_type" NOT NULL,
	"status" "block_status" DEFAULT 'active' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"nights" daterange GENERATED ALWAYS AS (daterange(start_date, end_date, '[)')) STORED,
	"reason" text,
	"calendar_feed_id" uuid,
	"external_uid" text,
	"external_summary" text,
	"maintenance_task_id" uuid,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_blocks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inventory_blocks_dates" CHECK ("inventory_blocks"."end_date" > "inventory_blocks"."start_date"),
	CONSTRAINT "inventory_blocks_external_source" CHECK (("inventory_blocks"."block_type" = 'external') = ("inventory_blocks"."calendar_feed_id" is not null and "inventory_blocks"."external_uid" is not null))
);
--> statement-breakpoint
CREATE TABLE "inventory_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"nights" daterange NOT NULL,
	"booking_id" uuid,
	"block_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_claims_one_source" CHECK (num_nonnulls("inventory_claims"."booking_id", "inventory_claims"."block_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "daily_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"date" date NOT NULL,
	"currency" char(3) NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"source" "price_source" DEFAULT 'base' NOT NULL,
	"recommended_price" numeric(14, 2),
	"override_price" numeric(14, 2),
	"override_expires_at" timestamp with time zone,
	"override_reason" text,
	"min_stay" smallint,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_prices_unit_date_key" UNIQUE("tenant_id","unit_id","date"),
	CONSTRAINT "daily_prices_positive" CHECK ("daily_prices"."price" > 0 and coalesce("daily_prices"."recommended_price", 1) > 0 and coalesce("daily_prices"."override_price", 1) > 0),
	CONSTRAINT "daily_prices_override_consistent" CHECK (("daily_prices"."source" = 'manual_override') = ("daily_prices"."override_price" is not null))
);
--> statement-breakpoint
CREATE TABLE "pricing_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"date" date NOT NULL,
	"action" "pricing_log_action" NOT NULL,
	"currency" char(3) NOT NULL,
	"previous_price" numeric(14, 2),
	"result_price" numeric(14, 2) NOT NULL,
	"applied_rule_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"input_snapshot" jsonb NOT NULL,
	"explanation" text NOT NULL,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"mode" "pricing_mode" DEFAULT 'manual' NOT NULL,
	"currency" char(3) NOT NULL,
	"rounding_increment" numeric(14, 2) DEFAULT '50' NOT NULL,
	"use_competitor_rates" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_profiles_unit_key" UNIQUE("tenant_id","unit_id"),
	CONSTRAINT "pricing_profiles_rounding" CHECK ("pricing_profiles"."rounding_increment" > 0)
);
--> statement-breakpoint
CREATE TABLE "pricing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"scope" "pricing_rule_scope" NOT NULL,
	"property_id" uuid,
	"unit_id" uuid,
	"rule_type" "pricing_rule_type" NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"adjustment_type" "pricing_adjustment_type" NOT NULL,
	"adjustment_value" numeric(12, 4),
	"conditions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"start_date" date,
	"end_date" date,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_rules_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "pricing_rules_scope_target" CHECK (("pricing_rules"."scope" = 'tenant' and "pricing_rules"."property_id" is null and "pricing_rules"."unit_id" is null)
       or ("pricing_rules"."scope" = 'property' and "pricing_rules"."property_id" is not null and "pricing_rules"."unit_id" is null)
       or ("pricing_rules"."scope" = 'unit' and "pricing_rules"."unit_id" is not null)),
	CONSTRAINT "pricing_rules_dates" CHECK ("pricing_rules"."start_date" is null or "pricing_rules"."end_date" is null or "pricing_rules"."end_date" >= "pricing_rules"."start_date"),
	CONSTRAINT "pricing_rules_value" CHECK (("pricing_rules"."adjustment_type" = 'restriction') or "pricing_rules"."adjustment_value" is not null)
);
--> statement-breakpoint
CREATE TABLE "competitor_properties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"public_url" text,
	"city" text,
	"locality" text,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"property_type" text,
	"bedrooms" smallint,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competitor_properties_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "competitor_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"competitor_property_id" uuid NOT NULL,
	"stay_date" date NOT NULL,
	"nightly_rate" numeric(14, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"min_stay" smallint,
	"captured_at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"import_batch_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competitor_rates_observation_key" UNIQUE("tenant_id","competitor_property_id","stay_date","captured_at","source"),
	CONSTRAINT "competitor_rates_positive" CHECK ("competitor_rates"."nightly_rate" > 0 and ("competitor_rates"."min_stay" is null or "competitor_rates"."min_stay" >= 1))
);
--> statement-breakpoint
CREATE TABLE "market_data" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"market_key" text NOT NULL,
	"metric" text NOT NULL,
	"period_date" date NOT NULL,
	"value" numeric(16, 4) NOT NULL,
	"currency" char(3),
	"fetched_at" timestamp with time zone NOT NULL,
	"provenance" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_data_observation_key" UNIQUE("tenant_id","provider","market_key","metric","period_date","fetched_at")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"entity_type" text,
	"entity_id" uuid,
	"channel" "notification_channel" DEFAULT 'in_app' NOT NULL,
	"status" "notification_status" DEFAULT 'pending' NOT NULL,
	"dedupe_key" text,
	"sent_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenant_memberships" ALTER COLUMN "role" SET DATA TYPE text;--> statement-breakpoint
-- Hand-added: map the Milestone 1 roles onto the playbook roles instead of failing the cast
-- (non-destructive: every membership keeps an equivalent or narrower role).
UPDATE "tenant_memberships" SET "role" = CASE "role"
  WHEN 'staff' THEN 'operations'
  WHEN 'housekeeper' THEN 'operations'
  WHEN 'accountant' THEN 'read_only'
  WHEN 'viewer' THEN 'read_only'
  ELSE "role" END
WHERE "role" IN ('staff', 'housekeeper', 'accountant', 'viewer');--> statement-breakpoint
DROP TYPE "public"."membership_role";--> statement-breakpoint
CREATE TYPE "public"."membership_role" AS ENUM('owner', 'admin', 'manager', 'operations', 'read_only');--> statement-breakpoint
ALTER TABLE "tenant_memberships" ALTER COLUMN "role" SET DATA TYPE "public"."membership_role" USING "role"::"public"."membership_role";--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_subscription_fk" FOREIGN KEY ("tenant_id","subscription_id") REFERENCES "public"."subscriptions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amenities" ADD CONSTRAINT "amenities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_property_fk" FOREIGN KEY ("tenant_id","property_id") REFERENCES "public"."properties"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_unit_fk" FOREIGN KEY ("tenant_id","property_id","unit_id") REFERENCES "public"."units"("tenant_id","property_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "properties" ADD CONSTRAINT "properties_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_amenities" ADD CONSTRAINT "property_amenities_property_fk" FOREIGN KEY ("tenant_id","property_id") REFERENCES "public"."properties"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_amenities" ADD CONSTRAINT "property_amenities_amenity_fk" FOREIGN KEY ("tenant_id","amenity_id") REFERENCES "public"."amenities"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_plans" ADD CONSTRAINT "rate_plans_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_amenities" ADD CONSTRAINT "unit_amenities_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_amenities" ADD CONSTRAINT "unit_amenities_amenity_fk" FOREIGN KEY ("tenant_id","amenity_id") REFERENCES "public"."amenities"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_property_fk" FOREIGN KEY ("tenant_id","property_id") REFERENCES "public"."properties"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_accounts" ADD CONSTRAINT "channel_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_accounts" ADD CONSTRAINT "channel_accounts_channel_key_channels_key_fk" FOREIGN KEY ("channel_key") REFERENCES "public"."channels"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_listings" ADD CONSTRAINT "channel_listings_account_fk" FOREIGN KEY ("tenant_id","channel_account_id") REFERENCES "public"."channel_accounts"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_mappings" ADD CONSTRAINT "channel_mappings_listing_fk" FOREIGN KEY ("tenant_id","channel_listing_id") REFERENCES "public"."channel_listings"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_mappings" ADD CONSTRAINT "channel_mappings_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_mappings" ADD CONSTRAINT "channel_mappings_rate_plan_fk" FOREIGN KEY ("tenant_id","rate_plan_id") REFERENCES "public"."rate_plans"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD CONSTRAINT "sync_jobs_account_fk" FOREIGN KEY ("tenant_id","channel_account_id") REFERENCES "public"."channel_accounts"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_logs" ADD CONSTRAINT "sync_logs_job_fk" FOREIGN KEY ("tenant_id","sync_job_id") REFERENCES "public"."sync_jobs"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD CONSTRAINT "calendar_feeds_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD CONSTRAINT "calendar_feeds_account_fk" FOREIGN KEY ("tenant_id","channel_account_id") REFERENCES "public"."channel_accounts"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_sync_runs" ADD CONSTRAINT "calendar_sync_runs_feed_fk" FOREIGN KEY ("tenant_id","calendar_feed_id") REFERENCES "public"."calendar_feeds"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_sync_runs" ADD CONSTRAINT "calendar_sync_runs_job_fk" FOREIGN KEY ("tenant_id","sync_job_id") REFERENCES "public"."sync_jobs"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_channel_refs" ADD CONSTRAINT "booking_channel_refs_channel_key_channels_key_fk" FOREIGN KEY ("channel_key") REFERENCES "public"."channels"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_channel_refs" ADD CONSTRAINT "booking_channel_refs_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_channel_refs" ADD CONSTRAINT "booking_channel_refs_account_fk" FOREIGN KEY ("tenant_id","channel_account_id","channel_key") REFERENCES "public"."channel_accounts"("tenant_id","id","channel_key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_financials" ADD CONSTRAINT "booking_financials_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_tax_lines" ADD CONSTRAINT "booking_tax_lines_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_channel_key_channels_key_fk" FOREIGN KEY ("channel_key") REFERENCES "public"."channels"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_unit_fk" FOREIGN KEY ("tenant_id","property_id","unit_id") REFERENCES "public"."units"("tenant_id","property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_guest_fk" FOREIGN KEY ("tenant_id","guest_id") REFERENCES "public"."guests"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_rate_plan_fk" FOREIGN KEY ("tenant_id","rate_plan_id") REFERENCES "public"."rate_plans"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guests" ADD CONSTRAINT "guests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_property_fk" FOREIGN KEY ("tenant_id","property_id") REFERENCES "public"."properties"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_unit_fk" FOREIGN KEY ("tenant_id","property_id","unit_id") REFERENCES "public"."units"("tenant_id","property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ADD CONSTRAINT "housekeeping_tasks_assigned_to_user_id_users_id_fk" FOREIGN KEY ("assigned_to_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ADD CONSTRAINT "housekeeping_tasks_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ADD CONSTRAINT "housekeeping_tasks_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_reported_by_user_id_users_id_fk" FOREIGN KEY ("reported_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_assigned_to_user_id_users_id_fk" FOREIGN KEY ("assigned_to_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_property_fk" FOREIGN KEY ("tenant_id","property_id") REFERENCES "public"."properties"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_unit_fk" FOREIGN KEY ("tenant_id","property_id","unit_id") REFERENCES "public"."units"("tenant_id","property_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_availability" ADD CONSTRAINT "daily_availability_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_blocks" ADD CONSTRAINT "inventory_blocks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_blocks" ADD CONSTRAINT "inventory_blocks_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_blocks" ADD CONSTRAINT "inventory_blocks_feed_fk" FOREIGN KEY ("tenant_id","calendar_feed_id") REFERENCES "public"."calendar_feeds"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_blocks" ADD CONSTRAINT "inventory_blocks_maintenance_fk" FOREIGN KEY ("tenant_id","maintenance_task_id") REFERENCES "public"."maintenance_tasks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_claims" ADD CONSTRAINT "inventory_claims_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_claims" ADD CONSTRAINT "inventory_claims_booking_fk" FOREIGN KEY ("tenant_id","booking_id") REFERENCES "public"."bookings"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_claims" ADD CONSTRAINT "inventory_claims_block_fk" FOREIGN KEY ("tenant_id","block_id") REFERENCES "public"."inventory_blocks"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_prices" ADD CONSTRAINT "daily_prices_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_prices" ADD CONSTRAINT "daily_prices_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_logs" ADD CONSTRAINT "pricing_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_logs" ADD CONSTRAINT "pricing_logs_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_profiles" ADD CONSTRAINT "pricing_profiles_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_property_fk" FOREIGN KEY ("tenant_id","property_id") REFERENCES "public"."properties"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_unit_fk" FOREIGN KEY ("tenant_id","unit_id") REFERENCES "public"."units"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_properties" ADD CONSTRAINT "competitor_properties_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_rates" ADD CONSTRAINT "competitor_rates_property_fk" FOREIGN KEY ("tenant_id","competitor_property_id") REFERENCES "public"."competitor_properties"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_data" ADD CONSTRAINT "market_data_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_provider_ref_key" ON "invoices" USING btree ("provider","provider_invoice_id") WHERE "invoices"."provider_invoice_id" is not null;--> statement-breakpoint
CREATE INDEX "invoices_tenant_status_idx" ON "invoices" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "plans_code_key" ON "plans" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_one_live_per_tenant" ON "subscriptions" USING btree ("tenant_id") WHERE "subscriptions"."status" in ('trialing', 'active', 'past_due');--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_provider_ref_key" ON "subscriptions" USING btree ("provider","provider_subscription_id") WHERE "subscriptions"."provider_subscription_id" is not null;--> statement-breakpoint
CREATE INDEX "subscriptions_status_idx" ON "subscriptions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "photos_property_idx" ON "photos" USING btree ("tenant_id","property_id","sort_order");--> statement-breakpoint
CREATE INDEX "properties_tenant_status_idx" ON "properties" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "rate_plans_one_default_per_unit" ON "rate_plans" USING btree ("tenant_id","unit_id") WHERE "rate_plans"."is_default";--> statement-breakpoint
CREATE INDEX "units_tenant_status_idx" ON "units" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "channel_accounts_tenant_channel_idx" ON "channel_accounts" USING btree ("tenant_id","channel_key");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_mappings_one_active_per_listing" ON "channel_mappings" USING btree ("channel_listing_id") WHERE "channel_mappings"."is_active";--> statement-breakpoint
CREATE INDEX "channel_mappings_unit_idx" ON "channel_mappings" USING btree ("tenant_id","unit_id");--> statement-breakpoint
CREATE INDEX "sync_jobs_status_idx" ON "sync_jobs" USING btree ("status","run_after");--> statement-breakpoint
CREATE INDEX "sync_logs_job_idx" ON "sync_logs" USING btree ("tenant_id","sync_job_id","created_at");--> statement-breakpoint
CREATE INDEX "webhook_events_status_idx" ON "webhook_events" USING btree ("status","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_feeds_export_token_key" ON "calendar_feeds" USING btree ("export_token_hash") WHERE "calendar_feeds"."export_token_hash" is not null;--> statement-breakpoint
CREATE INDEX "calendar_feeds_due_idx" ON "calendar_feeds" USING btree ("status","next_run_at");--> statement-breakpoint
CREATE INDEX "calendar_feeds_unit_idx" ON "calendar_feeds" USING btree ("tenant_id","unit_id");--> statement-breakpoint
CREATE INDEX "calendar_sync_runs_feed_idx" ON "calendar_sync_runs" USING btree ("tenant_id","calendar_feed_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_channel_refs_account_external_key" ON "booking_channel_refs" USING btree ("channel_account_id","external_booking_id") WHERE "booking_channel_refs"."channel_account_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_channel_refs_manual_external_key" ON "booking_channel_refs" USING btree ("tenant_id","channel_key","external_booking_id") WHERE "booking_channel_refs"."channel_account_id" is null;--> statement-breakpoint
CREATE INDEX "booking_channel_refs_booking_idx" ON "booking_channel_refs" USING btree ("tenant_id","booking_id");--> statement-breakpoint
CREATE INDEX "booking_events_booking_idx" ON "booking_events" USING btree ("tenant_id","booking_id","occurred_at");--> statement-breakpoint
CREATE INDEX "booking_tax_lines_booking_idx" ON "booking_tax_lines" USING btree ("tenant_id","booking_id");--> statement-breakpoint
CREATE INDEX "bookings_unit_dates_idx" ON "bookings" USING btree ("tenant_id","unit_id","check_in","check_out");--> statement-breakpoint
CREATE INDEX "bookings_tenant_check_in_idx" ON "bookings" USING btree ("tenant_id","check_in");--> statement-breakpoint
CREATE INDEX "bookings_tenant_check_out_idx" ON "bookings" USING btree ("tenant_id","check_out");--> statement-breakpoint
CREATE INDEX "bookings_tenant_status_idx" ON "bookings" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "bookings_tenant_channel_idx" ON "bookings" USING btree ("tenant_id","channel_key");--> statement-breakpoint
CREATE INDEX "bookings_guest_idx" ON "bookings" USING btree ("tenant_id","guest_id");--> statement-breakpoint
CREATE INDEX "guests_tenant_email_idx" ON "guests" USING btree ("tenant_id",lower("email"));--> statement-breakpoint
CREATE INDEX "guests_tenant_phone_idx" ON "guests" USING btree ("tenant_id","phone");--> statement-breakpoint
CREATE INDEX "guests_tenant_name_idx" ON "guests" USING btree ("tenant_id",lower("full_name"));--> statement-breakpoint
CREATE INDEX "payments_booking_idx" ON "payments" USING btree ("tenant_id","booking_id");--> statement-breakpoint
CREATE INDEX "payments_tenant_paid_at_idx" ON "payments" USING btree ("tenant_id","paid_at");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_provider_ref_key" ON "payments" USING btree ("provider","provider_payment_id") WHERE "payments"."provider_payment_id" is not null;--> statement-breakpoint
CREATE INDEX "expenses_tenant_date_idx" ON "expenses" USING btree ("tenant_id","expense_date");--> statement-breakpoint
CREATE INDEX "expenses_property_idx" ON "expenses" USING btree ("tenant_id","property_id","expense_date");--> statement-breakpoint
CREATE UNIQUE INDEX "housekeeping_one_checkout_clean_per_booking" ON "housekeeping_tasks" USING btree ("booking_id") WHERE "housekeeping_tasks"."task_type" = 'checkout_clean' and "housekeeping_tasks"."booking_id" is not null;--> statement-breakpoint
CREATE INDEX "housekeeping_tasks_due_idx" ON "housekeeping_tasks" USING btree ("tenant_id","due_date","status");--> statement-breakpoint
CREATE INDEX "housekeeping_tasks_assignee_idx" ON "housekeeping_tasks" USING btree ("tenant_id","assigned_to_user_id","status");--> statement-breakpoint
CREATE INDEX "maintenance_tasks_status_idx" ON "maintenance_tasks" USING btree ("tenant_id","status","priority");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_blocks_feed_uid_key" ON "inventory_blocks" USING btree ("calendar_feed_id","external_uid") WHERE "inventory_blocks"."calendar_feed_id" is not null;--> statement-breakpoint
CREATE INDEX "inventory_blocks_unit_dates_idx" ON "inventory_blocks" USING btree ("tenant_id","unit_id","start_date","end_date");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_claims_booking_key" ON "inventory_claims" USING btree ("booking_id") WHERE "inventory_claims"."booking_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_claims_block_key" ON "inventory_claims" USING btree ("block_id") WHERE "inventory_claims"."block_id" is not null;--> statement-breakpoint
CREATE INDEX "pricing_logs_unit_date_idx" ON "pricing_logs" USING btree ("tenant_id","unit_id","date","created_at");--> statement-breakpoint
CREATE INDEX "pricing_rules_active_idx" ON "pricing_rules" USING btree ("tenant_id","is_active","priority");--> statement-breakpoint
CREATE INDEX "competitor_properties_tenant_idx" ON "competitor_properties" USING btree ("tenant_id","is_active");--> statement-breakpoint
CREATE INDEX "competitor_rates_date_idx" ON "competitor_rates" USING btree ("tenant_id","stay_date");--> statement-breakpoint
CREATE INDEX "market_data_lookup_idx" ON "market_data" USING btree ("tenant_id","market_key","metric","period_date");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_dedupe_key" ON "notifications" USING btree ("tenant_id","user_id","channel","dedupe_key") WHERE "notifications"."dedupe_key" is not null;--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("tenant_id","user_id","status","created_at");