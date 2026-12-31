#!/usr/bin/env bash
#
# Drive restore-drill.sh against stubs: an encrypted dump round-trips through
# GPG and gunzip without a plaintext file, legacy plaintext dumps still restore,
# a corrupt stream or a missing private key fails before the scratch database is
# touched, and the remote copy includes both encrypted and legacy names.
#
# Nothing here touches Docker, the network, rclone, or the user's keyring:
# `docker` and `rclone` are stubs and gpg runs with a temporary GNUPGHOME.
#
# Usage: bash scripts/restore-drill.test.sh   (exit 0 = every case behaved)
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/dih-restore-test.XXXXXX")
real_gpg=$(command -v gpg)
gnupg="$work/gnupg"
empty_gnupg="$work/empty-gnupg"
mkdir -p "$work/bin" "$gnupg" "$empty_gnupg"
chmod 700 "$gnupg" "$empty_gnupg"

cleanup() {
  GNUPGHOME="$gnupg" gpgconf --kill gpg-agent >/dev/null 2>&1 || true
  GNUPGHOME="$empty_gnupg" gpgconf --kill gpg-agent >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

GNUPGHOME="$gnupg" "$real_gpg" --batch --pinentry-mode loopback --passphrase '' \
  --quick-generate-key 'Restore Test <restore-test@example.invalid>' default default never >/dev/null 2>&1
recipient=$(GNUPGHOME="$gnupg" "$real_gpg" --batch --with-colons --list-keys 'restore-test@example.invalid' \
  | awk -F: '$1 == "fpr" { print $10; exit }')
[ -n "$recipient" ] || { echo 'test setup: could not create the throwaway GPG key' >&2; exit 1; }

stubs="$work/bin"

cat >"$stubs/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_DOCKER_LOG:?}"
if [[ "$*" == *" -tA "* ]] || [[ "$*" == *"SELECT"* ]]; then
  printf '10\n'
  exit 0
fi
if [[ "$*" == *"psql"* ]] && [[ "$*" != *" -c "* ]]; then
  cat >>"${STUB_RESTORE_LOG:?}"
  exit 0
fi
exit 0
STUB

cat >"$stubs/rclone" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_RCLONE_LOG:?}"
exit 0
STUB
chmod +x "$stubs"/*

failed=0
note() {
  echo "FAIL $1"
  failed=1
}

backup_dir=
new_case() {
  backup_dir="$work/$1"
  rm -rf "$backup_dir"
  mkdir -p "$backup_dir"
  rm -f "$work/docker.log" "$work/restore.log" "$work/rclone.log" "$work/out"
}

encrypt_fixture() { # <output file> <sql text>
  printf '%s\n' "$2" | gzip \
    | GNUPGHOME="$gnupg" "$real_gpg" --batch --yes --no-tty --trust-model always \
        --recipient "$recipient" --output "$1" --encrypt
}

run_drill() {
  local drill_home=${RUN_GNUPGHOME:-$gnupg}
  set +e
  env PATH="$stubs:$PATH" \
    BACKUP_DIR="$backup_dir" \
    GNUPGHOME="$drill_home" \
    DRILL_FROM_REMOTE="${DRILL_FROM_REMOTE:-0}" \
    RCLONE_REMOTE="${RCLONE_REMOTE:-}" \
    STUB_DOCKER_LOG="$work/docker.log" \
    STUB_RESTORE_LOG="$work/restore.log" \
    STUB_RCLONE_LOG="$work/rclone.log" \
    bash "$root/scripts/restore-drill.sh" "$@" >"$work/out" 2>&1
  code=$?
  set -e
}

# 1. An encrypted dump decrypts through GPG and restores; nothing is written to disk.
new_case encrypted
dump="$backup_dir/idleclans-2026-12-31.sql.gz.gpg"
encrypt_fixture "$dump" 'CREATE TABLE restored_marker();'
run_drill "$dump"
if [ "$code" -ne 0 ]; then
  note "encrypted round-trip: exited $code"
  sed -n '1,5p' "$work/out"
fi
grep -q 'restored_marker' "$work/restore.log" || note "encrypted round-trip: SQL did not reach psql"
grep -q 'restore drill passed' "$work/out" || note "encrypted round-trip: no passing log"
[ -e "$backup_dir/.last-drill" ] || note "encrypted round-trip: no .last-drill stamp"
leftover=$(find "$backup_dir" -type f ! -name '*.sql.gz.gpg' ! -name '.last-drill' -print -quit)
[ -z "$leftover" ] || note "encrypted round-trip: wrote decrypted data to $leftover"

# 2. A legacy plaintext dump still restores during the transition.
new_case legacy
dump="$backup_dir/idleclans-2026-12-30.sql.gz"
printf 'legacy_marker\n' | gzip >"$dump"
run_drill "$dump"
if [ "$code" -ne 0 ]; then
  note "legacy plaintext: exited $code"
  sed -n '1,5p' "$work/out"
fi
grep -q 'legacy_marker' "$work/restore.log" || note "legacy plaintext: SQL did not reach psql"
grep -q 'restore drill passed' "$work/out" || note "legacy plaintext: no passing log"
[ -e "$backup_dir/.last-drill" ] || note "legacy plaintext: no .last-drill stamp"

# 3. No argument chooses the newest dump across both encrypted and legacy names.
new_case newest
legacy="$backup_dir/idleclans-2026-12-30.sql.gz"
encrypted="$backup_dir/idleclans-2026-12-31.sql.gz.gpg"
printf 'legacy_marker\n' | gzip >"$legacy"
encrypt_fixture "$encrypted" 'encrypted_marker'
touch -d '2026-12-30 00:00' "$legacy"
touch -d '2026-12-31 00:00' "$encrypted"
run_drill
if [ "$code" -ne 0 ]; then
  note "newest selection: exited $code"
  sed -n '1,5p' "$work/out"
fi
grep -q 'encrypted_marker' "$work/restore.log" || note "newest selection: did not pick the newer encrypted dump"
if grep -q 'legacy_marker' "$work/restore.log"; then
  note "newest selection: restored the older legacy dump"
fi

# 4. Remote restore copies both encrypted and legacy names, then restores the encrypted one.
new_case remote
mkdir -p "$backup_dir/drill"
encrypt_fixture "$backup_dir/drill/idleclans-2026-12-31.sql.gz.gpg" 'remote_marker'
DRILL_FROM_REMOTE=1 RCLONE_REMOTE=b2:bucket run_drill
if [ "$code" -ne 0 ]; then
  note "remote restore: exited $code"
  sed -n '1,5p' "$work/out"
fi
grep -q 'copy b2:bucket/daily' "$work/rclone.log" || note "remote restore: rclone copy not called"
grep -qF -- '--include idleclans-*.sql.gz.gpg' "$work/rclone.log" ||
  note "remote restore: encrypted include missing"
grep -qF -- '--include idleclans-*.sql.gz' "$work/rclone.log" ||
  note "remote restore: legacy include missing"
grep -q 'remote_marker' "$work/restore.log" || note "remote restore: encrypted dump did not restore"

# 5. A corrupt gzip stream inside valid encryption fails before the scratch DB is touched.
new_case corrupt-gzip
dump="$backup_dir/idleclans-2026-12-31.sql.gz.gpg"
printf 'not a gzip stream' \
  | GNUPGHOME="$gnupg" "$real_gpg" --batch --yes --no-tty --trust-model always \
      --recipient "$recipient" --output "$dump" --encrypt
run_drill "$dump"
if [ "$code" -eq 0 ]; then note "corrupt gzip: exited 0"; fi
grep -q 'FAIL cannot decrypt or verify' "$work/out" || note "corrupt gzip: no failure log"
if [ -e "$work/docker.log" ]; then
  note "corrupt gzip: scratch database was touched before validation"
fi
[ -e "$backup_dir/.last-drill" ] && note "corrupt gzip: wrote .last-drill"

# 6. A missing private key fails closed and says which key is needed.
new_case wrong-key
dump="$backup_dir/idleclans-2026-12-31.sql.gz.gpg"
encrypt_fixture "$dump" 'secret_marker'
RUN_GNUPGHOME="$empty_gnupg" run_drill "$dump"
if [ "$code" -eq 0 ]; then note "missing key: exited 0"; fi
grep -q 'FAIL cannot decrypt or verify' "$work/out" || note "missing key: no failure log"
grep -q 'private key for the backup recipient' "$work/out" || note "missing key: no key hint"
if [ -e "$work/docker.log" ]; then
  note "missing key: scratch database was touched before decryption"
fi
[ -e "$backup_dir/.last-drill" ] && note "missing key: wrote .last-drill"

# 7. A corrupted ciphertext fails closed before the scratch DB is touched.
new_case corrupt-ciphertext
dump="$backup_dir/idleclans-2026-12-31.sql.gz.gpg"
encrypt_fixture "$dump" 'secret_marker'
printf 'garbage' >"$dump"
run_drill "$dump"
if [ "$code" -eq 0 ]; then note "corrupt ciphertext: exited 0"; fi
grep -q 'FAIL cannot decrypt or verify' "$work/out" || note "corrupt ciphertext: no failure log"
if [ -e "$work/docker.log" ]; then
  note "corrupt ciphertext: scratch database was touched before decryption"
fi
[ -e "$backup_dir/.last-drill" ] && note "corrupt ciphertext: wrote .last-drill"

# 8. A corrupt legacy plaintext gzip is rejected the same way.
new_case corrupt-legacy
dump="$backup_dir/idleclans-2026-12-31.sql.gz"
printf 'not a gzip stream\n' >"$dump"
run_drill "$dump"
if [ "$code" -eq 0 ]; then note "corrupt legacy: exited 0"; fi
grep -q 'FAIL cannot verify' "$work/out" || note "corrupt legacy: no failure log"
if [ -e "$work/docker.log" ]; then
  note "corrupt legacy: scratch database was touched before validation"
fi
[ -e "$backup_dir/.last-drill" ] && note "corrupt legacy: wrote .last-drill"

if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "restore-drill: all cases behaved"
