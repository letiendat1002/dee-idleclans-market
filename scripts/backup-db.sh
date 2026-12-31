#!/usr/bin/env bash
#
# Dump the bot database into encrypted backups and keep the newest dumps.
#
# Runs on the host through `docker exec`, so it needs no database port and no
# credentials in the environment: the container already holds both. The dump is
# streamed through gzip into GPG for BACKUP_GPG_RECIPIENT and written to a
# temporary 0600 ciphertext, which is moved into place only after the ciphertext
# verifies. Plaintext never touches disk and a missing recipient or gpg refuses
# to run; keys are never stored in this repository.
set -euo pipefail
umask 077

CONTAINER=${CONTAINER:-dee-idleclans-helper-postgres}
DB=${DB:-idleclans}
DB_USER=${DB_USER:-idleclans}
BACKUP_DIR=${BACKUP_DIR:-$HOME/backups/idleclans}
KEEP=${KEEP:-7}
BACKUP_ATTEMPTS=${BACKUP_ATTEMPTS:-3}
RETRY_DELAY=${RETRY_DELAY:-15}
ATTEMPT_TIMEOUT=${ATTEMPT_TIMEOUT:-300}
BACKUP_GPG_RECIPIENT=${BACKUP_GPG_RECIPIENT:-}

if [ -z "$BACKUP_GPG_RECIPIENT" ]; then
  echo "$(date -Is) ERROR BACKUP_GPG_RECIPIENT is not set: refusing to write an unencrypted backup" >&2
  exit 1
fi
if ! command -v gpg >/dev/null 2>&1; then
  echo "$(date -Is) ERROR gpg is not installed: refusing to write an unencrypted backup" >&2
  exit 1
fi

STAMP=$(date +%F)
OUT="$BACKUP_DIR/idleclans-$STAMP.sql.gz.gpg"
TMP="$OUT.part"
MONTH=$(date +%Y-%m)
ARCHIVE="$BACKUP_DIR/price_daily-$MONTH.sql.gz.gpg"
ARCHIVE_TMP="$ARCHIVE.part"

ciphertext_ok() {
  local file=$1 packets
  [ -s "$file" ] || return 1
  packets=$(gpg --batch --no-tty --list-packets "$file" 2>/dev/null) || return 1
  case "$packets" in
    *':pubkey enc packet:'*) ;;
    *) return 1 ;;
  esac
  case "$packets" in
    *':encrypted data packet:'*) ;;
    *) return 1 ;;
  esac
  gpg --batch --quiet --no-tty --decrypt "$file" 2>/dev/null | gzip -t || return 1
}

if [ "${1:-}" = "--dump-attempt" ]; then
  TMP=${2:?missing dump target}
  docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB" --no-owner --no-privileges \
    | gzip \
    | gpg --batch --yes --no-tty --trust-model always \
        --recipient "$BACKUP_GPG_RECIPIENT" --output "$TMP" --encrypt \
    || exit 3
  ciphertext_ok "$TMP" || exit 2
  exit 0
fi

mkdir -p "$BACKUP_DIR"
trap 'rm -f -- "$TMP" "$ARCHIVE_TMP"' EXIT

# Hourly tick, one file per UTC day: every run overwrites the day's local file, so
# the newest local dump is at most one hour old. Off-site upload starts with the
# new day's file and is skipped once that object exists (see below). The host is
# a server now; the old "first tick of an awake day" guard existed for a laptop
# that suspended and silently lost the day's backup.
attempt=1
verified=0
last_stage=dump_compress_encrypt
while [ "$attempt" -le "$BACKUP_ATTEMPTS" ]; do
  rm -f -- "$TMP"
  rc=0
  timeout --kill-after=15s "$ATTEMPT_TIMEOUT" bash "$0" --dump-attempt "$TMP" && rc=0 || rc=$?
  if [ "$rc" -eq 0 ]; then
    verified=1
    break
  fi
  case "$rc" in
    2) last_stage=verify ;;
    3) last_stage=dump_compress_encrypt ;;
    124|137) last_stage=timed_out ;;
    *) last_stage=dump_compress_encrypt ;;
  esac
  printf '%s backup attempt=%s/%s stage=%s failed (status=%s)\n' "$(date -Is)" "$attempt" "$BACKUP_ATTEMPTS" "$last_stage" "$rc" >&2
  if [ "$attempt" -lt "$BACKUP_ATTEMPTS" ]; then
    sleep "$RETRY_DELAY"
  fi
  attempt=$((attempt + 1))
done
if [ "$verified" -ne 1 ]; then
  echo "$(date -Is) ERROR backup failed after $BACKUP_ATTEMPTS attempts (last stage: $last_stage)" >&2
  exit 1
fi
mv "$TMP" "$OUT"

# Only the encrypted names this script writes are pruned; unrelated files and
# legacy plaintext dumps are left for the owner to retire after a verified drill.
# `KEEP` is days: a stretch of failed dumps cannot keep old data past the
# window once a run succeeds. If the timer itself stops running, deletion waits
# for the next successful run.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'idleclans-*.sql.gz.gpg' \
  -mmin +"$((KEEP * 1440))" -delete

# The rolling window is days; the price archive is meant to outlive it for years.
# One table-only dump per month is kept and never deleted, so a bad restore or a
# runaway delete cannot take the history with it.
# shortcut: the local copies sit on the same disk as the database, so they
# survive those two and not a dead disk. RCLONE_REMOTE closes that gap; with it
# unset the script is local-only (docs/DEPLOYMENT.md 8.6).
if [ ! -f "$ARCHIVE" ]; then
  if docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB" -t price_daily \
    --no-owner --no-privileges \
    | gzip \
    | gpg --batch --yes --no-tty --trust-model always \
        --recipient "$BACKUP_GPG_RECIPIENT" --output "$ARCHIVE_TMP" --encrypt \
    && ciphertext_ok "$ARCHIVE_TMP"; then
    mv "$ARCHIVE_TMP" "$ARCHIVE"
    echo "$(date -Is) archive $(du -h "$ARCHIVE" | cut -f1) $ARCHIVE"
  else
    rm -f -- "$ARCHIVE_TMP"
    echo "$(date -Is) ERROR archive encryption failed: $ARCHIVE" >&2
    exit 1
  fi
fi


# Optional off-host copy. Nothing is installed or configured here: set
# RCLONE_REMOTE (e.g. b2:<bucket>) and the monthly archive plus the newest daily
# dump are copied there. B2 keeps a hidden version on every overwrite, so the
# daily dump is uploaded only once per UTC day; later hourly ticks retry if that
# upload failed, then leave the object alone. Unset means local only, which
# survives a bad restore and not a dead disk -- see docs/DEPLOYMENT.md 8.6.
if [ -n "${RCLONE_REMOTE:-}" ]; then
  if command -v rclone >/dev/null 2>&1; then
    # --retries rides out a transient DNS or network blip instead of failing the
    # day's backup; the staleness alert in watchdog.sh is the backstop.
    RCLONE_RETRIES=${RCLONE_RETRIES:-3}
    # Every dump is a full snapshot, so older copies only cover a corrupt newest
    # one. Three days keeps that safety net; hourly overwrites used to create a
    # hidden B2 version per run, which filled the free 10 GB cap.
    RCLONE_RETENTION_DAYS=${RCLONE_RETENTION_DAYS:-3}
    # A failed listing must not look like an empty bucket: treating it as absent would
    # re-upload an existing daily object and recreate the hourly versions avoided here.
    if ! REMOTE_FILES=$(rclone lsf "$RCLONE_REMOTE" --files-only -R --format p 2>/dev/null); then
      echo "$(date -Is) WARN refusing off-site sync: cannot list $RCLONE_REMOTE; no upload" >&2
      exit 1
    fi
    DAILY_REMOTE="daily/idleclans-$STAMP.sql.gz.gpg"
    ARCHIVE_REMOTE="price_daily-$MONTH.sql.gz.gpg"
    if grep -Fxq "$ARCHIVE_REMOTE" <<<"$REMOTE_FILES"; then
      echo "$(date -Is) archive already on $RCLONE_REMOTE"
    else
      rclone copy "$ARCHIVE" "$RCLONE_REMOTE" --retries "$RCLONE_RETRIES" --log-level ERROR
      echo "$(date -Is) archive uploaded to $RCLONE_REMOTE"
    fi
    if grep -Fxq "$DAILY_REMOTE" <<<"$REMOTE_FILES"; then
      echo "$(date -Is) daily already on $RCLONE_REMOTE"
    else
      rclone copy "$OUT" "$RCLONE_REMOTE/daily" --retries "$RCLONE_RETRIES" --log-level ERROR
      echo "$(date -Is) daily uploaded to $RCLONE_REMOTE"
    fi
    rclone delete "$RCLONE_REMOTE/daily" --min-age "${RCLONE_RETENTION_DAYS}d" --include "idleclans-*.sql.gz.gpg" \
      --retries "$RCLONE_RETRIES" --log-level ERROR
    # Retire legacy plaintext daily dumps now that today's encrypted copy exists.
    # The monthly archive is in the bucket root and is not touched here.
    if ! rclone delete "$RCLONE_REMOTE/daily" --include "idleclans-*.sql.gz" \
      --retries "$RCLONE_RETRIES" --log-level ERROR; then
      echo "$(date -Is) ERROR failed to remove legacy plaintext daily dumps from $RCLONE_REMOTE/daily" >&2
      exit 1
    fi
    # B2 hides an object version on overwrite; `delete` removes only the current one.
    # Clear the old daily versions so the off-site retention window is real. The
    # monthly archive lives in the bucket root and is left alone.
    if ! rclone backend cleanup-hidden "$RCLONE_REMOTE/daily" \
      --retries "$RCLONE_RETRIES" --log-level ERROR; then
      echo "$(date -Is) ERROR failed to remove hidden daily versions from $RCLONE_REMOTE/daily" >&2
      exit 1
    fi
  else
    echo "$(date -Is) WARN RCLONE_REMOTE is set but rclone is not installed; local only"
  fi
fi

echo "$(date -Is) ok $(du -h "$OUT" | cut -f1) $OUT"

# Dead-man's switch. Every other check in this repository runs on this machine,
# so none of them can report that the machine stopped running: an external
# checker notices the absence of a ping, which is the one signal a dead host can
# still send. Unset means no ping, so the script works without an account.
if [ -n "${HEALTHCHECK_URL:-}" ]; then
  if curl -fsS -m 10 --retry 2 -o /dev/null "$HEALTHCHECK_URL"; then
    echo "$(date -Is) healthcheck pinged"
  else
    echo "$(date -Is) WARN healthcheck ping failed"
  fi
fi
