# Metrics

Which numbers we collect, why they exist, and what would change to collect more.

The rule: a metric earns its place only if a decision depends on it. A number that would not change
what we build, where we promote, or whether we keep going is not collected. That is why there is no
per-user tracking here, and no stored usage counters.

## What is measured

The bot itself stores no usage counters. The weekly report reads the tables that exist for
features and checks the market pipeline:

| Question | Metric | Source |
|---|---|---|
| Is the price pipeline healthy? | snapshots per 24 h, hours covered, items covered, daily rows | `price_snapshots`, `price_daily`, `items` |
| Which features are configured? | rows in `digest_channels`, `vault_channels`, `insight_channels`, `watchlists` | those tables |
| Is the stack up and backed up? | container health, newest dump, watchdog state | healthchecks, journald |
| What breaks, and how slow? | error rate, p95 latency | not stored; logs only |
| Does the listing convert? | top.gg views and votes | top.gg dashboard |

We do not store command counts, guild counts, guild joins/leaves, per-guild daily activity,
activation, retention or any other self-collected usage history. `bot_daily` was removed in
migration `026` (2027-01-02); the planned `guild_lifecycle` and `guild_day` tables were dropped
with it.

## The weekly report

`scripts/metrics-report.sh` checks market-pipeline coverage and prints the functional rows that
describe configured features, alerts and watchers. It reads aggregates only, writes nothing, and
prints instead of sending when `TELEGRAM_*` is absent. Those counts are derived at read time from
tables that already exist for delivery; the report is not stored. Run it by hand with
`PRINT=1 bash scripts/metrics-report.sh`; the formatting rules are covered by
`bash scripts/metrics-report.test.sh`.

Questions about top.gg and backup health stay outside the bot on purpose: top.gg already keeps its
own dashboard data, and healthchecks already knows whether the backup arrived. Copying either
into our database would be a second source of truth.

## Deliberately not collected

- Any stored usage or growth history: command counts, guild counts, joins/leaves, weekly active
  guilds, retention cohorts or per-guild daily activity.
- Per-user analytics, command arguments, message content, IP addresses or behavior histories. The
  Discord IDs that are stored belong to features that need them (alerts, consent, server
  subscriptions, vault delivery), and are listed in `site/privacy.md`.
- Funnels, A/B tests and real-time dashboards.

## Privacy

`site/privacy.md` lists each functional row. It states that the bot runs no per-user analytics or
advertising and keeps no aggregate usage counters; the weekly report only reads existing rows and
does not write new ones.
