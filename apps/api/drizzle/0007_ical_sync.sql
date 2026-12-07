ALTER TABLE "calendar_feeds" ADD COLUMN "url_host" text;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD COLUMN "url_fingerprint" text;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD COLUMN "source_key" text;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD COLUMN "etag" text;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD COLUMN "last_modified" text;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD COLUMN "last_http_status" integer;--> statement-breakpoint
ALTER TABLE "calendar_sync_runs" ADD COLUMN "trigger" text DEFAULT 'scheduled' NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_sync_runs" ADD COLUMN "events_skipped" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_sync_runs" ADD COLUMN "not_modified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_sync_runs" ADD COLUMN "changes" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_feeds_unit_url_key" ON "calendar_feeds" USING btree ("tenant_id","unit_id","url_fingerprint") WHERE "calendar_feeds"."url_fingerprint" is not null and "calendar_feeds"."status" <> 'revoked';--> statement-breakpoint
-- Import URLs are now stored encrypted; any plain-text URL from before this migration is
-- unusable, so such feeds are paused (none exist outside development).
UPDATE "calendar_feeds" SET "status" = 'paused'
 WHERE "direction" = 'import' AND "url" IS NOT NULL AND "url" NOT LIKE 'v1.%';--> statement-breakpoint

-- Cross-tenant operations for iCal (SECURITY DEFINER, narrowly scoped, app role only).

-- 1. Scheduler: claim import feeds that are due, across tenants. Each claimed feed gets a
--    lease (next_run_at pushed forward) so another API instance does not sync it at the
--    same time; the sync itself then runs inside withTenant(tenant_id).
CREATE FUNCTION app_claim_due_calendar_feeds(p_limit integer, p_lease_seconds integer)
RETURNS TABLE (tenant_id uuid, feed_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid limit' USING ERRCODE = 'check_violation';
  END IF;
  IF p_lease_seconds IS NULL OR p_lease_seconds < 30 OR p_lease_seconds > 3600 THEN
    RAISE EXCEPTION 'invalid lease' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY
  UPDATE calendar_feeds f
     SET next_run_at = now() + make_interval(secs => p_lease_seconds)
   WHERE f.id IN (
     SELECT c.id FROM calendar_feeds c JOIN tenants t ON t.id = c.tenant_id
      WHERE c.direction = 'import'
        AND c.status IN ('active', 'error')
        AND (c.next_run_at IS NULL OR c.next_run_at <= now())
        AND t.status IN ('trial', 'active')
      ORDER BY c.next_run_at NULLS FIRST
      LIMIT p_limit
      FOR UPDATE OF c SKIP LOCKED)
  RETURNING f.tenant_id, f.id;
END
$$;--> statement-breakpoint

-- 2. Public export URL: find the export feed for a token hash. Returns nothing for revoked
--    feeds or closed/suspended workspaces. Also records when the feed was last read
--    (at most once a minute) so the owner can see that the other site is polling it.
CREATE FUNCTION app_export_feed_by_token(p_token_hash text)
RETURNS TABLE (tenant_id uuid, feed_id uuid, unit_id uuid, source_key text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;
  RETURN QUERY
  UPDATE calendar_feeds f
     SET last_success_at = CASE
           WHEN f.last_success_at IS NULL OR f.last_success_at < now() - interval '1 minute'
           THEN now() ELSE f.last_success_at END
    FROM tenants t
   WHERE f.export_token_hash = p_token_hash
     AND f.direction = 'export'
     AND f.status = 'active'
     AND t.id = f.tenant_id
     AND t.status IN ('trial', 'active')
  RETURNING f.tenant_id, f.id, f.unit_id, f.source_key;
END
$$;--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app_claim_due_calendar_feeds(integer, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_export_feed_by_token(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_claim_due_calendar_feeds(integer, integer) TO bloomstone_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_export_feed_by_token(text) TO bloomstone_app;
