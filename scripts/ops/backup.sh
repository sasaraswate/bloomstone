#!/usr/bin/env bash
# Database backup (docs/OPERATIONS.md). Run daily from cron on the server, e.g.
#   15 2 * * * BACKUP_DATABASE_URL=... BACKUP_DIR=/var/backups/bloomstone /opt/bloomstone/scripts/ops/backup.sh
#
#   BACKUP_DATABASE_URL  connection as the owner role (bloomstone_owner): it owns every table,
#                        so the dump is complete; it is not affected by row-level security
#   BACKUP_DIR           where dumps are written (default ./backups)
#   RETENTION_DAYS       local dumps older than this are deleted (default 14)
#   BACKUP_UPLOAD_CMD    optional: a command run with the dump's path as its argument, to copy
#                        it off the server (for example an rclone or aws-cli call). Off-site
#                        storage is a cost decision, see docs/OPERATIONS.md.
#
# Writes <dir>/bloomstone-<UTC time>.dump (pg_dump custom format, compressed) and a
# .sha256 next to it. Exits non-zero on any failure, so cron mail or a monitor notices.
set -euo pipefail
: "${BACKUP_DATABASE_URL:?set BACKUP_DATABASE_URL (owner role)}"
dir="${BACKUP_DIR:-./backups}"
keep="${RETENTION_DAYS:-14}"
mkdir -p "$dir"
umask 077
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$dir/bloomstone-$stamp.dump"
tmp="$file.partial"

# A dump from a newer pg_dump can contain settings an older server cannot restore
# (pg_dump 17 writes "SET transaction_timeout", unknown to PostgreSQL 16). Use the client
# tools of the server's major version, as the Compose backup service (postgres:16) does.
client_major="$(pg_dump --version | sed -E 's/[^0-9]*([0-9]+).*/\1/')"
server_major="$(psql "$BACKUP_DATABASE_URL" -XAtqc 'show server_version_num' | cut -c1-2)"
if [[ "$client_major" != "$server_major" ]]; then
  echo "pg_dump is version $client_major but the server is version $server_major; use pg_dump $server_major" >&2
  exit 1
fi

pg_dump --format=custom --compress=6 --no-password --file="$tmp" "$BACKUP_DATABASE_URL"
# A dump that cannot be listed is not a backup.
pg_restore --list "$tmp" >/dev/null
mv "$tmp" "$file"
(cd "$dir" && sha256sum "$(basename "$file")" >"$(basename "$file").sha256")
echo "backup written: $file ($(du -h "$file" | cut -f1))"

if [[ -n "${BACKUP_UPLOAD_CMD:-}" ]]; then
  # shellcheck disable=SC2086
  $BACKUP_UPLOAD_CMD "$file"
  echo "uploaded: $file"
fi

find "$dir" -maxdepth 1 -name 'bloomstone-*.dump*' -type f -mtime +"$keep" -print -delete
