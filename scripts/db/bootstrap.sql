-- One-time database bootstrap. Run as a PostgreSQL superuser (or your provider's admin
-- role), NOT by the application. Creates the two roles described in ADR 0002:
--
--   bloomstone_owner  owns the schema and runs migrations. Table owners are not subject
--                     to row-level security, so this role is the audited "platform" path
--                     (migrations, seeding, tenant creation). Never used for web requests.
--   bloomstone_app    used by the API for every request. Not an owner, no BYPASSRLS,
--                     so every tenant-owned table is filtered by RLS policies.
--   bloomstone_auth   used only by the authentication library (Better Auth) inside the
--                     API. Granted access to users and the auth_* tables (password hashes,
--                     sessions, reset tokens) and nothing else. The app role cannot read
--                     those tables.
--   bloomstone_platform used only for platform operations inside the API: super-admin
--                     screens, plan catalogue, subscriptions and payment-provider webhooks
--                     (playbook Prompt 13). Grants and policies are made by migration 0010.
--
-- Passwords are psql variables so they never live in this file:
--   psql -v owner_password=... -v app_password=... -v auth_password=... -v platform_password=... -v db_name=bloomstone -f bootstrap.sql
-- (docker-compose passes local-only development passwords.)

\set ON_ERROR_STOP on

SELECT format('CREATE ROLE bloomstone_owner LOGIN PASSWORD %L', :'owner_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bloomstone_owner') \gexec

SELECT format('CREATE ROLE bloomstone_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bloomstone_app') \gexec

SELECT format('CREATE ROLE bloomstone_auth LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', :'auth_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bloomstone_auth') \gexec

SELECT format('CREATE ROLE bloomstone_platform LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', :'platform_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bloomstone_platform') \gexec

SELECT format('CREATE DATABASE %I OWNER bloomstone_owner', :'db_name')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name') \gexec

\connect :db_name

-- Only the owner may create objects in the public schema.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO bloomstone_owner;
GRANT USAGE ON SCHEMA public TO bloomstone_app;
-- Table-level grants for the auth role are made by migration 0005 (auth tables only).
GRANT USAGE ON SCHEMA public TO bloomstone_auth;
GRANT USAGE ON SCHEMA public TO bloomstone_platform;

-- Tables created later by migrations are automatically usable by the app role.
-- Row-level security policies then decide which rows it can actually touch.
ALTER DEFAULT PRIVILEGES FOR ROLE bloomstone_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO bloomstone_app;
ALTER DEFAULT PRIVILEGES FOR ROLE bloomstone_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO bloomstone_app;

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- gen_random_uuid() on PG < 13; harmless on 16
