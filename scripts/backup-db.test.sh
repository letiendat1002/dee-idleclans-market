#!/usr/bin/env bash
#
# Drive the failure paths of backup-db.sh against stubs and a throwaway GPG
# keyring. A dump that fails, or one that writes a truncated or corrupt
# ciphertext and calls it today's backup, is only noticed the day a restore is
# needed -- and by then the good copy is gone.
#
# Nothing here touches Docker, the network, rclone, the user's keyring or the
# real backup directory: `docker`, `rclone`, `curl`, `gzip` and `gpg` are stubs
# (gpg delegates to the real binary with a temporary GNUPGHOME) and BACKUP_DIR
# points into a temp dir.
#
# Usage: bash scripts/backup-db.test.sh   (exit 0 = every case behaved)
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/dih-backup-test.XXXXXX")
real_gpg=$(command -v gpg)
real_gzip=$(command -v gzip)
gnupg="$work/gnupg"
mkdir -p "$work/bin" "$work/backups" "$gnupg"
chmod 700 "$gnupg"

cleanup() {
  GNUPGHOME="$gnupg" gpgconf --kill gpg-agent >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

GNUPGHOME="$gnupg" "$real_gpg" --batch --pinentry-mode loopback --passphrase '' \
  --quick-generate-key 'Backup Test <backup-test@example.invalid>' default default never >/dev/null 2>&1
recipient=$(GNUPGHOME="$gnupg" "$real_gpg" --batch --with-colons --list-keys 'backup-test@example.invalid' \
  | awk -F: '$1 == "fpr" { print $10; exit }')
[ -n "$recipient" ] || { echo 'test setup: could not create the throwaway GPG key' >&2; exit 1; }

pubonly="$work/gnupg-public"
mkdir -p "$pubonly"
chmod 700 "$pubonly"
GNUPGHOME="$gnupg" "$real_gpg" --batch --export "$recipient" \
  | GNUPGHOME="$pubonly" "$real_gpg" --batch --import >/dev/null 2>&1 || {
  echo 'test setup: could not import the public key alone' >&2
  exit 1
}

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
if [ "${1:-}" = backend ] && [ "${STUB_RCLONE_CLEANUP_FAIL:-0}" = 1 ]; then
  exit 8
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
if [ "${1:-}" != "-t" ] && [ -n "${STUB_GZIP_FAIL_TIMES:-}" ]; then
  count=0
  [ -f "${STUB_GZIP_FAIL_COUNT:?}" ] && read -r count <"${STUB_GZIP_FAIL_COUNT}"
  count=$((count + 1))
  printf '%s\n' "$count" >"${STUB_GZIP_FAIL_COUNT}"
  if [ "$count" -le "$STUB_GZIP_FAIL_TIMES" ]; then
    printf 'stub: corrupted gzip stream'
    exit 1
  fi
fi
exec "${REAL_GZIP:?}" "$@"
STUB

cat >"$stubs/gpg" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_GPG_LOG:?}"
output=
last=
for arg in "$@"; do
  if [ "$last" = "--output" ]; then
    output=$arg
  fi
  last=$arg
done
target=$last
if [[ "$*" == *"--encrypt"* ]] && [[ "$output" == *"/idleclans-"* ]]; then
  if [ "${STUB_GPG_HANG_ENCRYPT:-0}" = 1 ]; then
    /usr/bin/sleep 2
  fi
  if [ -n "${STUB_GPG_FAIL_ENCRYPT_TIMES:-}" ]; then
    count=0
    [ -f "${STUB_GPG_FAIL_ENCRYPT_COUNT:?}" ] && read -r count <"${STUB_GPG_FAIL_ENCRYPT_COUNT}"
    count=$((count + 1))
    printf '%s\n' "$count" >"${STUB_GPG_FAIL_ENCRYPT_COUNT}"
    if [ "$count" -le "$STUB_GPG_FAIL_ENCRYPT_TIMES" ]; then
      echo 'stub: gpg encryption failed' >&2
      exit 2
    fi
  fi
fi
if [[ "$*" == *"--list-packets"* ]] && [[ "$target" == *"/idleclans-"* ]]; then
  if [ "${STUB_GPG_HANG_PACKETS:-0}" = 1 ]; then
    /usr/bin/sleep 2
  fi
  if [ -n "${STUB_GPG_FAIL_PACKETS_TIMES:-}" ]; then
    count=0
    [ -f "${STUB_GPG_FAIL_PACKETS_COUNT:?}" ] && read -r count <"${STUB_GPG_FAIL_PACKETS_COUNT}"
    count=$((count + 1))
    printf '%s\n' "$count" >"${STUB_GPG_FAIL_PACKETS_COUNT}"
    if [ "$count" -le "$STUB_GPG_FAIL_PACKETS_TIMES" ]; then
      echo 'stub: gpg verification failed' >&2
      exit 1
    fi
  fi
fi
"${REAL_GPG:?}" "$@"
rc=$?
if [[ "$*" == *"--encrypt"* ]] && [ "${STUB_GPG_TRUNCATE:-0}" = 1 ] && [ -n "$output" ] && [ -e "$output" ]; then
  truncate -s 100 "$output"
fi
if [[ "$*" == *"--encrypt"* ]] && [ -n "$output" ] && [ -e "$output" ]; then
  stat -c '%a' "$output" >>"${STUB_GPG_MODE_LOG:?}"
  if [ -n "${STUB_TARGET:-}" ] && [ -e "$STUB_TARGET" ]; then
    sha256sum "$STUB_TARGET" >>"${STUB_GPG_TARGET_LOG:?}"
  fi
fi
exit "$rc"
STUB

cat >"$stubs/sleep" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_SLEEP_LOG:?}"
exit 0
STUB
chmod +x "$stubs"/*

failed=0
note() {
  echo "FAIL $1"
  failed=1
}

encrypt_fixture() { # <output file>  (encrypts the word "previous")
  printf 'previous\n' | gzip \
    | GNUPGHOME="$gnupg" "$real_gpg" --batch --yes --no-tty --trust-model always \
        --recipient "$recipient" --output "$1" --encrypt
}

decrypts_to() { # <file> <expected text>
  GNUPGHOME="$gnupg" "$real_gpg" --batch --quiet --no-tty --decrypt "$1" 2>/dev/null \
    | gzip -dc | grep -F -- "$2" >/dev/null
}

# One run of the real script against the stubs, with the temp backup dir.
run() {
  local envs=(
    "PATH=${RUN_PATH:-$stubs:$PATH}"
    "BACKUP_DIR=$work/backups"
    "GNUPGHOME=${GNUPGHOME_OVERRIDE:-$gnupg}"
    "BACKUP_ATTEMPTS=${BACKUP_ATTEMPTS:-}"
    "ATTEMPT_TIMEOUT=${ATTEMPT_TIMEOUT:-}"
    "RCLONE_REMOTE=${RCLONE_REMOTE:-}"
    "RCLONE_RETENTION_DAYS=${RCLONE_RETENTION_DAYS:-}"
    "HEALTHCHECK_URL=${HEALTHCHECK_URL:-}"
    "STUB_CURL_OK=${STUB_CURL_OK:-0}"
    "STUB_DOCKER_LOG=$work/docker.log"
    "STUB_RCLONE_LOG=$work/rclone.log"
    "STUB_RCLONE_LSF=${STUB_RCLONE_LSF:-}"
    "STUB_RCLONE_LSF_FAIL=${STUB_RCLONE_LSF_FAIL:-}"
    "STUB_RCLONE_CLEANUP_FAIL=${STUB_RCLONE_CLEANUP_FAIL:-}"
    "REAL_GZIP=$real_gzip"
    "STUB_GZIP_LOG=$work/gzip.log"
    "STUB_GZIP_FAIL_COUNT=$work/gzip-fail.count"
    "STUB_GZIP_FAIL_TIMES=${STUB_GZIP_FAIL_TIMES:-}"
    "REAL_GPG=$real_gpg"
    "STUB_GPG_LOG=$work/gpg.log"
    "STUB_GPG_MODE_LOG=$work/gpg-mode.log"
    "STUB_GPG_TARGET_LOG=$work/gpg-target.log"
    "STUB_GPG_FAIL_ENCRYPT_COUNT=$work/gpg-encrypt-fail.count"
    "STUB_GPG_FAIL_ENCRYPT_TIMES=${STUB_GPG_FAIL_ENCRYPT_TIMES:-}"
    "STUB_GPG_FAIL_PACKETS_COUNT=$work/gpg-packet-fail.count"
    "STUB_GPG_FAIL_PACKETS_TIMES=${STUB_GPG_FAIL_PACKETS_TIMES:-}"
    "STUB_GPG_HANG_ENCRYPT=${STUB_GPG_HANG_ENCRYPT:-0}"
    "STUB_GPG_HANG_PACKETS=${STUB_GPG_HANG_PACKETS:-0}"
    "STUB_GPG_TRUNCATE=${STUB_GPG_TRUNCATE:-0}"
    "STUB_TARGET=${STUB_TARGET:-}"
    "STUB_SLEEP_LOG=$work/sleep.log"
    "STUB_DOCKER_FAIL_COUNT=$work/docker.failcount"
    "STUB_DUMP_FAIL_TIMES=${STUB_DUMP_FAIL_TIMES:-}"
    "STUB_DUMP_HANG=${STUB_DUMP_HANG:-0}"
    "STUB_DUMP_MODE=${STUB_DUMP_MODE:-ok}"
  )
  if [ "${RUN_UNSET_RECIPIENT:-0}" != 1 ]; then
    envs+=("BACKUP_GPG_RECIPIENT=${STUB_RECIPIENT-$recipient}")
  fi
  set +e
  env -u BACKUP_GPG_RECIPIENT "${envs[@]}" bash "$root/scripts/backup-db.sh" >"$work/out" 2>&1
  code=$?
  set -e
}

reset() {
  rm -rf "$work/backups" "$work/docker.log" "$work/rclone.log" "$work/out"
  mkdir -p "$work/backups"
  rm -f "$work/gzip.log" "$work/gzip-fail.count" "$work/sleep.log" \
    "$work/docker.failcount" "$work/gpg.log" "$work/gpg-mode.log" \
    "$work/gpg-target.log" "$work/gpg-encrypt-fail.count" "$work/gpg-packet-fail.count"
}

today="$work/backups/idleclans-$(date +%F).sql.gz.gpg"
archive="$work/backups/price_daily-$(date +%Y-%m).sql.gz.gpg"

# 1. No recipient: fail closed before touching the database and write nothing.
reset
RUN_UNSET_RECIPIENT=1 run
if [ "$code" -eq 0 ]; then note "missing recipient: exited 0"; fi
[ -e "$today" ] && note "missing recipient: wrote $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "missing recipient: left a .part"
grep -q 'BACKUP_GPG_RECIPIENT is not set' "$work/out" || note "missing recipient: no clear error"
if [ -e "$work/docker.log" ] && grep -q 'pg_dump' "$work/docker.log"; then
  note "missing recipient: dumped before refusing"
fi

# 2. A failing dump must not leave a file that looks like today's backup.
reset
STUB_DUMP_MODE=fail run
if [ "$code" -eq 0 ]; then note "failing dump: exited 0"; fi
[ -e "$today" ] && note "failing dump: wrote $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "failing dump: left a .part"

# 3. The happy path writes encrypted, valid, 0600 dumps with no plaintext left.
reset
run
if [ "$code" -ne 0 ]; then
  note "good dump: exited $code"
  sed -n '1,3p' "$work/out"
fi
if [ ! -e "$today" ]; then
  note "good dump: $today missing"
elif ! decrypts_to "$today" 'fake dump'; then
  note "good dump: ciphertext does not decrypt to a valid gzip stream"
fi
if [ ! -e "$archive" ]; then
  note "good dump: $archive missing"
elif ! decrypts_to "$archive" 'fake dump'; then
  note "good dump: archive does not decrypt to a valid gzip stream"
fi
[ -z "$(find "$work/backups" -name '*.sql.gz' -print -quit)" ] ||
  note "good dump: left a plaintext .sql.gz file"
[ -z "$(find "$work/backups" -name '*.part' -print -quit)" ] ||
  note "good dump: left a temporary part file"
[ "$(stat -c %a "$today")" = 600 ] || note "good dump: $today is not mode 600"
[ "$(stat -c %a "$archive")" = 600 ] || note "good dump: $archive is not mode 600"
if [ ! -s "$work/gpg-mode.log" ] || grep -qvx '600' "$work/gpg-mode.log"; then
  note "good dump: temporary ciphertext was not 0600: $(tr '\n' ' ' <"$work/gpg-mode.log" 2>/dev/null)"
fi
grep -qF -- "--recipient $recipient" "$work/gpg.log" || note "good dump: recipient was not pinned"
grep -q -- '--encrypt' "$work/gpg.log" || note "good dump: no encryption call was made"

# 4. A recipient with no public key fails closed and publishes nothing.
reset
STUB_RECIPIENT='nobody@example.invalid' run
if [ "$code" -eq 0 ]; then note "encryption failure: exited 0"; fi
[ -e "$today" ] && note "encryption failure: wrote $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "encryption failure: left a .part"
[ -e "$archive" ] && note "encryption failure: wrote an archive without a daily dump"
grep -q 'backup failed after 3 attempts' "$work/out" || note "encryption failure: no final failure"

# 5. A transient encryption failure is retried and the next attempt publishes.
reset
STUB_GPG_FAIL_ENCRYPT_TIMES=1 run
if [ "$code" -ne 0 ]; then note "encryption retry: exited $code"; fi
if [ ! -e "$today" ]; then
  note "encryption retry: no published dump"
elif ! decrypts_to "$today" 'fake dump'; then
  note "encryption retry: published ciphertext does not decrypt"
fi

# 6. A corrupt gzip stream is never published; the retry produces a good one.
reset
STUB_GZIP_FAIL_TIMES=1 run
if [ "$code" -ne 0 ]; then note "gzip corruption retry: exited $code"; fi
if [ ! -e "$today" ]; then
  note "gzip corruption retry: no published dump"
elif ! decrypts_to "$today" 'fake dump'; then
  note "gzip corruption retry: corrupt stream was published"
fi

# 7. Three failed gzip attempts fail closed.
reset
STUB_GZIP_FAIL_TIMES=3 run
if [ "$code" -eq 0 ]; then note "gzip corruption exhausted: exited 0"; fi
[ -e "$today" ] && note "gzip corruption exhausted: published $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "gzip corruption exhausted: left a .part"
[ -e "$archive" ] && note "gzip corruption exhausted: wrote an archive"

# 7b. A ciphertext truncated after encryption is rejected by full verification.
reset
BACKUP_ATTEMPTS=1 STUB_GPG_TRUNCATE=1 run
if [ "$code" -eq 0 ]; then note "truncated ciphertext: exited 0"; fi
[ -e "$today" ] && note "truncated ciphertext: published $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "truncated ciphertext: left a .part"
[ -e "$archive" ] && note "truncated ciphertext: wrote an archive"
grep -q 'last stage: verify' "$work/out" || note "truncated ciphertext: not a verify failure"

# 7c. A public-key-only keyring cannot verify; fail closed and publish nothing.
reset
BACKUP_ATTEMPTS=1 GNUPGHOME_OVERRIDE="$pubonly" run
if [ "$code" -eq 0 ]; then note "missing private key: exited 0"; fi
[ -e "$today" ] && note "missing private key: published $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "missing private key: left a .part"
[ -e "$archive" ] && note "missing private key: wrote an archive"
grep -q 'last stage: verify' "$work/out" || note "missing private key: not a verify failure"

# 8. A failed ciphertext verification is retried and the second attempt publishes.
reset
STUB_GPG_FAIL_PACKETS_TIMES=1 run
if [ "$code" -ne 0 ]; then note "verify retry: exited $code"; fi
if [ ! -e "$today" ]; then note "verify retry: no published dump"; fi
v_calls=$(cat "$work/gpg-packet-fail.count" 2>/dev/null || echo 0)
[ "$v_calls" -eq 2 ] || note "verify retry: verification called $v_calls times, expected 2"
s_calls=$(wc -l <"$work/sleep.log" 2>/dev/null || echo 0)
[ "$s_calls" -eq 1 ] || note "verify retry: slept $s_calls times, expected 1"
d_calls=$(grep -c 'pg_dump -U idleclans -d idleclans --no-owner' "$work/docker.log" || true)
[ "$d_calls" -eq 2 ] || note "verify retry: ran $d_calls dumps, expected 2"

# 9. Three failed verifications act as the bounded failure, not as success.
reset
STUB_GPG_FAIL_PACKETS_TIMES=3 run
if [ "$code" -eq 0 ]; then note "verify exhausted: exited 0"; fi
[ -e "$today" ] && note "verify exhausted: published $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "verify exhausted: left a .part"
[ -e "$archive" ] && note "verify exhausted: wrote an archive"
v_calls=$(cat "$work/gpg-packet-fail.count" 2>/dev/null || echo 0)
[ "$v_calls" -eq 3 ] || note "verify exhausted: verification called $v_calls times, expected 3"
s_calls=$(wc -l <"$work/sleep.log" 2>/dev/null || echo 0)
[ "$s_calls" -eq 2 ] || note "verify exhausted: slept $s_calls times, expected 2"
grep -q 'backup failed after 3 attempts' "$work/out" || note "verify exhausted: no final failure reason"
grep -q 'last stage: verify' "$work/out" || note "verify exhausted: last stage is not verify"
d_calls=$(grep -c 'pg_dump -U idleclans -d idleclans --no-owner' "$work/docker.log" || true)
[ "$d_calls" -eq 3 ] || note "verify exhausted: ran $d_calls dumps, expected 3"

# 10. A failed verification must not replace the previous daily dump, and the old
#     file stays in place while the new ciphertext is being written.
reset
encrypt_fixture "$today"
before=$(sha256sum "$today" | cut -d' ' -f1)
STUB_TARGET="$today" STUB_GPG_FAIL_PACKETS_TIMES=3 run
if [ "$code" -eq 0 ]; then note "previous preserved: exited 0"; fi
after=$(sha256sum "$today" | cut -d' ' -f1)
[ "$before" = "$after" ] || note "previous preserved: daily dump changed"
grep -qF "$before" "$work/gpg-target.log" 2>/dev/null ||
  note "previous preserved: old target was not in place during encryption"

# 11. The successful write is an atomic replacement of the old target.
reset
encrypt_fixture "$today"
before=$(sha256sum "$today" | cut -d' ' -f1)
STUB_TARGET="$today" run
if [ "$code" -ne 0 ]; then note "atomic replace: exited $code"; fi
after=$(sha256sum "$today" | cut -d' ' -f1)
[ "$before" != "$after" ] || note "atomic replace: target did not change"
grep -qF "$before" "$work/gpg-target.log" 2>/dev/null ||
  note "atomic replace: target changed before the rename"
decrypts_to "$today" 'fake dump' || note "atomic replace: new target does not decrypt"
[ -z "$(find "$work/backups" -name '*.part' -print -quit)" ] ||
  note "atomic replace: left a temporary part file"

# 12. A hanging attempt is bounded by ATTEMPT_TIMEOUT, not left forever.
reset
BACKUP_ATTEMPTS=1 ATTEMPT_TIMEOUT=1 STUB_DUMP_HANG=1 run
if [ "$code" -eq 0 ]; then note "timeout: exited 0"; fi
[ -e "$today" ] && note "timeout: published $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "timeout: left a .part"
grep -q 'stage=timed_out failed' "$work/out" || note "timeout: no timeout stage log"
grep -q 'backup failed after 1 attempts' "$work/out" || note "timeout: no final failure"

# 13. A hanging ciphertext verification is inside the same timeout budget.
reset
BACKUP_ATTEMPTS=1 ATTEMPT_TIMEOUT=1 STUB_GPG_HANG_PACKETS=1 run
if [ "$code" -eq 0 ]; then note "verify timeout: exited 0"; fi
[ -e "$today" ] && note "verify timeout: published $today"
ls "$work"/backups/*.part >/dev/null 2>&1 && note "verify timeout: left a .part"
grep -q 'stage=timed_out failed' "$work/out" || note "verify timeout: no timed_out stage log"
grep -q 'backup failed after 1 attempts' "$work/out" || note "verify timeout: no final failure"

# 14. The monthly archive is written once, not every hour.
reset
run
if [ "$code" -ne 0 ]; then note "archive: first run exited $code"; fi
if [ ! -e "$archive" ]; then
  note "archive: $archive missing after the first run"
else
  first_calls=$(grep -c 'price_daily-.*--encrypt' "$work/gpg.log" || true)
  run
  second_calls=$(grep -c 'price_daily-.*--encrypt' "$work/gpg.log" || true)
  [ "$first_calls" -eq 1 ] || note "archive: first run encrypted it $first_calls times, expected 1"
  [ "$first_calls" = "$second_calls" ] ||
    note "archive: rewritten on the second run of the same month"
  grep -q 'pg_dump .* -t price_daily' "$work/docker.log" ||
    note "archive: not a price_daily-only dump"
  if grep 'pg_dump' "$work/docker.log" | grep -v -- '-t price_daily' | grep -- ' -t ' >/dev/null; then
    note "archive: table filter outside price_daily"
  fi
fi

# 15. An off-site remote without rclone warns and still finishes.
reset
# A PATH built by hand: rclone may well be installed next to the real coreutils.
mkdir -p "$work/bin-bare"
for tool in bash mkdir date gzip mv ls tail xargs rm du cut timeout sleep stat sha256sum find; do
  ln -sf "$(command -v "$tool")" "$work/bin-bare/$tool"
done
cp "$stubs/docker" "$stubs/curl" "$stubs/gpg" "$work/bin-bare/"
RUN_PATH="$work/bin-bare" RCLONE_REMOTE=b2:bucket run
if [ "$code" -ne 0 ]; then note "rclone missing: exited $code"; fi
grep -q 'WARN RCLONE_REMOTE is set but rclone is not installed' "$work/out" ||
  note "rclone missing: no warning"

# 16. With rclone present the encrypted archive, today's dump and old dailies are handled.
reset
RCLONE_REMOTE=b2:bucket run
if [ "$code" -ne 0 ]; then note "rclone upload: exited $code"; fi
grep -q 'copy .*price_daily-.*\.sql\.gz\.gpg b2:bucket' "$work/rclone.log" ||
  note "rclone upload: archive not copied under its .gpg name"
grep -q 'copy .*idleclans-.*\.sql\.gz\.gpg b2:bucket/daily' "$work/rclone.log" ||
  note "rclone upload: daily not copied under its .gpg name"
grep -q 'delete b2:bucket/daily --min-age 3d' "$work/rclone.log" ||
  note "rclone upload: old dailies not pruned"
grep -qF -- '--include idleclans-*.sql.gz.gpg' "$work/rclone.log" ||
  note "rclone upload: retention does not target the encrypted names"
grep -q 'backend cleanup-hidden b2:bucket/daily' "$work/rclone.log" ||
  note "rclone upload: hidden daily versions not pruned"
grep -qF 'delete b2:bucket/daily --include idleclans-*.sql.gz' "$work/rclone.log" ||
  note "rclone upload: legacy plaintext daily dumps not removed"
if grep -Eq '(^| )delete b2:bucket( |$)' "$work/rclone.log"; then
  note "off-site: delete targeted the bucket root (monthly archive)"
fi
if grep -q 'backend cleanup-hidden b2:bucket$' "$work/rclone.log"; then
  note "off-site: hidden cleanup targeted the bucket root"
fi

# 17. The retention is a deployment value, not a constant.
reset
RCLONE_REMOTE=b2:bucket RCLONE_RETENTION_DAYS=7 run
grep -q 'delete b2:bucket/daily --min-age 7d' "$work/rclone.log" || note "retention override: ignored"
grep -qF -- '--include idleclans-*.sql.gz.gpg' "$work/rclone.log" ||
  note "retention override: include pattern changed"

# 17b. If B2 hidden versions cannot be removed, the backup fails.
reset
RCLONE_REMOTE=b2:bucket STUB_RCLONE_CLEANUP_FAIL=1 run
if [ "$code" -eq 0 ]; then note "hidden-version cleanup: backup still succeeded"; fi
grep -q 'ERROR failed to remove hidden daily versions' "$work/out" ||
  note "hidden-version cleanup: no error reported"

# 18. A dead-man ping that fails is a warning, not a failed backup.
reset
HEALTHCHECK_URL=https://example.invalid/ping STUB_CURL_OK=0 run
if [ "$code" -ne 0 ]; then note "healthcheck down: exited $code"; fi
grep -q 'WARN healthcheck ping failed' "$work/out" || note "healthcheck down: no warning"

# 19. A ping that lands is reported.
reset
HEALTHCHECK_URL=https://example.invalid/ping STUB_CURL_OK=1 run
grep -q 'healthcheck pinged' "$work/out" || note "healthcheck up: not reported"

# 20. A failed backup must page the owner: the service wires OnFailure to the alert unit.
grep -q '^OnFailure=dee-idleclans-backup-alert.service' "$root/deploy/dee-idleclans-backup.service" ||
  note "backup alert: OnFailure wiring missing"
grep -q 'alert-telegram' "$root/deploy/dee-idleclans-backup-alert.service" ||
  note "backup alert: alert unit does not run the alerter"

# 21. A daily dump already on B2 is not overwritten by the next hourly tick.
reset
STUB_RCLONE_LSF="daily/idleclans-$(date +%F).sql.gz.gpg" RCLONE_REMOTE=b2:bucket run
if [ "$code" -ne 0 ]; then note "daily already present: exited $code"; fi
if grep -q 'copy .*idleclans-.* b2:bucket/daily' "$work/rclone.log"; then
  note "daily already present: uploaded again"
fi
grep -q 'daily already on b2:bucket' "$work/out" || note "daily already present: no skip log"
grep -q 'copy .*price_daily-.* b2:bucket' "$work/rclone.log" || note "daily already present: archive not copied"

# 22. An archive already on B2 is not overwritten, while the daily dump still uploads.
reset
STUB_RCLONE_LSF="price_daily-$(date +%Y-%m).sql.gz.gpg" RCLONE_REMOTE=b2:bucket run
if [ "$code" -ne 0 ]; then note "archive already present: exited $code"; fi
if grep -q 'copy .*price_daily-.* b2:bucket' "$work/rclone.log"; then
  note "archive already present: uploaded again"
fi
grep -q 'archive already on b2:bucket' "$work/out" || note "archive already present: no skip log"
grep -q 'copy .*idleclans-.* b2:bucket/daily' "$work/rclone.log" || note "archive already present: daily not copied"

# 23. A failed B2 listing aborts off-site work instead of assuming the object is missing.
reset
STUB_RCLONE_LSF_FAIL=1 RCLONE_REMOTE=b2:bucket run
if [ "$code" -eq 0 ]; then note "lsf failure: exited 0"; fi
[ -e "$today" ] || note "lsf failure: local dump missing"
if grep -q 'copy ' "$work/rclone.log"; then note "lsf failure: upload attempted"; fi
if grep -q 'delete ' "$work/rclone.log"; then note "lsf failure: retention ran"; fi
grep -q 'refusing off-site' "$work/out" || note "lsf failure: no refusal log"

# 24. Local retention is a 7-day window on the encrypted names only.
reset
encrypt_fixture "$work/backups/idleclans-2026-01-01.sql.gz.gpg"
touch -d '8 days ago' "$work/backups/idleclans-2026-01-01.sql.gz.gpg"
encrypt_fixture "$work/backups/idleclans-2026-01-02.sql.gz.gpg"
touch -d '6 days ago' "$work/backups/idleclans-2026-01-02.sql.gz.gpg"
encrypt_fixture "$work/backups/idleclans-2026-01-04.sql.gz.gpg"
touch -d '10082 minutes ago' "$work/backups/idleclans-2026-01-04.sql.gz.gpg"
encrypt_fixture "$work/backups/idleclans-2026-01-05.sql.gz.gpg"
touch -d '10078 minutes ago' "$work/backups/idleclans-2026-01-05.sql.gz.gpg"
printf 'legacy\n' | gzip >"$work/backups/idleclans-2026-01-03.sql.gz"
touch -d '8 days ago' "$work/backups/idleclans-2026-01-03.sql.gz"
printf 'notes\n' >"$work/backups/notes.txt"
printf 'other\n' >"$work/backups/keep-idleclans-2026-01-01.sql.gz.gpg"
run
if [ "$code" -ne 0 ]; then note "local retention: exited $code"; fi
kept=$(find "$work/backups" -name 'idleclans-*.sql.gz.gpg' | wc -l)
[ "$kept" -eq 3 ] || note "local retention: kept $kept encrypted files, expected today plus the 6-day and just-under-7-day files"
[ ! -e "$work/backups/idleclans-2026-01-01.sql.gz.gpg" ] || note "local retention: kept the 8-day-old encrypted file"
[ -e "$work/backups/idleclans-2026-01-02.sql.gz.gpg" ] || note "local retention: dropped the 6-day-old file"
[ ! -e "$work/backups/idleclans-2026-01-04.sql.gz.gpg" ] || note "local retention: kept a file just over 7 days old"
[ -e "$work/backups/idleclans-2026-01-05.sql.gz.gpg" ] || note "local retention: dropped a file just under 7 days old"
[ -e "$work/backups/idleclans-2026-01-03.sql.gz" ] || note "local retention: deleted a legacy plaintext file"
[ -e "$work/backups/notes.txt" ] || note "local retention: deleted an unrelated file"
[ -e "$work/backups/keep-idleclans-2026-01-01.sql.gz.gpg" ] || note "local retention: deleted a similarly named file"

if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "backup-db: all cases behaved"
