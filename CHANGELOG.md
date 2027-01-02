# Changelog

All notable changes to Dee IdleClans Market are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

A release is cut from `[Unreleased]` after the host has deployed the commit and
the health gate has passed; the tag is `v` plus the version in `package.json`.

Changes to this repo's docs (GUIDE, UI-DESIGN, VOICE, ROADMAP) are named on a
`Docs:` line under the version that ships them. The private notes repo is never
referenced here; it keeps its own history.

## [Unreleased]

### Added

- `/privacy show` lists the caller's stored price alerts and consent records; `/privacy delete` confirms and then removes the caller's alerts, consent records and cached DM channel. The confirmation uses the same per-user database advisory lock as consent and alert creation; server digest, insight and vault subscriptions stay and are no longer attributed to the caller.
- Every data-storing surface now asks for explicit, purpose-specific consent before writing: price alerts, server digest, server insights and the server vault feed. The prompt is bound to the policy version, records the exact notice text, source event and time, and rejects stale or mismatched prompts; a new policy version asks again. Consent records are stored in the new `privacy_consents` table (migration 023).
- Migration 024 drops creator IDs from the digest, insight and vault subscription tables; migration 025 removes in-game member names and raw messages from `vault_events`, recomputes `event_key` from the remaining non-identifying facts (and remaps delivery rows) so a stable hash of the username/message does not survive, and keeps only the event facts and tier numbers the roll-up needs.

### Security

- Database backups are encrypted client-side with GPG (`BACKUP_GPG_RECIPIENT`) before any local write or Backblaze B2 upload: `pg_dump` streams through gzip into a 0600 temporary ciphertext. Before publishing, the script checks the packets, decrypts the fresh ciphertext and runs `gzip -t`; the monthly `price_daily` archive is encrypted and verified the same way. Restore drills decrypt `.gpg` files through GPG without writing plaintext to disk and still accept legacy `.sql.gz` dumps during the transition; the backup script fails closed without a recipient, the public/private key pair or `gpg`. Local encrypted dumps age out at 7 days by mtime and B2 keeps 3 days of dailies; pruning runs after each successful hourly run, so an outage can delay deletion until the next success. B2 removes old hidden daily versions and retires legacy plaintext daily dumps. The monthly archive is a table-only `price_daily` dump with no personal data and is kept in the bucket root long-term. Local dumps are now `idleclans-YYYY-MM-DD.sql.gz.gpg` and archives `price_daily-YYYY-MM.sql.gz.gpg`.

### Changed

- Diagnostic logs now redact Discord IDs, email addresses, URLs and mentions, replace identifying metadata keys and raw payloads (including API response bodies), keep only allowlisted error names, and drop error messages, stacks and free-form error text.
- The public privacy policy and terms were rewritten for 2026-12-31: named individual controller, accurate data inventory and retention, consent and erasure, backup encryption, legal bases, international transfers, rights and complaints. `/help`, the README, the server guide and the site identify the bot as Unofficial; `/privacy` is listed in the command help, README and guide.
- Added the OFL licence texts for Libre Bodoni and Public Sans, a third-party notices file covering the Fluent Emoji artwork and dependency licences, and explicit notices on the site and README.

- Aggregate daily usage telemetry was removed: `bot_daily` (migration 026) no longer records guild or command counts, the weekly report no longer reads it, and the planned per-guild activity tables were dropped. The privacy policy was updated for 2027-01-02 and the policy version now asks users to consent again.

## [1.13.1] - 2026-12-30

### Fixed

- The database backup now attempts the full dump, compression and verification pipeline up to three times (15s apart, each attempt including verification bounded by a five-minute timeout) and reports the last failed stage, so a transient corrupted gzip stream does not page the owner or leave the day without a dump.
- The deploy script verifies that the running bot and collector containers match the release image derived from `.deployed-sha`; a mismatch refuses a silent `nothing to deploy`, and a mismatched swap is rolled back with the rollback image verified before recording or announcing the release. A failed rollback is reported as failed instead of announced as restored. The production stack boot unit is tracked and calls a helper installed from `scripts/stack-image.sh` outside the checkout, so rolling back to an older revision cannot remove it; the helper derives `IMAGE_TAG` from `.deployed-sha` and fails closed instead of falling back to the stale `:local` image.
- Dependency updates: discord.js 14.29.0 and oxlint 1.99.0.

## [1.13.0] - 2026-12-27

### Added

- X01: the public Market archive (`site/archive.html`) adds a static daily sell-price record and market pulse for all eligible items over 45 completed UTC days; it reads a generated static JSON file, not a runtime API, and preserves gaps, the separate latest snapshot, the method version and contributor counts.
- T01: populated `/price` and `/trades` cards now carry a `Data` field naming source, snapshot/window, unit and coverage; the old footer remains on muted/empty cards and other surfaces.

### Changed

- `/trades` top lists now show one plain item per line with no numbering and no bold on item names; ordering, totals and section headings are kept.

### Fixed

- Autocomplete now guards every handler: a rate-limit or lookup failure before any callback answers an empty choice list, and the item lookup is bounded by the remaining three-second acknowledgement budget (leaving room for the callback). The SQL fallback warms `dee:catalogue:index` in the background; a callback attempt is never retried, even after a rejected response or an exception after a successful one. Production logs showed a `/price` interaction callback near the three-second deadline and one `Unknown interaction` error in the same window; the aggregate PERF maxima cannot tie them to one interaction.
- Catalogue cache invalidation is serialized with the catalogue sync and waits for an in-flight background warm before deleting the index through a strict delete; a failed delete or sync rollback no longer turns an old index into a fresh cache read.
- Offer-book open failures now log the interaction id, custom id, user, interaction age, elapsed time and error, and client errors include Discord's error code. No automatic defer or follow-up retry is added: a click that never reaches the bot or misses the acknowledgement deadline is left to the player's retry.

Docs: `docs/ARCHITECTURE.md` records the autocomplete reply budget, guarded callback fallback and background catalogue warm.
Docs: `docs/UI-DESIGN.md` now specifies the T01 Data field on `/price` and `/trades`, the plain `/trades` item lines and the static Market archive; `docs/DATA-PROVENANCE.md` records the T01 source labels and X01 archive figures; `docs/ARCHITECTURE.md` records the read-only archive export and no-runtime-API boundary; `docs/SETUP.md` records the operator export command.

## [1.12.0] - 2026-12-27

### Added

- `/trades` adds a market-wide trade pulse: the top five most traded items and highest-priced single trades over 24h, 7d, 30d or 1y, with items traded, units traded, the latest trade window and the fetch time; it is the tenth slash command, with a range menu and `Post to channel`.
- `/price` now carries a **Sell & buy orders** button. Its ephemeral card shows up to the top 10 sell prices and buy orders, with units at each level and cumulative units, on demand; it adds no slash command, stamps the fetch time, and fails closed when the vendor's book is unavailable or malformed.

### Changed
- `/help`, the README and the public @mention showcase now link to the Top.gg vote page; the showcase button row adds `Vote on Top.gg` after `Source on GitHub`.
- The shared-snapshot claim now states only that live price and alert answers come from the same 2-minute snapshot; it no longer promises an identical price in the same wall-clock minute or that every answer names its snapshot.
- The `Sell & buy orders` card no longer prints parenthetical side labels or the two explanatory footnotes; the top-10 limit now sits in its footer.
- Weekly metrics report now names the latest daily rollup day, feature and trade-bucket item coverage, distinct watcher users, and logged command days, so coverage and adoption do not hide behind row totals.
- The public @mention showcase now opens with a live Cursed flax sample from the newest snapshot, with its snapshot clock, and names the server-admin `/digest add` setup cue; the sample is omitted when the item missed the last two polls, has no order, or the read fails.
- The hourly backup still rewrites only the local dump; B2 receives the daily dump once per UTC day (and the monthly archive once), so hourly hidden versions can no longer fill the 10 GB free-tier cap. The watchdog's off-site freshness limit is now 26h while the local limit stays 3h.
- If the B2 listing fails, the backup refuses off-site work (exits nonzero) instead of assuming the daily object is absent, so a listing failure cannot silently recreate hourly versions; the local hourly dump still completes.

Docs: `docs/UI-DESIGN.md` now specifies the Offer book button and card, its top-10 scope and naming; `docs/DATA-PROVENANCE.md` records the top-10 offer levels and the combined `dee:comprehensive` cache; `docs/ARCHITECTURE.md` records the six schedulers, the `TradeIngestJob` → `trade_buckets` path, no command reading `price_daily`, and the combined cache; `docs/GUIDE.md` lists the four `/price` buttons; `docs/DISCORD-TESTING.md` records the 2026-12-20 live Offer book check and empty-buy-side pass; `docs/ROADMAP.md` records the current production head and the unreleased `develop` commits; `docs/VOICE.md` now carries the self-explaining-surface rule and `docs/UI-DESIGN.md` records the shorter card.

Docs: `/trades` is specified in `docs/UI-DESIGN.md`, its trade-only fields in `docs/CONVENTIONS.md` §2.2 and `docs/DATA-PROVENANCE.md`; `docs/ARCHITECTURE.md` records `dee:tradepulse:<period>`, TTLs and the shared 10 calls/min budget; `docs/GUIDE.md`, `README.md` and `/help` list the tenth command; `docs/VOICE.md`, `docs/UI-DESIGN.md`, `PRODUCT.md` and the site now scope the snapshot claim to live price and alert answers; `docs/DISCORD-TESTING.md` §13 records the 2026-12-26 dev live pass.

Docs: `docs/UI-DESIGN.md` and `docs/VOICE.md` now list the Top.gg vote entry on `/help` and the fourth showcase button; `docs/GUIDE.md` describes the same links; `PRODUCT.md` lists `/trades` and the `/price` sell & buy orders capability; `docs/ROADMAP.md` records the live Top.gg listing and the remaining dashboard update; `docs/DISCORD-TESTING.md` §14 records the 2026-12-26 live pass.

Docs: `docs/ARCHITECTURE.md` records the once-daily B2 upload and the 3h local / 26h off-site freshness limits; `docs/SETUP.md` names the hourly local timer with daily B2 copy.

Docs: the README, `PRODUCT.md`, `docs/GUIDE.md`, `docs/VOICE.md`, `docs/UI-DESIGN.md` and the site source now say live price and alert answers come from the same 2-minute snapshot; `docs/UI-DESIGN.md` lists the four showcase buttons and the `dim` token; `docs/ENVIRONMENTS.md` adds `dim` to the dev icon mapping.

## [1.11.0] - 2026-12-15

### Added

- Hot insights: a sell-price move that is unusual for its item and against the items moving right
  now posts within minutes, silent, at most twelve a day per channel and never twice for the same
  item inside four hours. Daily insights keep their cadence and cap; `/insight preview` shows the
  newest hot card beside the daily ones.

### Changed

- Market insights: the daily job now builds the market index before the feature build, and each
  row's fluctuation is measured against its own day's market return (`method_version` v3), so
  `isolated_move` claims can post. A flat market day (median return 0) still leaves beta empty.
- Hot insights: a move is now read against the interquartile range of its trailing returns
  (bars moveZ 8 / crossZ 5) instead of the MAD, which was zero for items flat in most buckets
  and silenced the tier on ordinary days. Detector rejections are counted in the perf summary
  (`insight.hot.*`).
- Market insight cards: numbers lead with the absolute move (`fell 5% · far larger than its usual
  daily move`) instead of a printed `×` multiple, which readers took for a price multiple — the
  daily multiple and the hot robust z are sigmas, not multiples of anything. Range positions now
  say `price range`, volume rates say `units a day`, and hot cards keep the same absolute-first
  shape (`up 8% in 15 minutes · far larger than its usual 15-minute move`), with the bucket label
  read from the detector's bucket width (`HOT_BUCKET_MINUTES`), never re-typed in the card.
- Daily insights: the picker now takes the best finding of each pattern first, so
  `timeline_event` and `isolated_move` can post — previously the first pattern in queue order
  took the only daily slot.
- Hot insights: scans run on the newest completed 15-minute bucket instead of every capture,
  and moves under 3% do not post even when statistically unusual.

### Fixed

- Insight scans are marked done only after their work succeeds, and a failing tick is counted
  as failed, so a transient error retries on the next tick instead of losing the day.

Docs: `docs/MARKET-INSIGHTS.md` and `docs/DEFERRED.md` describe the hot tier, the picker and
the retention rules; `docs/ROADMAP.md` records this release.

## [1.10.1] - 2026-12-12

### Added

- Boot notice (D33a): when the bot starts after a silence of at least ten minutes since the newest
  snapshot, it posts one silent line to the updates channel naming the gap and the last snapshot
  clock. Configured by `UPDATES_CHANNEL_ID` and `BOOT_NOTICE_MIN_GAP_MIN`; unset, it only logs.
- The bot pings `BOT_HEALTHCHECK_URL` every five minutes when configured (D33b), so the external
  check going red means the bot itself stopped, not only the host.

## [1.10.0] - 2026-12-12

### Added

- `/graph item` prints a `median` row in the fence — the middle of the window averages,
  unweighted — and draws it as a dashed rule in the chart, named in the legend line. It is a
  median of bucket averages, never of individual sales: the vendor publishes aggregates only.

Docs: `docs/CHART.md`, `docs/DATA-PROVENANCE.md`, `docs/UI-DESIGN.md` and `docs/ROADMAP.md`
describe the new row and mark; `docs/ROADMAP.md` §0 records the decision.

## [1.9.5] - 2026-12-11

### Changed

- Code layout only: every SQL statement now lives in `src/repositories/*.repository.ts`, the pure
  logic in `src/domain/`, and all four scheduled jobs run through `src/jobs/runner.ts` behind a
  Postgres advisory lock. Same statements, same numbers, same copy.
- The compose file states that the bot service runs one replica: the job lock is held per run, so
  a second replica would keep a second cadence of every job.

## [1.9.4] - 2026-12-06

### Fixed

- Alert fanout now separates transient Discord failures from permanent ones, claims each recipient
  once per run through Redis, records sent receipts, reuses the cached DM channel with a stale-channel
  fallback, and stops at a 110-second wall cap. Defaults remain 25 DMs per run at 1-second pacing;
  schema, dependencies and upstream traffic are unchanged.

### Added

- Bounded fanout metrics cover DM send time, DM cache lookup time, claim conflicts, receipt recovery
  and fail-open state.

## [1.9.3] - 2026-12-06

### Changed

- The digest now aggregates each item's 24-hour window in SQL (`count`, `sum`, `min`, `max`) instead
  of loading every snapshot row into the bot, and the alert dispatcher reads that window only for
  items that actually fire. Output, thresholds, schedule, upstream traffic and schema are unchanged.
- The bot now records bounded in-process performance metrics and prints one `performance summary`
  line every five minutes: acknowledgement/final latency, command, SQL, upstream, cache, market
  poll, RSS, heap and event-loop p99. No new dependency or always-on infrastructure.

### Added

- The verification harness covers exhaustive equivalence (634 items), 1,200 property cases, timeout
  failures, a live alert and digest, a 10,000-watch no-fire tick and an 8-hour soak.

Docs: `docs/ROADMAP.md` records the release, the measured before/after and the two limits that remain
(10k Discord fanout is not measurable locally; p95 rose after a host suspend and returned to 194 ms
on the post-soak spot check).

## [1.9.2] - 2026-12-04

### Changed

- Display name is **Dee IdleClans Market** (was Dee IdleClans Helper). Body copy keeps the game's
  spelling `Idle Clans` (two words) for the search phrase.
- The repository is now `dee-idleclans-market`, so the Pages URL is
  `https://letiendat1002.github.io/dee-idleclans-market/`. GitHub does not redirect project site
  URLs; the old URL returns 404.
- The community invite is `discord.gg/cx4qgupseq`; Discord grants `Dee Customer` and `Lurker` from
  the invite itself, with no bot code involved.
- The official icon replaces the placeholder everywhere: the Discord app avatar, the site favicon,
  apple-touch icon and inline marks (`dim-icon*`), and the `/help` invite line carries the
  application emoji `:dim:`.
- The social card is now `assets/og-market-2.png` (new icon, new URL so Discord refetches it).
- Docs: the App Directory banner (680x240, no icon) and both icon sizes are archived under
  `docs/brand/`; `docs/LOGO.md` records the retired placeholder.

## [1.9.1] - 2026-12-03

### Security

- `ws` 8.22.2 → 8.23.1 (transitive through `discord.js → @discordjs/ws`), closing
  GHSA-37g9-w4hg-h9qr: a peer could exhaust the bot's memory with unbounded automatic pong
  responses on the gateway socket. `npm audit` reports 0 vulnerabilities.

## [1.9.0] - 2026-12-03

### Fixed

- The off-site backup no longer retries a failed upload every 60 seconds: `Restart=no` with the
  failure handed to a new `dee-idleclans-backup-alert.service` that messages the owner. Between
  2026-12-02 08:00 and 2026-12-03 a storage-cap failure re-dumped the database 292 times in silence.

### Changed

- Off-site retention is three daily dumps plus the monthly archive, configurable with
  `RCLONE_RETENTION_DAYS`, instead of 30 dumps of a full database.

### Added

- A `bot_daily` table (migration `021`) stores the guild count and the number of slash commands
  per UTC day, so growth and usage have a number to compare. No user or guild identifier is kept.
- A weekly metrics report (`scripts/metrics-report.sh`, `dee-idleclans-metrics.timer`) posts pipeline
  health and feature adoption to the owner, so `bot_daily` has a reader instead of being dead data.

Docs: `docs/METRICS.md` records the ten questions, their sources, the 30-guild threshold for
per-guild measurements and what is deliberately not collected; `docs/ROADMAP.md` records the track and `site/privacy.md` now discloses the
aggregate daily counters.

## [1.8.4] - 2026-12-02

### Added

- `/help` now links the site and the source: `Website · commands and FAQ` and `Source on GitHub`
  sit in the Links field next to Add to server, Community server and Ko-fi.

### Changed

- The public site is the rebuilt landing page: dark desk, cream sheet, indigo and brass, Libre
  Bodoni and Public Sans self-hosted, no framework or CDN. The hero quote uses data read from the
  live market that morning (Cursed flax 128g bid / 121g ask, volumes 372,068 / 109,770, averages
  1d 128g, 7d 136g, 30d 136g, 24h band 120–140, −8.6%) with its snapshot time, and every legal page
  reuses the same sheet. On a phone the privacy store table stacks into labelled slips instead of
  scrolling sideways.
- Docs: the five invited permissions (View Channel, Send Messages, Embed Links, Attach Files, Use
  Application Commands) read the same in site, README, GUIDE and marketing copy; GUIDE counts nine
  commands at v1.8.3 and names `/insight preview`.

### Fixed

- The long description on top.gg linked an invite without `Attach Files`, so `/graph` failed for
  anyone who joined through it; the link now asks `2147535872`, the same set `/help` uses.
- `privacy.md` "Last updated" is 2026-12-01, the day the insight tables were described.

### Docs

- `docs/UI-DESIGN.md` gains §The landing page; `docs/ROADMAP.md` §5 records the design, the polish
  pass and the copy reconciliation.

## [1.8.3] - 2026-12-01

### Fixed

- A reboot that starts the bot before its DNS answers no longer leaves it online-less: the login
  retries five times with a growing pause, then exits so `unless-stopped` tries again. Measured after
  the host lost power on 2026-12-01: containers were up at 14:54, the bot had no gateway session
  until a manual restart at 15:00, and the heartbeat healthcheck could not see it.

## [1.8.2] - 2026-12-01

### Changed

- `scripts/deploy.sh` takes `ROLLBACK_DRILL=1` to rehearse the rollback on the release already
  deployed: the rebuild and the compose swap run for real, the version cannot change, no notice is
  posted, and the drill refuses when the branch has moved so it can never downgrade a host. The
  failure harness covers the drill and the refusal.
- The bot logs `boot identity` (application id and database host/name) after login, so a stack
  pointed at the wrong `.env` is visible in `docker logs` instead of being guessed from behaviour.
- The market digest reads the newest poll, the seen items and the 24-hour history once per tick
  and shares them with every guild due in that minute; each guild now reads only its cooldown and
  its channels. `latestQuotes` reads the newest poll instead of a `DISTINCT ON` over the whole
  table (4.85 s → 3 ms on 3.6 M snapshot rows), so the signal path and the digest stop scanning
  history per guild.
- Housekeeping skips the days `price_daily` already holds (yesterday is re-read) and deletes old
  snapshots in batches of 50 000, replacing one whole-table delete and 522 ms per rolled-up day.
- The chart renderer writes one 32-bit word per pixel and skips the four-sample average where a
  block is one colour: a 900×260 render drops from 32 ms to 18 ms with the same pixels.
- The privacy policy now lists the insight subscription, its delivery rows and the digest
  cooldown, and describes the backups as hourly gzip copies on the operator's server with the
  newest copied to Backblaze, replacing the "nightly and encrypted" sentence the scripts never
  implemented. `/insight remove` is named among the deletion commands.

Docs: GUIDE section 5 states the in-game names, items and quantities copied from the clan log, kept 14 days.

Docs: README opens with the bot icon, the invite, the badge row and the command table, then self-hosting, contributing and support.

### Fixed

- Item autocomplete spends a per-user budget, so typing cannot drive a catalogue scan on every
  keystroke while the handler sits outside the command rate limit.
- Insight rows expire even when no guild subscribes any more, and removing a guild's digest
  channel deletes its cadence and per-item cooldown rows instead of leaving them in place forever.
- `Post to channel` refuses when the member who clicks cannot send messages in that channel, so a
  read-only member can no longer speak through the bot.

## [1.8.1] - 2026-12-01

### Fixed

- The insight card leads with the item and the day its numbers describe, and its provenance footer
  is gone: the first two live cards buried the item at the end of line 1, printed the day twice and
  claimed `1 Dec` for numbers taken on `30 Nov`.
- A queued insight takes its day from `window_end` rather than `fired_at`, so a card can no longer
  claim a day its numbers do not cover.
- A subscribed channel receives one insight per due tick instead of the whole day's quota in the
  same second.

Docs: the card shape in `MARKET-INSIGHTS.md`, `VOICE.md` and `UI-DESIGN.md`; the `T11b` status in
`ROADMAP.md`.

## [1.8.0] - 2026-11-30

### Added

- `dih-updates` hears about a deploy and an outage, not only a release: `scripts/deploy.sh` posts
  when the swap starts and when the version is live (with the seconds the bot was actually offline),
  and `scripts/watchdog.sh` posts when health flips to unhealthy and when it comes back. Every
  status line is silent -- no role mention -- so one release still means one ping, and a container
  that flaps inside 30 minutes stays quiet.
- Price-history insights: the bot stores the vendor's trade buckets, builds one daily feature row per
  item and period, and can post at most two evidence-backed cards a day from four patterns. Every
  card is a trade average about a named item and a completed day. The measured gate is met; posting
  stays off until the owner subscribes a channel (`docs/MARKET-INSIGHTS.md`).

### Changed

- Insight cards name the unit of every price they print. A state claim used to show `48g` under
  "Lowest in 30 days", which reads as an ask; it now says `48g trade average`. The copy that claimed
  a threshold the user never set is gone: quiet days say no claim was strong enough to post, or the
  cap or cooldown held them, and `/insight list` shows whether the bot can still post there. The
  same wording replaces "No item cleared the thresholds today", `/insight preview` describes itself
  as the cards of the latest built day rather than a promise of what the job would post, and `/help`
  now lists `preview`.
- The `/graph` picture draws only the series its title promises. The unlabelled low–high ribbon is
  gone: the traded range is printed as a number, and the ribbon was drawn over the wash, read as
  data and squeezed the average into a third of the plot. The price axis fits the average alone, the
  card names both marks (`Line: average traded price · Bars: units traded`), subtext and footer say
  `windows with trades` and `one point per week` instead of "buckets", and the attachment carries
  alt text. Docs: CHART.md, UI-DESIGN.md.
- An insight card no longer repeats a move the market digest already announced about the same UTC
  day: the pass reads the guild's `alert_cooldowns` window for the days the queue describes and drops
  those claims before picking.
- The bot keeps its own trade history current: a scheduler asks which item/window pairs are older
  than their window allows -- or missing entirely -- and fetches them ten minutes at a time between
  22:00 and 06:00 UTC, when the vendor's minute budget is not wanted by `/graph`. A pass stops the
  moment three answers in a row come back empty and resumes on the next one; the work list _is_ the
  state, so a restart continues where the buckets stop. The production image carries neither
  `scripts/` nor `tsx`, which is why the manual backfill could never keep up.
- A manual deploy keeps its own record: `scripts/deploy.sh` copies everything it prints to
  `deploy.log` in the checkout and stamps each run with the UTC time. The 1.7.2 deploy failed and
  rolled back on 2026-11-29 and the reason was lost with the terminal.
- The insight gate asks what a claim leaves behind instead of whether a spike repeats: a level fact
  must beat its own base rate twice and still hold three days later, a move must give more than half
  of itself back or keep more than half its size. The single number it replaces (0.80 state, 0.70
  event) failed every pattern while saying nothing about whether the claim was true. Measured over
  30 days of dev history, `history_position` (lift 3.6x, held 53% at three days) and `timeline_event`
  (4.3x, 48%) pass; `isolated_move` fails (35% given back, 26% of its size kept) and `volume_regime`
  has 2 firings, which is not a verdict. The bar itself is unchanged at `EXTREME = 0.1`: sweeping it
  from 0.10 down to 0.005 flattens at 43.7 findings a day, so a tighter bar buys nothing
  (`docs/MARKET-INSIGHTS.md`).
- That verdict is binding, not advisory: `POSTABLE_PATTERNS` in `scan.ts` filters claims before they
  are queued, so an `isolated_move` or `volume_regime` claim cannot reach a card, and a test fails if
  the set ever disagrees with the recorded measurement. The queue cooldown follows the same
  classification, so a `timeline_event` claim now waits 72 h like the level fact it is.
- A market-insight card now talks about the market instead of the filter it came through: the scope
  line reads `Nothing on sale for a day or more · items that actually trade`, and the cadence moved
  to the footer where provenance lives. It claimed "ranked by market volume" while posting items
  that sold one unit, because a liquid item never goes a day without a seller — the promise was the
  opposite of what the pattern can select (`docs/DEFERRED.md` D30).
- The insight liquidity floor goes from 20 to **1,000 units over seven days**, the top-300 line
  measured on production. Below it the card described a market nobody is in: the real card of
  2026-11-29 was `Elite secateurs`, 140 units a week.

### Fixed

- The feature row of a day reads only the buckets that closed before that day: `windowEndingAt` cuts
  the series at `asOf + 1 day` and keeps the last 40, so a build that runs after the next day's bucket
  lands -- a rebuild, or the first tick after midnight when the ingest has already fetched it -- cannot
  put the 30 Nov trades in the row stamped 29 Nov, and a series kept forever cannot grow a "30d" claim
  into a year. The measurement script now cuts the same window with the same function, so the gate it
  printed is the window production builds.
- The picker holds a `timeline_event` claim for 72 h, not 24: `select.cooldownClass` now reads the
  same `LEVEL_PATTERNS` set as the queue, so one classification decides both the queued cooldown and
  the picker's. Before, the CHANGELOG sentence above was true at insert and false at pick.
- A channel no longer receives a finding that fired before the channel subscribed
  (`InsightStore.undeliveredFor`, G12).
- A channel the bot can no longer post in keeps its `insight_channels` row: `/insight list` shows
  `off — I can no longer post there` and `/insight add` replaces it, instead of the row vanishing and
  hiding the failure.
- `/insight list` counts only claims the channel can still receive: `InsightStore.pendingCount` now
  uses the same `fired_at >= channel.created_at` predicate as `undeliveredFor`.

### Removed

- The `1d` and `7d` trade buckets (migration `020`): nothing reads them -- the feature build takes
  `30d` and `1y`, and `/graph` draws from `price_daily` and the raw snapshots. The vendor still
  serves both windows, so a later ingest can rebuild them if a reader appears.
- `BookRollup` and its tests: it rolled `price_snapshots` into `book_hourly` on every insight tick and
  nothing read the table. `book_hourly` keeps its rows and stops growing.
- `renderDm` and `renderBody`: the DM transport has had no caller since per-item following was cut;
  `renderPublic` builds the card from `bodyLines` directly.
- `stats.theilSen`: read by nothing.
- `InsightSettings.setMaxCardsPerDay`: no subcommand called it. The cap stays at 2.
- `SnapshotStore.dailyHistory()` and its eight tests — no caller since the daily card went away.
  The `price_daily` table stays: `pruneOlderThan` reads it to delete only days already rolled up.
- The book-state insight detector (`InsightEngine`), its tests, the replay script and the
  `dry_sell_side` copy. Insights now read trade averages only.

Docs: `docs/DEFERRED.md` ids are unique again (four older closed rows that shared D12, D13, D14 and
D17 became D25–D29, and the review table marks its back-references with `↳`); `docs/ROADMAP.md` no
longer points at a maintenance window that is not in `DEFERRED.md`.

## [1.7.2] - 2026-11-29

### Added

- The `/graph` image carries each bucket's **low–high range** as a dim ribbon behind the
  average line, so a wide bucket reads as wide instead of as one flat average. The price
  scale now spans those lows and highs too, so the ribbon never falls outside the plot.
  Still not a candlestick: no open or close (`docs/DEFERRED.md` D8).

### Fixed

- A daily price rollup no longer dies at the database's 15-second statement limit. The
  thirty-day window was one statement that sorted 13.6M rows and took 28.5s, so a boot after
  two weeks of downtime cancelled it and lost those days for good; it now writes one day per
  statement (41s total, about 1.4s each). The book rollup gets the same split at 48 hours,
  because its first run over 30 days took 44s. Measured on 13.6M rows, 2026-11-29
  (`docs/DEFERRED.md` D3).

Docs: `docs/CHART.md` for the ribbon and the price scale that now spans it, `docs/CONVENTIONS.md`
for the hotfix branch path (§8.1) and for when a release branch is earned (§8.3),
`docs/DEFERRED.md` (D3, D6, D8, D10, D12, D13, D15, D17, D18 and D21 closed with their evidence,
the one-channel cap recorded), `docs/ROADMAP.md` row for this release.

## [1.7.1] - 2026-11-28

### Added

- `/price` carries **Watch below** and **Watch above** beside **Post to channel**. Each opens
  the `/watch` form already pointed at that item and direction with its current sell price
  filled in, so setting an alert is one click and one number. A card with nothing to quote
  keeps no buttons at all: nothing to post, no price to alert on.
- `/watch` asks for the direction as a command choice (`falls below` / `rises above`) instead
  of a form field to type into. The form now asks only for the threshold, so a typo in the
  direction can no longer arm an alert that never fires. A price card drawn before this change
  still opens the old form with the typed direction row.

### Changed

- The insight feed ignores items nobody offers: a card needs at least 20 units on the
  sell side over its seven-day window. Measured on eight days of production book, the
  feed posted 1.38 cards a day without the floor — a third of them items offering two or
  six units a week — and 0.63 a day with it, with every posted finding still holding 92%
  of the time (`docs/DEFERRED.md` D24).
- The insight card leads with the fact a reader wants — `No sell orders for 3 days · Elite hammer`
  — instead of the internal state name `Off the board`, and its second line is the last sell order
  with its price, units and UTC timestamp (`last sell order 500,000g · 64 units · 23 Nov, 22:00 UTC`).
  A `-#` scope line says what the card is and how often it may post, and the footer carries
  provenance only. `/insight add` no longer calls the finding a "book state" and no longer tells a
  reader who just subscribed to create a channel first; `/insight list` shows how many findings are
  in the shared queue.

- `/watchlist` prints its sell price through `formatMoney`, so no card shows a bare number where a
  price belongs.
- The empty `/digest list`, `/vault list` and `/vault recent` cards are muted and name the next
  step, matching `/insight list`; every list and replay stamp reads `28 Nov, 14:24 UTC`.
- `/vault add` says the channel starts with the next entry rather than with the history, and warns
  when the game could not be checked at subscribe time.
- The `@mention` showcase answers `/price` first; `/help` names the insight cadence presets, the
  required `#channel` on both `remove` subcommands, the per-command rate limit and the DM
  requirement.

### Fixed

- The `/watchlist` removal menu re-renders the card in place, so a removed alert no longer lingers
  above the menu.
- The digest footer is provenance only, and a trade-average window the game reports as `0` is
  omitted instead of printed as `0g`.
- Every subscribed channel receives every finding. The queue used to be claimed once, so with
  more than one server the oldest subscription took each finding and the others waited on an
  empty queue; `/insight list` now shows what is still waiting for _that_ channel. A post
  Discord refuses is retried on the next tick instead of being counted as delivered.
- `/digest remove` answers with an embed like `/vault remove` and `/insight remove`, and the
  `/digest add` and `/insight add` pickers accept only text and announcement channels.
- `/watch` names the DM requirement, says when the price is already past the threshold, and tells
  the user to rerun the command after a form error (a modal cannot reopen itself). The blocked-DM
  row says the alert is spent and how to re-arm it.
- `/vault add` asks for the clan as plain text. The picker could only offer clans the server
  already followed, so the one case the command exists for — a new clan — showed an empty list.
- `/vault add` refuses a clan the game has no vault log for, and says the name matches the
  capital letters, instead of subscribing a channel that would 404 on every poll and never
  post. If the game cannot be reached the subscription still goes through, and the poll picks
  the clan up later.
- A vault line no longer prints a count marker in front of a currency: gold reads
  `**6,969,696 Gold**`, while items keep theirs (`**5x Shark tooth**`).
- A vault window that covers two UTC days prints both dates
  (`2026-11-26 10:40–2026-11-28 07:46 UTC`), so it no longer reads as if it ended
  before it started.
- **Watch price** answers inside Discord's three-second window: the click reads its own item
  instead of every quoted item, so the form opens rather than timing out. Saving the form
  replies in time too, instead of leaving the alert created but the confirmation replaced by
  `Something went wrong. Try again.`
- A Watch click that arrives too late to open a form is dropped quietly. It used to raise an
  unhandled client error and take the whole bot down with it.

### Internal

- Postgres rows now arrive typed from `query<Row>` at all 44 call sites; the `as { rows, rowCount }`
  assertions are gone (`docs/DEFERRED.md` D2).
- `/help` names the time the catalogue was last checked against the game build, so an item renamed
  in the last 30 minutes is not read as a stale bot (D11).
- A failed interaction reply is logged as a client error instead of ending the process.
- The alert dispatcher and `/watchlist` read only the items that have a watch (about 0.2 ms for
  three items) instead of every quoted item (1.5-2.9 s on the production table).
- `npm run dev:stack` passes the dev env file and stack prefix itself, and refuses to start when
  that file carries the production application.
- `scripts/backup-db.sh` failure paths are driven in CI: a failing dump, the retention window, the
  monthly archive, rclone missing, and a dead-man ping that does not land.

Docs: `docs/GUIDE.md` and `docs/DISCORD-TESTING.md` for the two `/price` buttons and the
muted-card rule, `docs/CONVENTIONS.md` for what `ui/share.ts` now holds and for §9 now pointing
at `DEFERRED.md` instead of repeating it, `docs/DEFERRED.md` (D2 and D11 closed, D24 closed with
its measurement, G6 untracked as out of scope, G7 corrected), `docs/ROADMAP.md` row for this
release, three more rows now that the batch is closed (vault name check, watch direction, insight
delivery per channel), `docs/DEFERRED.md` (G11 closed, G12 recorded), `docs/ARCHITECTURE.md` for the
three insight tables, `docs/UI-DESIGN.md` and `docs/VOICE.md` for the insight card wording and the full surface
list (`/insight`, `/vault`, the watchlist menu, the showcase), the credit placement and the
one `danger` token that no surface drew; `docs/UI-DESIGN.md`, `docs/VOICE.md`, `docs/GUIDE.md`,
`README.md` and `PRODUCT.md` for the shipped `/help` links, the `/watch` and `/graph` wording, and
`/insight` in the capability list.

## [1.7.0] - 2026-11-27

### Added

- `/insight` posts an item whose sell side has been empty for a day or more, at most every 4 hours
  by default. It is a rate cap, not a schedule — no finding, no post — and it never pushes a
  notification. Migration `015` adds `insight_channels`, `insights` and `book_hourly`;
  `book_hourly` is rolled up from `price_snapshots` on the first run (30 days) and then hourly in
  the job's own tick. The flip and the range edge were measured below the design's 90%
  persistence gate and do not ship (`docs/DEFERRED.md` D21).

### Fixed

- `/insight` acknowledges the click before its first query, so a slow Redis round-trip no longer
  spends Discord's 3s budget. Measured on DIH Dev: 3.39s between the click and the acknowledgement,
  and the user saw "The application did not respond".
- `/price`, `/graph`, `/unwatch`, `/watchlist`, `/digest`, `/vault` and the share buttons acknowledge
  before the rate limiter, so a slow Redis can no longer spend Discord's 3s budget on them either;
  `/graph`'s range menu reports a refusal in a follow-up so a refused click cannot replace the
  chart. `/watch` still acknowledges after the limiter because a deferred interaction cannot open a
  modal (`docs/DEFERRED.md` D23).

## [1.6.0] - 2026-11-26

### Changed

- A clan vault post groups its entries by direction (`In`, `Out`, `Moved`) and leads each line with
  its UTC date and time and the bold item, so the feed reads as a ledger instead of thirty flat
  sentences. The footer is `clan log · last 14 days`; the "deltas only, the game publishes no vault
  totals" disclaimer is gone.
- `/vault remove` answers with the same success card as `/vault add`, `/vault recent` caps `limit`
  at 30 and labels the card `Newest N entries`, and `/vault list` counts distinct channels against
  the cap.
- A vault card opens with the net change recorded per vault tier since the oldest stored entry,
  capped to the three largest items per tier. It sums recorded deltas only, so it is never
  presented as a vault balance.
- `/vault list` shows when each channel last accepted a post (`never` until the first one), so a
  subscription that looks dead can be told apart from a clan that is quiet. Migration `014` adds
  `vault_channels.last_post_at`; it applies on start like every other migration.
- The vault surfaces carry their own `vault` icon instead of borrowing the digest newspaper, and
  `/help` names the clan block with the same icon.
- An error reply carries the application icon set instead of Unicode emoji, so a failure renders the
  same on every client and looks like the rest of the bot.

### Fixed

- A vault tick with more than 30 new entries marked the overflow delivered without printing it. Only
  the batch that was posted is marked now, and the rest posts on the next tick.
- A traded item the catalogue has never stored is listed with its recorded price instead of being
  dropped, and the item search escapes `%` and `_`, so a name holding them no longer matches the
  wrong rows.

## [1.5.2] - 2026-11-26

### Fixed

- A mention that arrives while the cooldown still runs is answered again. The per-user window is ten
  seconds instead of a minute, and a skipped mention is logged with how long it had left, so silence
  in a channel no longer hides a working cooldown.

## [1.5.1] - 2026-11-25

### Changed

- `/help` links `ko-fi.com/letiendat1002`. A player has a card or PayPal, not a GitHub account; the
  GitHub Sponsors link stays in the README for the people who do.
- The mention card gains `Source on GitHub`, so a stranger can read the code before inviting the bot.

### Fixed

- The policy links in `/help` reached the reader as literal `[Privacy](…)` brackets: Discord draws
  embed footers as plain text. They sit in the Links field now, and the test checks the footer has no
  markdown instead of copying the broken string.
- A release that failed while building exited without telling anyone. The build and the rollback now
  share one function, and a failed build posts to the updates channel like a failed gate.
- `package-lock.json` no longer drifts behind the manifest: the release guard fails when the three
  version strings disagree.

## [1.5.0] - 2026-11-25

### Added

- `/help` links the GitHub Sponsors page. The bot stays free: sponsoring unlocks nothing.
- `/vault recent` shows the newest entries of a clan on demand, ephemeral and outside the subscription.

### Changed

- A vault post names the UTC window it covers, lists up to 30 entries (was 10), and its footer
  says the game publishes deltas only, so no message claims a vault total.

### Fixed

- The backup timer's catch-up tick no longer leaves a red unit: the service retries for up to five
  minutes after boot instead of failing while Postgres is still starting.
- The first tick after the delivery ledger shipped replayed every entry in the retain window.
  Migration `013` marks the events a subscriber has already been given, so the replay stops.

## [1.4.1] - 2026-11-25

### Fixed

- A clan vault post that Discord refused no longer loses the entries: delivery is recorded per
  channel after the message is accepted, so the next tick retries it.

## [1.4.0] - 2026-11-25

### Added

- Published Terms of Service and Privacy Policy pages, linked from the `/help` footer. They are
  the two URLs Discord asks for at app verification.

## [1.3.1] - 2026-11-25

### Changed

- The vault post names the chest as `vault 1` instead of the game's `tier 1`, and reads
  the same way for every action: `added … to vault 1`, `withdrew … from vault 1`,
  `moved … from vault 1 to vault 2`.

## [1.3.0] - 2026-11-25

### Added

- **Release notifications.** A `v*` tag posts that version's changelog section to a Discord
  webhook (`DIH_UPDATES_WEBHOOK`), and a deploy that fails its gate posts the reason and the commit
  that was rolled back. Both are silent when the webhook is unset, so a fork is unaffected.

### Changed

- The bot and the collector resolve names through `1.1.1.1` / `8.8.8.8` instead of the host's
  resolver stub: on 2026-11-24 that stub timed out on `AAAA` records for `discord.com` for nine
  seconds and the interaction in flight failed with `EAI_AGAIN`.

### Fixed

- `/help` described `/digest interval` by minutes only, while the command has taken `hours` plus an
  optional `minutes` since 1.1.0.

## [1.2.0] - 2026-11-24

### Changed

- `/digest` and `/vault` no longer re-check `Manage Server` inside the handler. Discord owns
  command access (`Server Settings > Integrations`), so a role the server allows — such as
  `Guildmaster [Idle Clans]` in Horde — is no longer refused after passing that gate. `/help`
  now points at that screen instead of naming the permission.
- `/digest interval` drops the redundant `0 minutes` choice: `minutes` is optional,
  so leaving it blank already means a whole number of hours.

## [1.1.0] - 2026-11-24

### Changed

- **`/digest interval` now covers every quarter hour from 15 minutes to 24 hours.**
  The old option offered seven presets (15 min → 24 h), so 45 minutes or 1 h 45
  did not exist. Discord caps one option at 25 choices, so the cadence is now two
  dropdowns — `hours` (0–24) and `minutes` (0/15/30/45) — and the reply speaks
  hours ("every 1 hour 45 minutes") instead of raw minutes.

## [1.0.3] - 2026-11-24

### Changed

- **Backups now run hourly with a one-hour recovery point.** The hourly timer used
  to dump once per UTC day and re-upload the same file on later ticks, so a crash
  late in the day lost up to 23 hours of watchlists, digest and vault settings. The
  dump is now rewritten on every tick; the bucket still keeps one object per day,
  and the watchdog's staleness limit drops from 26 h to 3 h (local and off-site).
- The test guild is dev-only: the production bot left it, because the digest,
  vault and watch tables are keyed by guild and two bots in one guild post twice.

### Removed

- `guild_settings.digest_channel_id` and `digest_enabled`, legacy single-channel
  columns nothing has read since migration 005 moved subscriptions to
  `digest_channels` (migration 011).
- Twelve lint findings: dead imports in `src/index.ts`, `unwatch.ts` and
  `watch.ts`, plus four test-file nits.

### Added

- `npm run lint` (oxlint, warnings are errors) and a CI step for it. Prettier is
  not adopted: the tree is not formatted with it today and a full reformat would
  bury the real diff.
- Coverage thresholds (statements 84, branches 71, functions 85, lines 85) and a
  CI `npm run coverage` step, so coverage cannot drop silently.

## [1.0.2] - 2026-11-23

### Fixed

- **A fresh host is no longer "overdue" for a restore drill on day one.** With no
  `.last-drill` stamp the watchdog reported `9999 days`, which on the next
  install (or after a stamp is deleted) would have sent a DM that says nothing
  true. The clock now starts at the newest dump, so a host that backs up but
  never drills still trips the 45-day limit, while a host that has simply not
  drilled yet stays quiet.

## [1.0.1] - 2026-11-23

### Added

- **A dead-man's switch for the whole host.** The watchdog cannot report its own
  death, so a successful backup now pings `HEALTHCHECK_URL` when it is set (a
  healthchecks.io-style URL); no ping for longer than the grace period is what
  tells the owner the machine, not just a container, went away. Unset means no
  ping is sent, so the script keeps working on a host with no external checker.
- **A monthly restore drill.** `deploy/dee-idleclans-drill.{service,timer}` runs
  `scripts/restore-drill.sh` on the first of the month, and a passing drill writes
  `$BACKUP_DIR/.last-drill`. `watchdog.sh` alerts when that stamp is older than 45
  days, so a drill that stops running is noticed instead of assumed.

### Changed

- **The watchdog checks the off-site copy too.** A fresh local dump plus a failing
  upload used to look healthy; `watchdog.sh` now reads the newest object under
  `RCLONE_REMOTE/daily` and alerts past 30 hours, on top of the 26-hour local
  check. Both share one DM path and one 12-hour cooldown.
- **TypeScript 7.0.2** (the native compiler) replaces 5.9.3. The emitted `.js` is
  byte-identical to the 5.9.3 build across all 36 files; only `.d.ts` quoting and
  source maps differ.

### Fixed

- The `1.0.0` changelog section had collected entries that landed after the
  release, and carried two `### Changed` headings. Both are corrected here; the
  `v1.0.0` tag now matches its own section again.

## [1.0.0] - 2026-11-23

### Added

- **`scripts/restore-drill.sh`** restores the newest dump into a scratch database,
  counts the tables the bot depends on and drops it again, so a backup is proven
  by a restore instead of by its existence.
- **`type: subject` commit format, merge-commit policy and the five-step release**
  are written down in `docs/CONVENTIONS.md` §8 and `CONTRIBUTING.md`.
- **`docs/CONVENTIONS.md` §12** records deviations (ADR); the first four are the
  merge policy, manual releases, one production tier, and the public/private split.
- **`/graph item <item> [range]` draws the game's own trade history.** The series
  is the average traded price per bucket, with units traded as bars, at
  `900x260`, rendered in-process by `src/ui/chartHistory.ts`. Four windows:
  `24h` (30-minute buckets), `7d` (6-hour), `30d` (daily), `1y` (weekly). The
  card states the bucket size, the covered span and the traded range, and the
  range can be changed on the card without a new command.
- **`/price <item>`** reads the current ask, the buy order and the game's trade
  averages, and stamps the snapshot time of the item's own row.
- **`/watch`, `/unwatch`, `/watchlist`** send a DM when a price crosses a line.
- **`/digest`** posts a scheduled market digest to a channel; `/vault` posts clan
  vault events.
- **`/help`** lists the commands and the invite link.
- Price collection runs in its own process (`collector`), so a Discord outage or
  a bot restart no longer stops the history.

### Changed

- **`deploy.sh` asks Discord before recording a release.** After the health and
  schema gates it calls `GET /users/@me`, so a revoked or rotated token fails the
  deploy and triggers the rollback instead of surfacing on the next command.
- **CI lints the shell scripts** with `shellcheck` before the install; the four
  scripts now pass with zero findings.
- **`backup-db.sh` retries the off-site copy** (`--retries 3` by default) instead
  of failing the day's upload on a transient DNS error.
- The chart no longer calls an external renderer. The same geometry as the
  market page on `idleclans.com` is drawn with `node:zlib`, which removed the
  network dependency and the renderer's timeout path.
- Trade averages are cached for five minutes behind their own rate budget and
  never throw; a failed lookup degrades to "no data" rather than an error card.
- The digest refuses to post a stale snapshot instead of presenting old prices as
  current.

### Fixed

- A flat series draws a line instead of an empty image.
- A bucket with no trades is a gap, not a zero, and a bucket outside the visible
  price band is not painted against the edge.
- The daily rollup is idempotent: a restart writes no duplicate rows.

- Runtime dependencies refreshed: `dotenv` 16 → 18, `ioredis` 5 → 6 (RESP3 on
  Redis 7), `vitest` and its coverage provider 5.1.0 → 5.1.1; CI actions moved to
  `checkout` v7 and `setup-node` v7, still pinned by commit SHA.

### Security

- Every push is scanned by gitleaks and GitHub push protection; the tree is
  checked for operator paths in CI.
- The bot token lives in `.env` (mode 600) and is never committed.

First public release.
