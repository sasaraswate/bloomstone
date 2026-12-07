ALTER TABLE "expenses" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ADD COLUMN "inspected_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ADD CONSTRAINT "housekeeping_tasks_inspected_by_user_id_users_id_fk" FOREIGN KEY ("inspected_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ADD CONSTRAINT "housekeeping_tasks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_vendor_length" CHECK ("expenses"."vendor" is null or length("expenses"."vendor") <= 120);--> statement-breakpoint
ALTER TABLE "housekeeping_tasks" ADD CONSTRAINT "housekeeping_checkout_clean_booking" CHECK ("housekeeping_tasks"."task_type" <> 'checkout_clean' or "housekeeping_tasks"."booking_id" is not null);--> statement-breakpoint

-- Checkout cleaning tasks follow confirmed reservations (playbook Prompt 12).
-- Runs in the same transaction as every booking write (API, channel imports, webhooks, seed),
-- so no code path can forget it. The partial unique index
-- housekeeping_one_checkout_clean_per_booking makes it idempotent: repeated webhooks or
-- status changes update the one task, never add a second.
--   confirmed / checked_in / checked_out → one checkout_clean due on the check-out date.
--     A task nobody has started (pending/assigned) follows date and unit changes; a cancelled
--     one is reopened. Started or finished tasks are left alone.
--   cancelled / no_show → an unstarted task is cancelled.
--   Stays that ended more than a day before today get no new task (history imports).
CREATE FUNCTION app_booking_checkout_clean() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.status IN ('confirmed', 'checked_in', 'checked_out') THEN
    IF NEW.check_out < current_date - 1 AND NOT EXISTS (
      SELECT 1 FROM housekeeping_tasks h
       WHERE h.booking_id = NEW.id AND h.task_type = 'checkout_clean'
    ) THEN
      RETURN NULL;
    END IF;
    INSERT INTO housekeeping_tasks (tenant_id, unit_id, booking_id, task_type, status, due_date)
    VALUES (NEW.tenant_id, NEW.unit_id, NEW.id, 'checkout_clean', 'pending', NEW.check_out)
    ON CONFLICT (booking_id) WHERE task_type = 'checkout_clean' AND booking_id IS NOT NULL
    DO UPDATE SET
      unit_id = EXCLUDED.unit_id,
      due_date = EXCLUDED.due_date,
      status = CASE
        WHEN housekeeping_tasks.status <> 'cancelled' THEN housekeeping_tasks.status
        WHEN housekeeping_tasks.assigned_to_user_id IS NULL THEN 'pending'::housekeeping_status
        ELSE 'assigned'::housekeeping_status
      END,
      updated_at = now()
    WHERE housekeeping_tasks.status IN ('pending', 'assigned', 'cancelled')
      AND (housekeeping_tasks.unit_id, housekeeping_tasks.due_date, housekeeping_tasks.status)
          IS DISTINCT FROM (EXCLUDED.unit_id, EXCLUDED.due_date, housekeeping_tasks.status)
          OR housekeeping_tasks.status = 'cancelled';
  ELSIF NEW.status IN ('cancelled', 'no_show') THEN
    UPDATE housekeeping_tasks h
       SET status = 'cancelled', updated_at = now()
     WHERE h.tenant_id = NEW.tenant_id AND h.booking_id = NEW.id
       AND h.task_type = 'checkout_clean' AND h.status IN ('pending', 'assigned');
  END IF;
  RETURN NULL;
END $$;--> statement-breakpoint

CREATE TRIGGER bookings_checkout_clean
AFTER INSERT OR UPDATE OF status, unit_id, check_out ON bookings
FOR EACH ROW EXECUTE FUNCTION app_booking_checkout_clean();--> statement-breakpoint

-- One-time backfill for reservations that already exist (adds tasks only, changes nothing else).
INSERT INTO housekeeping_tasks (tenant_id, unit_id, booking_id, task_type, status, due_date)
SELECT b.tenant_id, b.unit_id, b.id, 'checkout_clean', 'pending', b.check_out
  FROM bookings b
 WHERE b.status IN ('confirmed', 'checked_in')
   AND b.check_out >= current_date - 1
ON CONFLICT (booking_id) WHERE task_type = 'checkout_clean' AND booking_id IS NOT NULL DO NOTHING;
