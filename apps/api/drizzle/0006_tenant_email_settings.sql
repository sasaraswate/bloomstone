CREATE TABLE "tenant_email_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"provider" text DEFAULT 'custom' NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"security" text NOT NULL,
	"username" text,
	"password_encrypted" text,
	"from_email" text NOT NULL,
	"from_name" text,
	"reply_to" text,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_error" text,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_email_settings_port" CHECK ("tenant_email_settings"."port" between 1 and 65535),
	CONSTRAINT "tenant_email_settings_security" CHECK ("tenant_email_settings"."security" in ('tls', 'starttls', 'none'))
);
--> statement-breakpoint
ALTER TABLE "tenant_email_settings" ADD CONSTRAINT "tenant_email_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_email_settings" ADD CONSTRAINT "tenant_email_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Workspace SMTP settings are tenant data: same isolation policy as every tenant table.
ALTER TABLE "tenant_email_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_email_settings_tenant_isolation" ON "tenant_email_settings" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
