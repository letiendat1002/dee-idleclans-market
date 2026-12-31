#!/usr/bin/env bash
#
# Drive scripts/watchdog.sh against stubs and assert what the channel is told.
# The rules under test: a healthy stack says nothing, one outage produces one
# "restarting" line and one "back up" line, an outage inside the cooldown stays
# silent, and a recovery is only announced when the outage was. Nothing here
# touches Docker, the network or real backups.
#
# Usage: bash scripts/watchdog.test.sh   (exit 0 = every case behaved)
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/dih-watchdog-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/repo/scripts" "$work/backups"

cp "$root/scripts/watchdog.sh" "$root/scripts/notify-status.sh" "$work/repo/scripts/"
printf 'DISCORD_TOKEN=stub\nDIH_UPDATES_WEBHOOK=https://example.invalid/hook\n' >"$work/repo/.env"
# A fresh dump keeps the backup and drill alarms quiet for every case.
: >"$work/backups/idleclans-test.sql.gz.gpg"
cat >"$work/bin/docker" <<'STUB'
#!/usr/bin/env bash
case "${1:-}" in
  inspect) printf '%s\n' "${STUB_HEALTH:?}" ;;
  compose) [ "${2:-}" = ps ] && printf 'fakeid\n' ;;
esac
exit 0
STUB

# The webhook body arrives as `--data @file`, so the stub copies the payload
# itself, which is what the cases assert on.
cat >"$work/bin/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_HOOK:?}.calls"
for arg in "$@"; do
  case "$arg" in
    @*) if [ -f "${arg#@}" ]; then cat "${arg#@}" >>"${STUB_HOOK:?}"; printf '\n' >>"${STUB_HOOK:?}"; fi ;;
  esac
done
case "$*" in *"/users/@me/channels"*) printf '{"id":"12345"}\n' ;; esac
exit 0
STUB

cat >"$work/bin/rclone" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "${STUB_RCLONE_JSON:-[]}"
STUB
chmod +x "$work/bin"/*

hook="$work/hook.log"
state="$work/watchdog-state"
: >"$hook"
: >"$hook.calls"
printf 'ALERT_DISCORD_USER=42\n' >"$work/alert.env"

run() { # <health>
  ( cd "$work/repo" && env PATH="$work/bin:$PATH" REPO_DIR="$work/repo" STATE_FILE="$state" \
      BACKUP_DIR="$work/backups" SERVICES=bot STUB_HEALTH="$1" STUB_HOOK="$hook" \
      ALERT_ENV="$work/alert.env" ALERT_COOLDOWN_S=0 \
      bash scripts/watchdog.sh ) >"$work/last.log" 2>&1
}
run_remote() {
  ( cd "$work/repo" && env PATH="$work/bin:$PATH" REPO_DIR="$work/repo" STATE_FILE="$state" \
      BACKUP_DIR="$work/backups" SERVICES=bot STUB_HEALTH=healthy STUB_HOOK="$hook" \
      ALERT_ENV="$work/alert.env" ALERT_COOLDOWN_S=0 RCLONE_REMOTE=b2:bucket \
      STUB_RCLONE_JSON="$1" bash scripts/watchdog.sh ) >"$work/last.log" 2>&1
}
count() { grep -c '^{' "$hook" 2>/dev/null || true; }
fail() { echo "FAIL $1"; sed 's/^/    /' "$work/last.log" | tail -5; exit 1; }

run healthy
[ "$(count)" = 0 ] || fail 'a healthy stack posted to the channel'
[ ! -f "$state" ] || fail 'a healthy stack wrote a state file'

run unhealthy
[ "$(count)" = 1 ] || fail "one outage posted $(count) messages, expected 1"
grep -qF 'Restarting the bot' "$hook" || fail 'the outage message is missing'
grep -qF '"allowed_mentions":{"parse":[]}' "$hook" || fail 'the outage message could ping a role'
grep -qF '<@&' "$hook" && fail 'the outage message mentions a role'
grep -q '^unhealthy ' "$state" || fail "state after an outage is '$(cat "$state")'"

run healthy
[ "$(count)" = 2 ] || fail "recovery posted $(count) total messages, expected 2"
grep -qF 'Bot back up' "$hook" || fail 'the recovery message is missing'
grep -q '^healthy ' "$state" || fail "state after a recovery is '$(cat "$state")'"

run unhealthy
[ "$(count)" = 2 ] || fail "a second outage inside the cooldown posted $(count) total, expected 2"
grep -q '^unhealthy ' "$state" || fail "state after a silent outage is '$(cat "$state")'"

run healthy
[ "$(count)" = 2 ] || fail "a recovery of a silent outage posted $(count) total, expected 2"

# A legacy plaintext dump is still noticed during the transition, so the
# backup alarm does not fire just because the name changed.
mkdir -p "$work/backups-legacy"
: >"$work/backups-legacy/idleclans-legacy.sql.gz"
: >"$hook.calls"
( cd "$work/repo" && env PATH="$work/bin:$PATH" REPO_DIR="$work/repo" STATE_FILE="$state" \
    BACKUP_DIR="$work/backups-legacy" SERVICES=bot STUB_HEALTH=healthy STUB_HOOK="$hook" \
    ALERT_ENV="$work/alert.env" ALERT_COOLDOWN_S=0 \
    bash scripts/watchdog.sh ) >"$work/last.log" 2>&1
grep -q 'BACKUP STALE' "$hook.calls" && fail 'a fresh legacy plaintext dump raised a backup alarm'
# Alarm paths: the cases above keep the dump fresh, so none of these fired yet.
# A dump five hours old breaches the 3h limit and must DM the owner.
touch -d '5 hours ago' "$work/backups/idleclans-test.sql.gz.gpg"
run healthy
grep -q 'BACKUP STALE' "$hook.calls" || fail 'a stale local dump raised no backup alarm'
grep -q 'alert sent to 42' "$work/last.log" || fail 'the stale-backup alarm was not sent'

# An empty off-site listing must raise the off-site alarm on its own.
: >"$hook.calls"
( cd "$work/repo" && env PATH="$work/bin:$PATH" REPO_DIR="$work/repo" STATE_FILE="$state" \
    BACKUP_DIR="$work/backups" SERVICES=bot STUB_HEALTH=healthy STUB_HOOK="$hook" \
    ALERT_ENV="$work/alert.env" ALERT_COOLDOWN_S=0 RCLONE_REMOTE=b2:bucket \
    bash scripts/watchdog.sh ) >"$work/last.log" 2>&1
grep -q 'OFF-SITE BACKUP EMPTY' "$hook.calls" || fail 'an empty off-site listing raised no alarm'

# A drill stamp older than the limit must raise the drill alarm.
: >"$hook.calls"
touch "$work/backups/idleclans-test.sql.gz.gpg"
touch -d '46 days ago' "$work/backups/.last-drill"
run healthy
grep -q 'RESTORE DRILL OVERDUE' "$hook.calls" || fail 'an overdue drill raised no alarm'

# A daily off-site copy is up to 24h old: 25h is inside the 26h default, 27h is not.
touch "$work/backups/idleclans-test.sql.gz.gpg"
touch "$work/backups/.last-drill"
: >"$hook.calls"
recent=$(date -u -d '25 hours ago' +%Y-%m-%dT%H:%M:%SZ)
run_remote "[{\"Path\":\"daily/idleclans-test.sql.gz.gpg\",\"ModTime\":\"$recent\"}]"
if grep -q 'OFF-SITE BACKUP STALE' "$hook.calls"; then
  fail 'a 25h off-site copy raised the stale alarm under the 26h default'
fi
: >"$hook.calls"
old=$(date -u -d '27 hours ago' +%Y-%m-%dT%H:%M:%SZ)
run_remote "[{\"Path\":\"daily/idleclans-test.sql.gz.gpg\",\"ModTime\":\"$old\"}]"
grep -q 'OFF-SITE BACKUP STALE' "$hook.calls" || fail 'a 27h off-site copy raised no stale alarm'

echo 'watchdog: 11 cases ok'
