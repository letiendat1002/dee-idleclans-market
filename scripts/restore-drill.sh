#!/usr/bin/env bash
#
# Restore the newest backup into a scratch database and report what came back.
#
# A backup nobody restored is a guess. This runs the real dump through the real
# server, checks that the tables the bot depends on came back with rows, and drops
# the scratch database again. Run it monthly (docs/GITHUB-SETUP.md, OPERATIONS).
#
# Usage: scripts/restore-drill.sh [dump.sql.gz.gpg|dump.sql.gz]
#   With no argument the newest local dump in $BACKUP_DIR is used. Set
#   DRILL_FROM_REMOTE=1 to copy the newest remote dump down first. Encrypted
#   .gpg dumps are decrypted through GPG and piped straight into gunzip, never
#   written to disk; the private key for the backup recipient must be available
#   to the drill user (its GPG keyring, honouring GNUPGHOME). Plain .sql.gz is
#   accepted only for the transition so dumps written before encryption restore.
set -euo pipefail

CONTAINER=${CONTAINER:-dee-idleclans-helper-postgres}
DB_USER=${DB_USER:-idleclans}
DB_NAME=${DB_NAME:-idleclans_drill}
BACKUP_DIR=${BACKUP_DIR:-$HOME/backups/idleclans}
KEEP_DRILL=${KEEP_DRILL:-0}
mkdir -p "$BACKUP_DIR"

log() { printf '%s %s\n' "$(date -Is)" "$*"; }

dump=${1:-}
if [ "${DRILL_FROM_REMOTE:-0}" = "1" ]; then
  : "${RCLONE_REMOTE:?RCLONE_REMOTE is not set}"
  mkdir -p "$BACKUP_DIR/drill"
  rclone copy "$RCLONE_REMOTE/daily" "$BACKUP_DIR/drill" \
    --include "idleclans-*.sql.gz.gpg" --include "idleclans-*.sql.gz" --max-age 7d --log-level ERROR
  BACKUP_DIR="$BACKUP_DIR/drill"
fi
if [ -z "$dump" ]; then
  # shellcheck disable=SC2012  # dump names are generated, not user input
  dump=$(ls -1t "$BACKUP_DIR"/idleclans-*.sql.gz.gpg "$BACKUP_DIR"/idleclans-*.sql.gz 2>/dev/null | head -1 || true)
fi
if [ -z "$dump" ] || [ ! -f "$dump" ]; then
  log "FAIL no dump found in $BACKUP_DIR"
  exit 1
fi

log "checking $dump"
if [[ "$dump" == *.gpg ]]; then
  if ! command -v gpg >/dev/null 2>&1; then
    log "FAIL gpg is not installed; cannot decrypt $dump"
    exit 1
  fi
  if ! gpg --batch --quiet --no-tty --decrypt "$dump" | gzip -t; then
    log "FAIL cannot decrypt or verify $dump; the private key for the backup recipient must be in the drill user's GPG keyring"
    exit 1
  fi
elif ! gzip -t "$dump"; then
  log "FAIL cannot verify $dump"
  exit 1
fi

# The dump is piped in, never written to disk again: a 19 MB gunzip is cheap but
# the /tmp copy is not worth the disk on the host that also holds the database.
log "restoring into $DB_NAME"
docker exec -i "$CONTAINER" psql -U "$DB_USER" -d postgres -q \
  -c "DROP DATABASE IF EXISTS \"$DB_NAME\";" -c "CREATE DATABASE \"$DB_NAME\";"
if [[ "$dump" == *.gpg ]]; then
  if ! gpg --batch --quiet --no-tty --decrypt "$dump" | gunzip -c | docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -q \
    -v ON_ERROR_STOP=1 -o /dev/null; then
    log "FAIL restoring $dump"
    exit 1
  fi
elif ! gunzip -c "$dump" | docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -q \
  -v ON_ERROR_STOP=1 -o /dev/null; then
  log "FAIL restoring $dump"
  exit 1
fi

# Exact counts, not pg_stat estimates: a fresh restore has no statistics yet and
# would read zero for every table.
count() {
  docker exec -i "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -tA -c "SELECT count(*) FROM $1;"
}
items=$(count items)
snapshots=$(count price_snapshots)
migrations=$(count schema_migrations)
log "restored: items=$items price_snapshots=$snapshots schema_migrations=$migrations"

fail=0
for pair in "items:$items" "price_snapshots:$snapshots" "schema_migrations:$migrations"; do
  name=${pair%%:*}; count=${pair#*:}
  if [ "${count:-0}" -gt 0 ] 2>/dev/null; then
    log "  ok $name=$count"
  else
    log "  FAIL $name is empty"
    fail=1
  fi
done

if [ "$KEEP_DRILL" != "1" ]; then
  docker exec -i "$CONTAINER" psql -U "$DB_USER" -d postgres -q \
    -c "DROP DATABASE IF EXISTS \"$DB_NAME\";"
  log "drill database dropped"
else
  log "drill database kept, drop it with: DROP DATABASE \"$DB_NAME\";"
fi

[ "$fail" = "0" ] || exit 1
# watchdog.sh reads this stamp: a drill that stops happening is a gap, not a
# false alarm, so a passing run has to leave a mark.
date -Is > "$BACKUP_DIR/.last-drill"
log "restore drill passed"
