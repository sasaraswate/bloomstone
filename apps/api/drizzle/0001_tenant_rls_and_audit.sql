-- Tenant isolation (ADR 0002) and append-only audit log (ADR 0004).
-- Hand-written migration: review carefully; it defines the security boundary.

-- Current tenant for this transaction, set by withTenant() via set_config(..., true).
-- Missing or empty setting => NULL => every tenant policy evaluates to false (no rows).
CREATE FUNCTION app_current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint

-- tenants: the app may read and update only its own tenant; never insert or delete.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenants_select ON tenants FOR SELECT
  USING (id = app_current_tenant_id());--> statement-breakpoint
CREATE POLICY tenants_update ON tenants FOR UPDATE
  USING (id = app_current_tenant_id())
  WITH CHECK (id = app_current_tenant_id());--> statement-breakpoint

-- tenant_memberships: full access, but only inside the current tenant.
ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_memberships_isolation ON tenant_memberships FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint

-- users: visible only if they are a member of the current tenant. Creating and editing
-- users is a platform operation (sign-up/auth, a later milestone), not a tenant one.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY users_select_members ON users FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM tenant_memberships m
    WHERE m.user_id = users.id AND m.tenant_id = app_current_tenant_id()
  ));--> statement-breakpoint

-- audit_logs: insert and read within the current tenant only.
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY audit_logs_select ON audit_logs FOR SELECT
  USING (tenant_id = app_current_tenant_id());--> statement-breakpoint
CREATE POLICY audit_logs_insert ON audit_logs FOR INSERT
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint

-- Append-only for every role, including the table owner.
CREATE FUNCTION audit_logs_reject_change() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% rejected)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint
CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_reject_change();--> statement-breakpoint
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_reject_change();
