CREATE TYPE "public"."channel_credential_kind" AS ENUM('api_key', 'access_token', 'webhook_secret');--> statement-breakpoint
CREATE TABLE "channel_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel_account_id" uuid NOT NULL,
	"kind" "channel_credential_kind" NOT NULL,
	"field_key" text NOT NULL,
	"encrypted_value" text NOT NULL,
	"hint" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_credentials_account_field_key" UNIQUE("channel_account_id","field_key"),
	CONSTRAINT "channel_credentials_value_encrypted" CHECK ("channel_credentials"."encrypted_value" like 'v1.%')
);
--> statement-breakpoint
ALTER TABLE "webhook_events" DROP CONSTRAINT "webhook_events_provider_event_key";--> statement-breakpoint
ALTER TABLE "channel_accounts" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "channel_accounts" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD COLUMN "result" jsonb;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD COLUMN "trigger" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_jobs" ADD COLUMN "requested_by" uuid;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD COLUMN "channel_account_id" uuid;--> statement-breakpoint
ALTER TABLE "channel_credentials" ADD CONSTRAINT "channel_credentials_account_fk" FOREIGN KEY ("tenant_id","channel_account_id") REFERENCES "public"."channel_accounts"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_account_fk" FOREIGN KEY ("tenant_id","channel_account_id") REFERENCES "public"."channel_accounts"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sync_jobs_account_idx" ON "sync_jobs" USING btree ("tenant_id","channel_account_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_events_provider_event_key" ON "webhook_events" USING btree ("provider","event_id") WHERE "webhook_events"."channel_account_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_events_account_event_key" ON "webhook_events" USING btree ("channel_account_id","event_id") WHERE "webhook_events"."channel_account_id" is not null;--> statement-breakpoint

-- ===== Playbook Prompt 11: channel connector framework (hand-written security part) =======

ALTER TABLE "channel_credentials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "channel_credentials_tenant_isolation" ON "channel_credentials" FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint

-- 1. Worker: claim channel sync jobs that are due, across tenants. A claimed job is marked
--    running with a lease (run_after pushed forward); a worker that dies leaves the job to be
--    reclaimed when the lease runs out. attempts counts claims. The job itself then runs
--    inside withTenant(tenant_id).
CREATE FUNCTION app_claim_due_sync_jobs(p_limit integer, p_lease_seconds integer)
RETURNS TABLE (tenant_id uuid, job_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid limit' USING ERRCODE = 'check_violation';
  END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds < 30 OR p_lease_seconds > 3600 THEN
    RAISE EXCEPTION 'invalid lease' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY
  UPDATE sync_jobs j
     SET status = 'running',
         attempts = j.attempts + 1,
         started_at = now(),
         run_after = now() + make_interval(secs => p_lease_seconds),
         updated_at = now()
   WHERE j.id IN (
     SELECT s.id FROM sync_jobs s
       JOIN tenants t ON t.id = s.tenant_id
       JOIN channel_accounts a ON a.tenant_id = s.tenant_id AND a.id = s.channel_account_id
      WHERE s.status IN ('queued', 'failed', 'running')
        AND s.run_after <= now()
        AND s.attempts < s.max_attempts
        AND a.status <> 'disabled'
        AND t.status IN ('trial', 'active')
      ORDER BY s.run_after
      LIMIT p_limit
      FOR UPDATE OF s SKIP LOCKED)
  RETURNING j.tenant_id, j.id;
END
$$;--> statement-breakpoint

-- 2. Webhook receiver (public route): which workspace owns this channel account? Only for
--    accounts that are not disabled, in open workspaces. Returns no secrets; the receiver
--    then reads the encrypted signing secret inside withTenant(tenant_id).
CREATE FUNCTION app_channel_account_for_webhook(p_account_id uuid)
RETURNS TABLE (tenant_id uuid, channel_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.tenant_id, a.channel_key
    FROM channel_accounts a JOIN tenants t ON t.id = a.tenant_id
   WHERE a.id = p_account_id
     AND a.status <> 'disabled'
     AND t.status IN ('trial', 'active')
$$;--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app_claim_due_sync_jobs(integer, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_channel_account_for_webhook(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_claim_due_sync_jobs(integer, integer) TO bloomstone_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_channel_account_for_webhook(uuid) TO bloomstone_app;
