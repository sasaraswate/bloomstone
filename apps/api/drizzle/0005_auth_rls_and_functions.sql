-- Playbook Prompt 4: authentication tables, invitations and the three cross-tenant
-- operations the request-serving app role is allowed to perform. Hand-written.
--
-- Requires the bloomstone_auth role (scripts/db/bootstrap.sql). Re-run the bootstrap on
-- databases created before Prompt 4.

-- 1. Auth tables: only the auth role may touch them. The app role never sees password
--    hashes, session tokens or reset tokens. (Default privileges granted it access.)
REVOKE ALL ON auth_sessions, auth_accounts, auth_verifications FROM bloomstone_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON users, auth_sessions, auth_accounts, auth_verifications TO bloomstone_auth;--> statement-breakpoint
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE auth_accounts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE auth_verifications ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY auth_sessions_auth_role ON auth_sessions FOR ALL TO bloomstone_auth USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY auth_accounts_auth_role ON auth_accounts FOR ALL TO bloomstone_auth USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY auth_verifications_auth_role ON auth_verifications FOR ALL TO bloomstone_auth USING (true) WITH CHECK (true);--> statement-breakpoint
-- Users are global identities managed by the auth library (sign-up, profile updates).
CREATE POLICY users_auth_role ON users FOR ALL TO bloomstone_auth USING (true) WITH CHECK (true);--> statement-breakpoint

-- 2. Invitations: ordinary tenant-owned table.
ALTER TABLE tenant_invitations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_invitations_tenant_isolation ON tenant_invitations FOR ALL
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());--> statement-breakpoint

-- 3. Cross-tenant operations. Each is SECURITY DEFINER (runs as the table owner, so RLS
--    does not apply), does exactly one narrowly-validated thing, and is callable only by
--    the app role. The API passes the user id from a verified session, never from the browser.

-- 3a. Which tenants does this user belong to? (login, tenant switcher)
CREATE FUNCTION app_user_tenants(p_user_id uuid)
RETURNS TABLE (tenant_id uuid, name text, slug text, role membership_role, is_demo boolean, status tenant_status)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.name, t.slug, m.role, t.is_demo, t.status
    FROM tenant_memberships m JOIN tenants t ON t.id = m.tenant_id
   WHERE m.user_id = p_user_id AND t.status <> 'closed'
   ORDER BY t.name, t.id
$$;--> statement-breakpoint

-- 3b. Onboarding: create a workspace with the caller as owner, on a trial.
CREATE FUNCTION app_create_tenant(
  p_user_id uuid, p_name text, p_slug text, p_country char(2), p_currency char(3),
  p_time_zone text, p_plan_code text, p_trial_days integer, p_request_id text
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_tenant uuid;
  v_plan uuid;
  v_owned integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'unknown user' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF p_trial_days IS NULL OR p_trial_days < 0 OR p_trial_days > 90 THEN
    RAISE EXCEPTION 'invalid trial length' USING ERRCODE = 'check_violation';
  END IF;
  -- Abuse limit: one person cannot create unlimited workspaces.
  SELECT count(*) INTO v_owned FROM tenant_memberships WHERE user_id = p_user_id AND role = 'owner';
  IF v_owned >= 10 THEN
    RAISE EXCEPTION 'workspace limit reached' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO tenants (name, slug, status, country_code, default_currency, default_time_zone)
  VALUES (p_name, p_slug, 'trial', p_country, p_currency, p_time_zone)
  RETURNING id INTO v_tenant;

  INSERT INTO tenant_memberships (tenant_id, user_id, role) VALUES (v_tenant, p_user_id, 'owner');

  SELECT id INTO v_plan FROM plans WHERE code = p_plan_code AND is_active;
  IF v_plan IS NOT NULL THEN
    INSERT INTO subscriptions (tenant_id, plan_id, status, trial_ends_at, current_period_start, current_period_end)
    VALUES (v_tenant, v_plan, 'trialing', now() + make_interval(days => p_trial_days), now(),
            now() + make_interval(days => p_trial_days));
  END IF;

  INSERT INTO audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, after, request_id)
  VALUES (v_tenant, p_user_id, 'tenant.created', 'tenant', v_tenant,
          jsonb_build_object('name', p_name, 'slug', p_slug, 'country', p_country,
                             'currency', p_currency, 'timeZone', p_time_zone, 'plan', p_plan_code),
          p_request_id);
  RETURN v_tenant;
END
$$;--> statement-breakpoint

-- 3c. Look up an invitation by the hash of its secret token (the invitee is not yet a
--     member, so RLS would hide it). Returns nothing for an unknown token.
CREATE FUNCTION app_invitation_preview(p_token_hash text)
RETURNS TABLE (tenant_name text, email text, role membership_role, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.name, i.email, i.role,
         CASE WHEN i.revoked_at IS NOT NULL THEN 'revoked'
              WHEN i.accepted_at IS NOT NULL THEN 'used'
              WHEN i.expires_at <= now() THEN 'expired'
              ELSE 'open' END
    FROM tenant_invitations i JOIN tenants t ON t.id = i.tenant_id
   WHERE i.token_hash = p_token_hash AND t.status <> 'closed'
$$;--> statement-breakpoint

-- 3d. Accept an invitation. The signed-in user's email must match the invited email.
CREATE FUNCTION app_accept_invitation(p_token_hash text, p_user_id uuid, p_request_id text)
RETURNS TABLE (outcome text, tenant_id uuid, role membership_role)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  inv tenant_invitations%ROWTYPE;
  v_email text;
  v_membership uuid;
BEGIN
  SELECT * INTO inv FROM tenant_invitations i WHERE i.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM tenants t WHERE t.id = inv.tenant_id AND t.status = 'closed') THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::membership_role; RETURN;
  END IF;
  IF inv.revoked_at IS NOT NULL THEN
    RETURN QUERY SELECT 'revoked'::text, NULL::uuid, NULL::membership_role; RETURN;
  END IF;
  IF inv.accepted_at IS NOT NULL THEN
    RETURN QUERY SELECT 'used'::text, NULL::uuid, NULL::membership_role; RETURN;
  END IF;
  IF inv.expires_at <= now() THEN
    RETURN QUERY SELECT 'expired'::text, NULL::uuid, NULL::membership_role; RETURN;
  END IF;
  SELECT u.email INTO v_email FROM users u WHERE u.id = p_user_id;
  IF v_email IS NULL OR lower(v_email) <> lower(inv.email) THEN
    RETURN QUERY SELECT 'email_mismatch'::text, NULL::uuid, NULL::membership_role; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.tenant_id = inv.tenant_id AND m.user_id = p_user_id) THEN
    RETURN QUERY SELECT 'already_member'::text, inv.tenant_id, NULL::membership_role; RETURN;
  END IF;

  INSERT INTO tenant_memberships (tenant_id, user_id, role)
  VALUES (inv.tenant_id, p_user_id, inv.role) RETURNING id INTO v_membership;
  UPDATE tenant_invitations SET accepted_at = now(), accepted_by_user_id = p_user_id, updated_at = now()
   WHERE id = inv.id;
  INSERT INTO audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, after, request_id)
  VALUES (inv.tenant_id, p_user_id, 'member.joined', 'membership', v_membership,
          jsonb_build_object('role', inv.role, 'invitationId', inv.id), p_request_id);
  RETURN QUERY SELECT 'accepted'::text, inv.tenant_id, inv.role;
END
$$;--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app_user_tenants(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_create_tenant(uuid, text, text, char, char, text, text, integer, text) FROM PUBLIC;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_invitation_preview(text) FROM PUBLIC;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_accept_invitation(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_user_tenants(uuid) TO bloomstone_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_create_tenant(uuid, text, text, char, char, text, text, integer, text) TO bloomstone_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_invitation_preview(text) TO bloomstone_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_accept_invitation(text, uuid, text) TO bloomstone_app;
