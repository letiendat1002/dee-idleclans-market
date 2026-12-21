#!/usr/bin/env bash
#
# Drive scripts/metrics-report.sh against stubs and assert the message it builds.
# The rules under test: every number lands in its line, a missing bot_daily is
# reported as n/a instead of crashing the run, a send failure exits non-zero, and
# PRINT=1 never posts. Nothing here touches Docker, the network or a database.
#
# Usage: bash scripts/metrics-report.test.sh   (exit 0 = every case behaved)
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/dih-metrics-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/repo/scripts"
cp "$root/scripts/metrics-report.sh" "$work/repo/scripts/"

rows='snap24|451203
items24|1009
items7|639
newest_min|3
hours24|24
days7|7
daily_max|2026-12-16
feature_items|133
feature_max|2026-12-17
bucket_items|136
vault7|53
insight7|6
alerts7|12
alert_guilds|2
digest|1
vault|1
insight|1
watchlists|3
watcher_users|1
guilds_cfg|3'

cat >"$work/bin/docker" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *to_regclass*) printf '%s\n' "${STUB_HAS_DAILY:-t}" ;;
  *bot_daily*)   printf '%s\n' "${STUB_DAILY:-42 commands, 12 logged days, 5 guilds}" ;;
  *psql*)        printf '%s\n' "${STUB_ROWS:?}" ;;
  *)             printf 'idleclans idleclans\n' ;;
esac
exit 0
STUB

cat >"$work/bin/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${STUB_CURL_LOG:?}"
[ "${STUB_CURL_FAIL:-0}" = 1 ] && exit 7
exit 0
STUB
chmod +x "$work/bin/docker" "$work/bin/curl"

cases=0
fail=0
check() {
  local name=$1 needle=$2 haystack=$3
  cases=$((cases + 1))
  if grep -qF -- "$needle" <<<"$haystack"; then
    printf 'ok   %s\n' "$name"
  else
    printf 'FAIL %s: missing %s\n' "$name" "$needle"
    fail=$((fail + 1))
  fi
}

run() { PATH="$work/bin:$PATH" REPO_DIR="$work/repo" STUB_ROWS="$rows" env "$@"; }

out=$(run PRINT=1 STUB_HAS_DAILY=t bash "$work/repo/scripts/metrics-report.sh")
check "pipeline numbers" "snapshots 451203, newest 3 min ago" "$out"
check "item coverage" "items 1009 (639 over 7d)" "$out"
check "coverage numbers" "hours 24/24, daily rows 7/7, latest 2026-12-16" "$out"
check "feature and bucket coverage" "features 133 items (latest 2026-12-17), trade buckets 136 items" "$out"
check "usage numbers"   "alert items signalled 12 across 2 guild(s)" "$out"
check "adoption numbers" "features: digest 1, vault 1, insight 1, watchlists 3 (1 users)" "$out"
check "bot_daily present" "bot_daily: 42 commands, 12 logged days, 5 guilds" "$out"

out=$(run PRINT=1 STUB_HAS_DAILY=f bash "$work/repo/scripts/metrics-report.sh")
check "bot_daily missing says so" "bot_daily: not deployed yet (v1.9.0)" "$out"
cases=$((cases + 1))
if grep -qF "42 commands" <<<"$out"; then
  printf 'FAIL bot_daily missing must not invent numbers\n'; fail=$((fail + 1))
else
  printf 'ok   bot_daily missing invents nothing\n'
fi

log="$work/curl.log"
: >"$log"
run TELEGRAM_BOT_TOKEN=tok TELEGRAM_CHAT_ID=42 STUB_CURL_LOG="$log" STUB_HAS_DAILY=t \
  bash "$work/repo/scripts/metrics-report.sh" >/dev/null
check "posts when configured" "sendMessage" "$(cat "$log")"
check "carries the chat id" "chat_id=42" "$(cat "$log")"
check "carries the message"  "METRICS" "$(cat "$log")"

cases=$((cases + 1))
if run TELEGRAM_BOT_TOKEN=tok TELEGRAM_CHAT_ID=42 STUB_CURL_LOG="$log" STUB_CURL_FAIL=1 \
     bash "$work/repo/scripts/metrics-report.sh" >/dev/null 2>"$work/err"; then
  printf 'FAIL a failed send must exit non-zero\n'; fail=$((fail + 1))
else
  printf 'ok   a failed send exits non-zero\n'
fi

printf 'metrics-report: %s cases, %s failed\n' "$cases" "$fail"
[ "$fail" -eq 0 ]
