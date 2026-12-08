CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"rating" smallint,
	"message" text NOT NULL,
	"page" text,
	"status" text DEFAULT 'new' NOT NULL,
	"team_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_kind" CHECK ("feedback"."kind" in ('idea', 'problem', 'praise', 'question')),
	CONSTRAINT "feedback_status" CHECK ("feedback"."status" in ('new', 'reviewed', 'closed')),
	CONSTRAINT "feedback_rating" CHECK ("feedback"."rating" is null or "feedback"."rating" between 1 and 5),
	CONSTRAINT "feedback_message_length" CHECK (char_length("feedback"."message") between 1 and 2000),
	CONSTRAINT "feedback_page" CHECK ("feedback"."page" is null or "feedback"."page" ~ '^/[A-Za-z0-9/_\[\]-]{0,199}$')
);
--> statement-breakpoint
CREATE TABLE "product_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"props" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_events_name" CHECK ("product_events"."name" ~ '^[a-z_]+\.[a-z_]+$'),
	CONSTRAINT "product_events_props_small" CHECK (pg_column_size("product_events"."props") < 1024)
);
--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_events" ADD CONSTRAINT "product_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_tenant_idx" ON "feedback" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "feedback_status_idx" ON "feedback" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "product_events_tenant_idx" ON "product_events" USING btree ("tenant_id","occurred_at");--> statement-breakpoint
CREATE INDEX "product_events_name_idx" ON "product_events" USING btree ("name","occurred_at");--> statement-breakpoint

-- ===== Playbook Prompt 16: feedback and product analytics (hand-written security part) =====

ALTER TABLE "feedback" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "feedback_tenant_isolation" ON "feedback" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint
ALTER TABLE "product_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "product_events_tenant_isolation" ON "product_events" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint

-- Product events are a record of what happened: never edited afterwards.
CREATE TRIGGER product_events_append_only
  BEFORE UPDATE ON product_events
  FOR EACH ROW EXECUTE FUNCTION app_reject_change();--> statement-breakpoint

-- The Bloomstone team (platform role) reads feedback and triages it, and reads product events
-- for beta metrics. It may delete product events older than the retention period.
GRANT SELECT, UPDATE (status, team_note, updated_at) ON feedback TO bloomstone_platform;--> statement-breakpoint
GRANT SELECT, DELETE ON product_events TO bloomstone_platform;--> statement-breakpoint
CREATE POLICY feedback_platform ON feedback FOR ALL TO bloomstone_platform USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY product_events_platform ON product_events FOR ALL TO bloomstone_platform USING (true);
