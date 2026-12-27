# Metrics

Which numbers we collect, why they exist, and what would change to collect more.

The rule: a metric earns its place only if a decision depends on it. A number that would not change
what we build, where we promote, or whether we keep going is not collected. That is why there is no
per-user tracking here, and why the first version of this table has three empty answers.

## The ten questions

Status is one of **live** (answered today), **deferred** (the query needs data we do not store yet),
or **outside** (answered by a dashboard we do not own).

| # | Question | Metric | Source | Status |
|---|---|---|---|---|
| 1 | Is the bot growing? | net guilds per week (joins − leaves) | `guild_lifecycle` (Phase 1) | deferred |
| 2 | Which guilds still use it? | weekly active guilds, distinct `guild_id` with any activity | `guild_day` (Phase 1) | deferred |
| 3 | How long from join to first use? | activation: first feature use minus joined_at | Phase 1 tables | deferred |
| 4 | Do they stay? | cohort retention W0/W1/W4 | Phase 1 tables | deferred |
| 5 | Which features are on? | rows in `digest_channels`, `vault_channels`, `insight_channels`, `watchlists` | those tables | **live** |
| 6 | How much is it used? | slash commands per day | `bot_daily` | **live** after v1.9.0 |
| 7 | Does the listing convert? | top.gg views and votes → invite uses → guild joins | top.gg dashboard + one invite per channel | **outside** |
| 8 | Is the price pipeline healthy? | snapshots per 24 h, hours covered, items covered, daily rows | `price_snapshots`, `price_daily`, `items` | **live** |
| 9 | Is the stack up and backed up? | container health, newest dump, watchdog state | healthchecks, journald | **outside** |
| 10 | What breaks, and how slow? | error rate, p95 latency | not stored; logs only | deferred |

## The weekly report

`scripts/metrics-report.sh` answers 5, 6 and 8 in one message and posts it to the owner on Monday
08:00 ICT (`dee-idleclans-metrics.timer`). It reads aggregates only, writes nothing, and prints
instead of sending when `TELEGRAM_*` is absent. The report also states the latest `price_daily`
day, `item_features` and `trade_buckets` item breadth, distinct watcher users and logged command
days, so data coverage and adoption cannot hide behind row totals. Run it by hand with
`PRINT=1 bash scripts/metrics-report.sh`; the formatting rules are covered by
`bash scripts/metrics-report.test.sh`.

Questions 7 and 9 stay outside the bot on purpose: top.gg already keeps the server-count history we
push to it through its metrics API, and healthchecks already knows whether the backup arrived.
Copying either into our database would be a second source of truth.

## Phase 1: the threshold is 30 guilds

Below ~30 guilds, WAU and retention are a list of servers you already know, and a chart of them is
noise. At 30 the numbers start to answer questions, so Phase 1 adds exactly two tables:

| Table | Columns | Written |
|---|---|---|
| `guild_lifecycle` | `guild_id`, `joined_at`, `left_at` | on ready, `guildCreate`, `guildDelete` |
| `guild_day` | `guild_id`, `day`, `commands` | counters kept in memory, flushed on a timer — never in the command path |

A note on item coverage: the market feed carries only items that hold an offer, 625–632 of the 1,009
catalogue rows (`MarketService.ts` explains the ratio guard). The report shows coverage against the
7-day high, not against the catalogue, so a normal absence never reads as an outage.

Then a self-hosted Grafana (~400 MB RAM, reads Postgres directly, has a native Discord contact
point) draws the cohort and growth panels from SQL kept in this repo. Metabase is the alternative at
~1.7 GB if the panels must be clickable by someone who does not write SQL; it is not worth the
memory for one reader.

## Deliberately not collected

- Any per-user record, command arguments, message content, IP addresses. The counters are aggregate
  by construction; there is no field to fill with an identifier.
- Funnels and A/B tests: with one or two users they measure nothing.
- Real-time dashboards: no decision here reacts within minutes.

## Privacy

The aggregate daily counters are disclosed in `site/privacy.md` under "What the bot stores". Guild
ids are already stored to deliver digests, vault logs and insight cards, so Phase 1 adds no new
kind of identifier; it adds a per-day count for a guild we already know.
