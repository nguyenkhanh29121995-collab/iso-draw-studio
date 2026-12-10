#!/bin/sh
# Restore drill: load a backup into a scratch database next to the real one, show what is inside,
# then drop it. Nothing in the live "isodraw" database is touched.
#   scripts/restore-check.sh                      # newest ./backups/isodraw-*.sql.gz
#   scripts/restore-check.sh backups/isodraw-2026-12-01_0300.sql.gz
set -eu
f="${1:-$(ls -1t backups/isodraw-*.sql.gz 2>/dev/null | head -n 1)}"
[ -n "$f" ] && [ -f "$f" ] || { echo "No backup file found (looked in ./backups)"; exit 1; }
echo "Checking $f ($(du -h "$f" | cut -f1))"
gzip -t "$f"
q() { docker compose exec -T db psql -U isodraw -v ON_ERROR_STOP=1 "$@"; }
q -q -d isodraw -c 'DROP DATABASE IF EXISTS isodraw_restore_check' -c 'CREATE DATABASE isodraw_restore_check' >/dev/null 2>&1 \
  || { q -q -d isodraw -c 'DROP DATABASE IF EXISTS isodraw_restore_check'; q -q -d isodraw -c 'CREATE DATABASE isodraw_restore_check'; }
gunzip -c "$f" | q -q -d isodraw_restore_check >/dev/null
echo "Restored OK. Contents:"
q -d isodraw_restore_check -c "select (select count(*) from users) as users, (select count(*) from projects where deleted_at is null) as projects, (select count(*) from project_versions) as versions, (select max(updated_at) from projects) as newest_change"
q -q -d isodraw -c 'DROP DATABASE IF EXISTS isodraw_restore_check'
echo "Scratch database dropped."
