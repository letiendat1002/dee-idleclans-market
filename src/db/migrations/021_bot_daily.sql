-- One row per UTC day: how many guilds the bot is in, and how many slash commands
-- ran. Aggregate only, no user or guild identifiers; disclosed in site/privacy.md
-- and read by scripts/metrics-report.sh.
CREATE TABLE IF NOT EXISTS bot_daily (
  day      DATE PRIMARY KEY,
  guilds   INTEGER,
  commands INTEGER NOT NULL DEFAULT 0
);
