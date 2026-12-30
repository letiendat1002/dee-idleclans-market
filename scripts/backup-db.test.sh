#!/usr/bin/env bash
#
# Drive the failure paths of backup-db.sh against stubs. A dump that fails, or
# one that writes a truncated gzip and calls it today's backup, is only noticed
# the day a restore is needed -- and by then the good copy is gone.
#
# Nothing here touches Docker, the network, rclone or the real backup directory:
# `docker`, `rclone` and `curl` are stubs and BACKUP_DIR points into a temp dir.
#
# Usage: bash scripts/backup-db.test.sh   (exit 0 = every case behaved)
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/dih-backup-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/backups"
stubs="$work/bin"

cat >"$stubs/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_DOCKER_LOG:?}"
if [ "${STUB_DUMP_HANG:-0}" = 1 ] && [[ "$*" == *"pg_dump"* ]] && [[ "$*" != *"price_daily"* ]]; then
  /usr/bin/sleep 2
fi
if [ -n "${STUB_DUMP_FAIL_TIMES:-}" ] && [[ "$*" == *"pg_dump"* ]] && [[ "$*" != *"price_daily"* ]]; then
  count=0
  [ -f "${STUB_DOCKER_FAIL_COUNT:?}" ] && read -r count <"${STUB_DOCKER_FAIL_COUNT}"
  count=$((count + 1))
  printf '%s\n' "$count" >"${STUB_DOCKER_FAIL_COUNT}"
  if [ "$count" -le "$STUB_DUMP_FAIL_TIMES" ]; then
    echo 'stub: pg_dump failed' >&2
    exit 1
  fi
fi
case "${STUB_DUMP_MODE:-ok}" in
  fail) echo 'stub: pg_dump failed' >&2; exit 1 ;;
esac
printf 'fake dump of %s\n' "${*: -1}"
STUB

cat >"$stubs/rclone" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_RCLONE_LOG:?}"
if [ "${1:-}" = lsf ]; then
  [ "${STUB_RCLONE_LSF_FAIL:-0}" = 1 ] && exit 7
  printf '%s\n' "${STUB_RCLONE_LSF:-}"
fi
exit 0
STUB

cat >"$stubs/curl" <<'STUB'
#!/usr/bin/env bash
[ "${STUB_CURL_OK:-0}" = 1 ] || exit 22
exit 0
STUB
cat >"$stubs/gzip" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_GZIP_LOG:?}"
if [ "${1:-}" = "-t" ]; then
  case "${2:-}" in
    *price_daily-*.sql.gz.part) exec "${REAL_GZIP:?}" "$@" ;;
  esac
  if [ "${STUB_GZIP_HANG:-0}" = 1 ]; then
    /usr/bin/sleep 2
  fi
  count=0
  [ -f "${STUB_GZIP_T_COUNT:?}" ] && read -r count <"${STUB_GZIP_T_COUNT}"
  count=$((count + 1))
  printf '%s\n' "$count" >"${STUB_GZIP_T_COUNT}"
  if [ "$count" -le "${STUB_GZIP_FAIL_VERIFY:-0}" ]; then
    echo 'stub: gzip verification failed' >&2
    exit 1
  fi
fi
exec "${REAL_GZIP:?}" "$@"
STUB
cat >"$stubs/sleep" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_SLEEP_LOG:?}"
exit 0
STUB
chmod +x "$stubs"/*
real_gzip=$(command -v gzip)

failed=0
note() {
  echo "FAIL $1"
  failed=1
}

# One run of the real script against the stubs, with the temp backup dir.
run() {
  set +e
  PATH="${RUN_PATH:-$stubs:$PATH}" \
    BACKUP_DIR="$work/backups" \
    STUB_DOCKER_LOG="$work/docker.log" \
    STUB_RCLONE_LOG="$work/rclone.log" \
    STUB_RCLONE_LSF="${STUB_RCLONE_LSF:-}" \
    STUB_RCLONE_LSF_FAIL="${STUB_RCLONE_LSF_FAIL:-}" \
    REAL_GZIP="$real_gzip" \
    STUB_GZIP_LOG="$work/gzip.log" \
    STUB_GZIP_T_COUNT="$work/gzip-t.count" \
    STUB_GZIP_FAIL_VERIFY="${STUB_GZIP_FAIL_VERIFY:-0}" \
    STUB_GZIP_HANG="${STUB_GZIP_HANG:-0}" \
    STUB_SLEEP_LOG="$work/sleep.log" \
    STUB_DOCKER_FAIL_COUNT="$work/docker.failcount" \
    STUB_DUMP_FAIL_TIMES="${STUB_DUMP_FAIL_TIMES:-}" \
    STUB_DUMP_HANG="${STUB_DUMP_HANG:-0}" \
    bash "$root/scripts/backup-db.sh" >"$work/out" 2>&1
  code=$?
  set -e
}

reset() {
  rm -rf "$work/backups" "$work/docker.log" "$work/rclone.log" "$work/out"
  mkdir -p "$work/backups"
  rm -f "$work/gzip.log" "$work/gzip-t.count" "$work/sleep.log" "$work/docker.failcount"
}

today="$work/backups/idleclans-$(date +%F).sql.gz"

# 1. A failing dump must not leave a file that looks like today's backup.
reset
STUB_DUMP_MODE=fail run
if [ "$code" -eq 0 ]; then note "failing dump: exited 0"; fi
[ -e "$today" ] && note "failing dump: wrote $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "failing dump: left a .part"

# 3. The happy path writes a gzip that verifies.
reset
run
if [ "$code" -ne 0 ]; then
  note "good dump: exited $code"
  sed -n '1,3p' "$work/out"
fi
if [ ! -e "$today" ]; then
  note "good dump: $today missing"
elif ! gzip -t "$today" 2>/dev/null; then
  note "good dump: file is not valid gzip"
fi

# 4. The rolling window keeps KEEP files and drops the rest.
reset
for day in 01 02 03 04 05 06 07 08 09; do
  printf 'old\n' | gzip >"$work/backups/idleclans-2026-01-$day.sql.gz"
  touch -d "2026-01-$day 00:00" "$work/backups/idleclans-2026-01-$day.sql.gz"
done
run
kept=$(find "$work/backups" -name 'idleclans-*.sql.gz' | wc -l)
[ "$kept" -eq 7 ] || note "retention: kept $kept files, expected 7"
[ -e "$work/backups/idleclans-2026-01-01.sql.gz" ] && note "retention: kept the oldest file"

# 5. The monthly archive is written once, not every hour.
reset
run
archive="$work/backups/price_daily-$(date +%Y-%m).sql.gz"
if [ ! -e "$archive" ]; then
  note "archive: $archive missing after the first run"
else
  before=$(stat -c %Y "$archive")
  sleep 1
  run
  after=$(stat -c %Y "$archive")
  [ "$before" = "$after" ] || note "archive: rewritten on the second run of the same month"
fi

# 6. An off-site remote without rclone warns and still finishes.
reset
# A PATH built by hand: rclone may well be installed next to the real coreutils.
mkdir -p "$work/bin-bare"
for tool in bash mkdir date gzip mv ls tail xargs rm du cut timeout sleep; do
  ln -sf "$(command -v "$tool")" "$work/bin-bare/$tool"
done
cp "$stubs/docker" "$stubs/curl" "$work/bin-bare/"
RUN_PATH="$work/bin-bare" RCLONE_REMOTE=b2:bucket run
if [ "$code" -ne 0 ]; then note "rclone missing: exited $code"; fi
grep -q 'WARN RCLONE_REMOTE is set but rclone is not installed' "$work/out" ||
  note "rclone missing: no warning"

# 7. With rclone present the archive, today's dump and the old daily copies are handled.
reset
RCLONE_REMOTE=b2:bucket run
if [ "$code" -ne 0 ]; then note "rclone upload: exited $code"; fi
grep -q 'copy .*price_daily-.* b2:bucket' "$work/rclone.log" || note "rclone upload: archive not copied"
grep -q 'copy .*idleclans-.* b2:bucket/daily' "$work/rclone.log" || note "rclone upload: daily not copied"
grep -q 'delete b2:bucket/daily --min-age 3d' "$work/rclone.log" || note "rclone upload: old dailies not pruned"

# 10. The retention is a deployment value, not a constant.
reset
RCLONE_REMOTE=b2:bucket RCLONE_RETENTION_DAYS=7 run
grep -q 'delete b2:bucket/daily --min-age 7d' "$work/rclone.log" || note "retention override: ignored"

# 8. A dead-man ping that fails is a warning, not a failed backup.
reset
HEALTHCHECK_URL=https://example.invalid/ping STUB_CURL_OK=0 run
if [ "$code" -ne 0 ]; then note "healthcheck down: exited $code"; fi
grep -q 'WARN healthcheck ping failed' "$work/out" || note "healthcheck down: no warning"

# 9. A ping that lands is reported.
reset
HEALTHCHECK_URL=https://example.invalid/ping STUB_CURL_OK=1 run
grep -q 'healthcheck pinged' "$work/out" || note "healthcheck up: not reported"

# 11. A failed backup must page the owner: the service wires OnFailure to the alert unit.
grep -q '^OnFailure=dee-idleclans-backup-alert.service' "$root/deploy/dee-idleclans-backup.service" ||
  note "backup alert: OnFailure wiring missing"
grep -q 'alert-telegram' "$root/deploy/dee-idleclans-backup-alert.service" ||
  note "backup alert: alert unit does not run the alerter"

# 12. A daily dump already on B2 is not overwritten by the next hourly tick.
reset
STUB_RCLONE_LSF="daily/idleclans-$(date +%F).sql.gz" RCLONE_REMOTE=b2:bucket run
if [ "$code" -ne 0 ]; then note "daily already present: exited $code"; fi
if grep -q 'copy .*idleclans-.* b2:bucket/daily' "$work/rclone.log"; then
  note "daily already present: uploaded again"
fi
grep -q 'daily already on b2:bucket' "$work/out" || note "daily already present: no skip log"
grep -q 'copy .*price_daily-.* b2:bucket' "$work/rclone.log" || note "daily already present: archive not copied"

# 13. An archive already on B2 is not overwritten, while the daily dump still uploads.
reset
STUB_RCLONE_LSF="price_daily-$(date +%Y-%m).sql.gz" RCLONE_REMOTE=b2:bucket run
if [ "$code" -ne 0 ]; then note "archive already present: exited $code"; fi
if grep -q 'copy .*price_daily-.* b2:bucket' "$work/rclone.log"; then
  note "archive already present: uploaded again"
fi
grep -q 'archive already on b2:bucket' "$work/out" || note "archive already present: no skip log"
grep -q 'copy .*idleclans-.* b2:bucket/daily' "$work/rclone.log" || note "archive already present: daily not copied"

# 14. A failed B2 listing aborts off-site work instead of assuming the object is missing.
reset
STUB_RCLONE_LSF_FAIL=1 RCLONE_REMOTE=b2:bucket run
if [ "$code" -eq 0 ]; then note "lsf failure: exited 0"; fi
[ -e "$today" ] || note "lsf failure: local dump missing"
if grep -q 'copy ' "$work/rclone.log"; then note "lsf failure: upload attempted"; fi
if grep -q 'delete ' "$work/rclone.log"; then note "lsf failure: retention ran"; fi
grep -q 'refusing off-site' "$work/out" || note "lsf failure: no refusal log"

# 15. A failed gzip verification is retried and the second attempt publishes.
reset
STUB_GZIP_FAIL_VERIFY=1 run
if [ "$code" -ne 0 ]; then note "verify retry: exited $code"; fi
if [ ! -e "$today" ]; then note "verify retry: no published dump"; fi
t_calls=$(cat "$work/gzip-t.count" 2>/dev/null || echo 0)
[ "$t_calls" -eq 2 ] || note "verify retry: gzip -t called $t_calls times, expected 2"
s_calls=$(wc -l <"$work/sleep.log" 2>/dev/null || echo 0)
[ "$s_calls" -eq 1 ] || note "verify retry: slept $s_calls times, expected 1"
d_calls=$(grep -c 'pg_dump -U idleclans -d idleclans --no-owner' "$work/docker.log" || true)
[ "$d_calls" -eq 2 ] || note "verify retry: ran $d_calls dumps, expected 2"

# 16. Three failed verifications act as the bounded failure, not as success.
reset
STUB_GZIP_FAIL_VERIFY=3 run
if [ "$code" -eq 0 ]; then note "verify exhausted: exited 0"; fi
[ -e "$today" ] && note "verify exhausted: published $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "verify exhausted: left a .part"
t_calls=$(cat "$work/gzip-t.count" 2>/dev/null || echo 0)
[ "$t_calls" -eq 3 ] || note "verify exhausted: gzip -t called $t_calls times, expected 3"
s_calls=$(wc -l <"$work/sleep.log" 2>/dev/null || echo 0)
[ "$s_calls" -eq 2 ] || note "verify exhausted: slept $s_calls times, expected 2"
grep -q 'backup failed after 3 attempts' "$work/out" || note "verify exhausted: no final failure reason"
d_calls=$(grep -c 'pg_dump -U idleclans -d idleclans --no-owner' "$work/docker.log" || true)
[ "$d_calls" -eq 3 ] || note "verify exhausted: ran $d_calls dumps, expected 3"

# 17. A failed dump is retried without verifying an empty stream.
reset
STUB_DUMP_FAIL_TIMES=1 run
if [ "$code" -ne 0 ]; then note "dump retry: exited $code"; fi
t_calls=$(cat "$work/gzip-t.count" 2>/dev/null || echo 0)
[ "$t_calls" -eq 1 ] || note "dump retry: gzip -t called $t_calls times, expected 1"
s_calls=$(wc -l <"$work/sleep.log" 2>/dev/null || echo 0)
[ "$s_calls" -eq 1 ] || note "dump retry: slept $s_calls times, expected 1"
grep -q 'attempt=1/3 stage=dump_or_compress failed' "$work/out" || note "dump retry: no dump failure log"
d_calls=$(grep -c 'pg_dump -U idleclans -d idleclans --no-owner' "$work/docker.log" || true)
[ "$d_calls" -eq 2 ] || note "dump retry: ran $d_calls dumps, expected 2"
if [ ! -e "$today" ]; then note "dump retry: no published dump"; fi

# 18. A failed verification must not replace the previous daily dump.
reset
printf 'previous\n' | gzip >"$today"
before=$(sha256sum "$today" | cut -d' ' -f1)
STUB_GZIP_FAIL_VERIFY=3 run
if [ "$code" -eq 0 ]; then note "previous preserved: exited 0"; fi
after=$(sha256sum "$today" | cut -d' ' -f1)
[ "$before" = "$after" ] || note "previous preserved: daily dump changed"

# 19. A hanging attempt is bounded by ATTEMPT_TIMEOUT, not left forever.
reset
BACKUP_ATTEMPTS=1 ATTEMPT_TIMEOUT=1 STUB_DUMP_HANG=1 run
if [ "$code" -eq 0 ]; then note "timeout: exited 0"; fi
[ -e "$today" ] && note "timeout: published $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "timeout: left a .part"
grep -q 'stage=timed_out failed' "$work/out" || note "timeout: no timeout stage log"
grep -q 'backup failed after 1 attempts' "$work/out" || note "timeout: no final failure"

# 20. A hanging gzip verification is inside the same timeout budget.
reset
BACKUP_ATTEMPTS=1 ATTEMPT_TIMEOUT=1 STUB_GZIP_HANG=1 run
if [ "$code" -eq 0 ]; then note "verify timeout: exited 0"; fi
[ -e "$today" ] && note "verify timeout: published $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "verify timeout: left a .part"
grep -q 'stage=timed_out failed' "$work/out" || note "verify timeout: no timed_out stage log"
grep -q 'backup failed after 1 attempts' "$work/out" || note "verify timeout: no final failure"

if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "backup-db: 19 cases behaved"
