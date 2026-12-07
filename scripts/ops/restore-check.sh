#!/usr/bin/env bash
# Proves a backup can be restored (docs/OPERATIONS.md). Restores a dump into a scratch
# database, compares every table's row count with the source, checks the migration
# history, then drops the scratch database. Never touches the source database.
#
#   restore-check.sh <dump file>
#   ADMIN_URL         a role that may create and drop databases (e.g. postgres)
#   SOURCE_URL        optional: the database the dump came from, to compare row counts
#                     (only meaningful right after the backup, before new writes)
#   SCRATCH_DB        default bloomstone_restore_check (must not be a real database name)
set -euo pipefail
dump="${1:?usage: restore-check.sh <dump file>}"
: "${ADMIN_URL:?set ADMIN_URL (a role allowed to create databases)}"
scratch="${SCRATCH_DB:-bloomstone_restore_check}"
case "$scratch" in bloomstone | bloomstone_test) echo "refusing: $scratch is a real database" >&2; exit 2 ;; esac

if [[ -f "$dump.sha256" ]]; then (cd "$(dirname "$dump")" && sha256sum --check --quiet "$(basename "$dump").sha256"); fi

scratch_url() { # same server and credentials as ADMIN_URL, other database
  local base="${ADMIN_URL%%\?*}" query=""
  [[ "$ADMIN_URL" == *\?* ]] && query="?${ADMIN_URL#*\?}"
  base="$(sed -E 's#^([a-z]+://[^/]*)(/.*)?$#\1#' <<<"$base")"
  echo "$base/$1$query"
}
counts() { # "table rows" for every table, sorted
  psql "$1" -At -F' ' -c "select format('%I.%I', schemaname, relname) from pg_stat_user_tables order by 1" |
    while read -r t; do echo "$t $(psql "$1" -Atc "select count(*) from $t")"; done
}

psql "$ADMIN_URL" -qc "drop database if exists \"$scratch\""
psql "$ADMIN_URL" -qc "create database \"$scratch\""
trap 'psql "$ADMIN_URL" -qc "drop database if exists \"$scratch\"" >/dev/null 2>&1 || true' EXIT
start=$(date +%s)
pg_restore --exit-on-error --no-password --dbname="$(scratch_url "$scratch")" "$dump"
echo "restored into $scratch in $(($(date +%s) - start)) s"

target="$(scratch_url "$scratch")"
tables=$(psql "$target" -Atc "select count(*) from pg_stat_user_tables")
migrations=$(psql "$target" -Atc "select count(*) from drizzle.__drizzle_migrations")
rls=$(psql "$target" -Atc "select count(*) from pg_class where relrowsecurity and relnamespace = 'public'::regnamespace")
echo "tables: $tables, migrations applied: $migrations, tables with row-level security: $rls"

if [[ -n "${SOURCE_URL:-}" ]]; then
  if diff <(counts "$SOURCE_URL") <(counts "$target") >/dev/null; then
    echo "row counts match the source for all $tables tables"
  else
    echo "ROW COUNTS DIFFER:" >&2
    diff <(counts "$SOURCE_URL") <(counts "$target") >&2 || true
    exit 1
  fi
fi
echo "restore check passed"
