#!/usr/bin/env bash
#
# Weekly metrics report: is the price pipeline healthy, and are the features
# being used? Reads the database and posts one message to the owner; writes
# nothing. With PRINT=1, or when the Telegram variables are missing, it prints
# the message instead, so it is safe to run by hand.
#
# Usage: bash scripts/metrics-report.sh
#        PRINT=1 bash scripts/metrics-report.sh
set -euo pipefail

REPO_DIR=${REPO_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}
cd "$REPO_DIR"

# The compose file defaults both names to "idleclans"; ask the container instead
# of repeating the default here, so a rename cannot silently point at nothing.
read -r PGUSER PGDATABASE <<<"$(
  docker compose exec -T postgres sh -c 'printf "%s %s" "${POSTGRES_USER:-idleclans}" "${POSTGRES_DB:-idleclans}"' </dev/null
)"

q() {
  docker compose exec -T postgres psql -U "$PGUSER" -d "$PGDATABASE" \
    -At -F '|' -v ON_ERROR_STOP=1 -c "$1" </dev/null
}

# One round trip for every number: aggregate reads only, no row leaves the host.
rows=$(q "
  SELECT 'snap24', count(*)::text FROM price_snapshots WHERE captured_at >= now() - interval '24 hours'
  UNION ALL SELECT 'items24', count(DISTINCT item_id)::text FROM price_snapshots WHERE captured_at >= now() - interval '24 hours'
  UNION ALL SELECT 'items7', count(DISTINCT item_id)::text FROM price_snapshots WHERE captured_at >= now() - interval '7 days'
  UNION ALL SELECT 'newest_min', coalesce(round(extract(epoch FROM now() - max(captured_at)) / 60)::int, -1)::text FROM price_snapshots
  UNION ALL SELECT 'hours24', count(DISTINCT date_trunc('hour', captured_at))::text FROM price_snapshots
    WHERE captured_at >= date_trunc('hour', now()) - interval '24 hours' AND captured_at < date_trunc('hour', now())
  UNION ALL SELECT 'days7', count(DISTINCT day)::text FROM price_daily WHERE day >= current_date - 7
  UNION ALL SELECT 'daily_max', coalesce(max(day)::text, 'none') FROM price_daily
  UNION ALL SELECT 'feature_items', count(DISTINCT item_id)::text FROM item_features
  UNION ALL SELECT 'feature_max', coalesce(max(as_of)::text, 'none') FROM item_features
  UNION ALL SELECT 'bucket_items', count(DISTINCT item_id)::text FROM trade_buckets
  UNION ALL SELECT 'vault7', count(*)::text FROM vault_deliveries WHERE delivered_at >= now() - interval '7 days'
  UNION ALL SELECT 'insight7', count(*)::text FROM insight_deliveries WHERE delivered_at >= now() - interval '7 days'
  UNION ALL SELECT 'alerts7', count(*)::text FROM alert_cooldowns WHERE last_signal_at >= now() - interval '7 days'
  UNION ALL SELECT 'alert_guilds', count(DISTINCT guild_id)::text FROM alert_cooldowns WHERE last_signal_at >= now() - interval '7 days'
  UNION ALL SELECT 'digest', count(*)::text FROM digest_channels
  UNION ALL SELECT 'vault', count(*)::text FROM vault_channels
  UNION ALL SELECT 'insight', count(*)::text FROM insight_channels
  UNION ALL SELECT 'watchlists', count(*)::text FROM watchlists
  UNION ALL SELECT 'watcher_users', count(DISTINCT discord_user_id)::text FROM watchlists
  UNION ALL SELECT 'guilds_cfg', count(DISTINCT guild_id)::text FROM guild_settings
")

declare -A m
while IFS='|' read -r key value; do
  [ -n "$key" ] && m[$key]=$value
done <<<"$rows"

# bot_daily ships with v1.9.0. Until the deploy lands, say so instead of failing
# every weekly run on a table that does not exist yet.
daily="not deployed yet (v1.9.0)"
if [ "$(q "SELECT to_regclass('public.bot_daily') IS NOT NULL")" = t ]; then
  daily=$(q "SELECT coalesce(sum(commands), 0) || ' commands, ' || count(DISTINCT day)
                    || ' logged days, ' || coalesce(max(guilds), 0) || ' guilds'
               FROM bot_daily WHERE day >= current_date - 7")
fi

message=$(printf 'METRICS %s UTC\n\nPIPELINE (24h)\nsnapshots %s, newest %s min ago\nitems %s (%s over 7d)\nhours %s/24, daily rows %s/7, latest %s\nfeatures %s items (latest %s), trade buckets %s items\n\nUSAGE (7d)\nvault posts %s, insight cards %s\nalert items signalled %s across %s guild(s)\nfeatures: digest %s, vault %s, insight %s, watchlists %s (%s users)\nguilds configured %s\nbot_daily: %s\n' \
  "$(date -u +%F)" \
  "${m[snap24]}" "${m[newest_min]}" "${m[items24]}" "${m[items7]}" "${m[hours24]}" "${m[days7]}" \
  "${m[daily_max]}" "${m[feature_items]}" "${m[feature_max]}" "${m[bucket_items]}" \
  "${m[vault7]}" "${m[insight7]}" "${m[alerts7]}" "${m[alert_guilds]}" \
  "${m[digest]}" "${m[vault]}" "${m[insight]}" "${m[watchlists]}" "${m[watcher_users]}" \
  "${m[guilds_cfg]}" "$daily")

if [ "${PRINT:-0}" = 1 ] || [ -z "${TELEGRAM_BOT_TOKEN:-}" ] || [ -z "${TELEGRAM_CHAT_ID:-}" ]; then
  printf '%s\n' "$message"
  [ "${PRINT:-0}" = 1 ] && exit 0
  echo "TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID unset: printed instead of sent" >&2
  exit 0
fi

curl -fsS -m 15 -o /dev/null \
  --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" \
  --data-urlencode "text=$message" \
  "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage" \
  || { echo "weekly metrics report failed to send" >&2; exit 1; }
