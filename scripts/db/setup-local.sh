#!/usr/bin/env bash
# Creates the local development and test databases and roles (idempotent).
# Usage: ADMIN_URL=postgresql://postgres:postgres-local-only@localhost:5432/postgres scripts/db/setup-local.sh
# The passwords below are for LOCAL development only. Use strong, unique passwords elsewhere.
set -euo pipefail
cd "$(dirname "$0")"
ADMIN_URL="${ADMIN_URL:-postgresql://postgres:postgres-local-only@localhost:5432/postgres}"
OWNER_PASSWORD="${OWNER_PASSWORD:-owner-local-only}"
APP_PASSWORD="${APP_PASSWORD:-app-local-only}"
AUTH_PASSWORD="${AUTH_PASSWORD:-auth-local-only}"
PLATFORM_PASSWORD="${PLATFORM_PASSWORD:-platform-local-only}"
for db in ${DB_NAMES:-bloomstone bloomstone_test}; do
  psql "$ADMIN_URL" -q -v owner_password="$OWNER_PASSWORD" -v app_password="$APP_PASSWORD" -v auth_password="$AUTH_PASSWORD" \
    -v platform_password="$PLATFORM_PASSWORD" \
    -v db_name="$db" -f bootstrap.sql
  echo "Database '$db' ready."
done
