# Market insights: trade averages, and the claims they refuse

Who reads this: an agent changing the insight detector, the insight card or `/insight` — when: before editing `src/domain/insight/*`, `src/jobs/MarketInsights.ts`, `src/services/InsightStore.ts` or `src/commands/insight.ts`.
Neighbours: [VOICE.md](VOICE.md) · [UI-DESIGN.md](UI-DESIGN.md) · [CHART.md](CHART.md) · [DATA-PROVENANCE.md](DATA-PROVENANCE.md) · [CONVENTIONS.md](CONVENTIONS.md).

## What this is and what it refuses to claim

A price-history analyst, not a book monitor: it reads the vendor's trade history and, once the gate
allows posting, posts at most a couple of cards a day, each a fact about one named item and one
completed UTC day.

- Prices are **trade averages** from `trade_buckets`: the mean of prices that traded. An ask never
  enters a feature or a card (`CONVENTIONS.md` §2.2).
- A bucket with no average is **no trade**, not a zero. Gaps stay gaps: every return is measured
  between two observed buckets, so a week without trades cannot become a 100% drop.
- A card states a fact about a named item and a completed day. It carries no advice, no forecast and
  no undisclosed formula. Every derived row is `method_version = 'v3'`, so two methods cannot mix.

## Where the numbers come from

| Table                | Holds                                                             | Written by                                  | Read by                                                            |
| -------------------- | ----------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------ |
| `trade_buckets`      | one average, low, high and unit count per item, period and bucket | `TradeIngest.ingestSlice` → `upsertBuckets` | `readBuckets` → `buildFeatures`, `MarketIndex`                     |
| `market_index_daily` | the median return of trusted items for one UTC day                | nothing yet -- `buildIndex` has no caller   | `featureBuild.service.buildAll` (always reads null)                |
| `item_features`      | one feature row per item, period and day (`v3`)                   | `featureBuild.service.buildAll`             | `InsightStore.featuresFor`, `/insight preview`, the measure script |

`trade_buckets` columns are nullable on purpose: a null `avg`, `low`, `high` or `units` means the
bucket traded nothing. `upsertBuckets` writes only a changed row (`IS DISTINCT FROM`), so a second
run over the same window reports zero.

**Ingest budget and off-peak guard.** `IdleClansApi` caps the cached history path at
`HISTORY_CALLS_PER_MINUTE = 10` (`/graph`). `scripts/backfill-trades.ts` paces its own calls at
`CALL_INTERVAL_MS = 6_000` (ten a minute) against the same upstream budget, pauses `SLICE_PAUSE_MS = 60_000` between slices, retries
with backoff from `BACKOFF_START_MS = 2_000` to `BACKOFF_CAP_MS = 60_000`, and refuses to run between
`BUSY_FROM_HOUR = 6` and `BUSY_TO_HOUR = 22` UTC unless `--force`. A pair is work when its newest
bucket is older than `DEFAULT_THRESHOLD_HOURS = 36`. `TradeIngest` asks no clock; the caller passes
`now`, which is what makes the ingest testable.

`market_index_daily` is the median return of each item's last two observed `30d` buckets, after
dropping a missing or non-positive price and anything with `trust < MIN_TRUST = 0.5`. It needs
`MIN_CONTRIBUTORS = 10` contributors and writes `method_version = 'v2'`. `featureBuild.service` reads it for
`30d` only: `marketReturnFor` returns `null` for `1y`.

The index is built by the insight job: `ensureFeatures` calls `buildIndexForDay` before `buildAll`,
and `buildIndex` cuts each item's window with `windowEndingAt` at the day's end, so an old day's
index never reads a newer bucket (D32, closed 2026-12-12). `fluctuation` is measured against each
return's own day market return (`method_version` `v3`); days with no stored index contribute no
residual, so `multiple` stays null until at least three covered days sit in the window. A day whose
median return is exactly 0 leaves `beta` null by design (the beta ratio would divide by zero).

`item_features` is built for `PERIODS = ['30d']` only, and a window below `MIN_BUCKETS_ANY = 14`
stores no row. `scan.ts` names the same `PERIODS` as the claim window, and the queue read
enforces it: `InsightStore.featuresFor`/`hasFeatureDay` take the periods as an argument and filter
`period = ANY($2::text[])`. The weekly `1y` rows had no reader, so the build stopped making them;
the ingest still stores the `1y` buckets and the rows already in the table stay there.

`item_features` retains the newest 90 days: each daily feature build prunes rows whose `as_of` is
older than `FEATURE_RETENTION_DAYS = 90` (`featureBuild.service.ts`), which also clears frozen
legacy `1y` rows over time. `price_snapshots` keeps its existing 30-day prune, and `trade_buckets`
stay for the charts.

## The four patterns and the eight claim kinds

Every pattern is read only when `buckets >= MIN_BUCKETS_ANY` (`14`), `trust >= TRUST_MIN` (`0.5`)
and `price !== null`; otherwise `detect` returns no claim. A row carries at most one claim per
pattern, in the order below.

| Pattern            | Shape | Rule in `patterns.ts`                                                                                                    | Constant               | Claim kinds                             |
| ------------------ | ----- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------- | --------------------------------------- |
| `history_position` | state | `rangePos <= EXTREME` → low; `rangePos >= 1 - EXTREME` → high; else `pctRank <= EXTREME` → percentile. First match wins. | `EXTREME = 0.1`        | `range_low`, `range_high`, `percentile` |
| `isolated_move`    | event | `multiple >= MULTIPLE_MIN`, with `multiple` and `residual` non-null                                                      | `MULTIPLE_MIN = 2`     | `isolated`                              |
| `volume_regime`    | event | `volumeRatio >= VOLUME_RATIO_MIN` and `scale > 0` and `abs(ret) >= scale`, with `ret` and `unitsPerHour` non-null        | `VOLUME_RATIO_MIN = 3` | `volume`                                |
| `timeline_event`   | event | `price === events.low.value` → low; `price === events.high.value` → high; else `abs(streak) >= STREAK_MIN`               | `STREAK_MIN = 3`       | `new_low`, `new_high`, `streak`         |

`significance` is `clamp(|robustZ| / 4, 0, 1)`, except `isolated` which uses
`clamp(|multiple| / 4, 0, 1)` (`SIGNIFICANCE_SCALE = 4`).

The card is a title and a two-line description, with no footer. `renderPublic` sets the title to the
item and the day its numbers describe (`Iron ore — 29 Nov`), so a channel preview names the card; the
fact is bold on line one and the evidence on line two. The item name is not repeated in either line,
and the day appears only in the title. `method_version` lives in the database, not on the card. A
state claim leads with its duration; an event claim leads with the move. The card reads the `30d`
window only, so every duration is in days.

State claim (`range_low`, `rangePos = 0.04`):

```text
Iron ore — 29 Nov
**Lowest trade average in 30 days**
**48g** trade average · in the bottom 4% of its 30-day price range
```

Event claim (`isolated`, `multiple = 2.4`, `ret = -0.05`):

```text
Iron ore — 29 Nov
**Trade average fell**
**48g** trade average · fell 5% · larger than its usual daily move
```

How the numbers are printed (`insightCard.ts`, the format `VOICE.md` §State or event states):

- **Absolute before relative.** An event leads with the move's own size (`fell 5%`, two decimals
  under 1% so a small move never reads as `0%`); the comparison to usual comes second, in words.
- **No printed ratio, no `×`, no sigma.** `multiple` is sigmas of the item's market-adjusted
  fluctuation (`features.ts`) and the hot `robustZ` is sigmas against trailing 15-minute returns
  (`hotPatterns.ts`); printing either as `100×` read as a price multiplied a hundredfold. The words
  saturate instead: `larger` (multiple ≥ 2), `far larger` (≥ 5; every shipped hot card, whose bar is
  z ≥ 8), `exceptionally larger` (≥ 15) — always naming the referent, `its usual daily move` or
  `its usual 15-minute move`.
- **The bucket is data, not copy.** The hot card prints `in 15 minutes` /
  `its usual 15-minute move` from the subject's `windowMinutes`, which the producer sets from
  `HOT_BUCKET_MINUTES` (`hotPatterns.ts`) -- the same value passed to the statistics query as its
  bucket parameter. Change the bucket there and the card follows; no string in the card names a width.
- **Every percent names what it is a percent of.** A range position is `in the bottom 4% of its
  30-day price range` (a share of the observed low-to-high span, `rangePos`), and a share that
  rounds to zero prints as `at the bottom` / `at the top`, never `bottom 0%`. A percentile is
  stated once, in the headline (`Lowest 10% of its 30-day trade averages`), never repeated as its
  complement.

## Selection

- **`score`** is `significance × volumePercentile × min(1, 3 / firingsPerDay)` when
  `firingsPerDay > 0`, else `1`. A pattern firing 3 times a day keeps full weight; 6 times a day
  halves it; 10 times a day keeps 0.3. The live scan passes `firingsPerDay: 0`, so the shipped order
  is `significance × volumePercentile`.
- **One card per item.** Cooldown survivors collapse to one finding per item (highest score, tie by
  lower item id), then each round offers the best remaining finding of every pattern, best first,
  until `max`; an equal score is won by the earlier pattern in `PATTERN_ORDER`.
- **Echo suppression.** `suppressEchoes` drops a finding the daily digest moved the same way on the
  same UTC day; `volume` carries no direction and is never dropped. The pass reads the guild's
  `alert_cooldowns` rows for the days the queue describes (`InsightStore.digestEchoes`) and filters
  the candidates before picking, so a claim the digest already announced is not carded again.
- **Cooldowns** are `COOLDOWN_MS = { state: 72 h, event: 24 h }` in `insight/select.ts`, classified by
  `LEVEL_PATTERNS` (a level fact is a state, a move is an event) and enforced twice: in `choose` and
  in the `cooldown_ms` the insert stores. `InsightStore` imports the same `cooldownMs(pattern)`, so
  the picker and the queue cannot drift.
- **Daily cap** is `max_cards_per_day`, default `DEFAULT_MAX_CARDS_PER_DAY = 2`, bounds
  `MIN_CARDS_PER_DAY = 0` to `MAX_CARDS_PER_DAY = 5` (migration 018). `deliveryState` counts the
  day's daily-tier deliveries since 00:00 UTC, and `quota = cap - postedToday`; the item cooldown
  reads those same daily-tier deliveries, so a hot card neither spends the daily quota nor stamps
  the item cooldown (hot cards carry their own backstop count). No `/insight` subcommand sets the
  cap today; the cap is the default 2, and the column is what the pass reads.
- **Rate cap** is `interval_min`, `DEFAULT_INTERVAL_MIN = 240`, `MIN_INTERVAL_MIN = 60`,
  `MAX_INTERVAL_MIN = 1440`. A channel is due when `lastSentAt` is null or elapsed time is at least
  `intervalMin × 60_000`.
- **Zero cards is a valid day.** `choose` returns `[]` at `max <= 0`; an empty list posts nothing.
- Queued claims older than `QUEUE_TTL = '24 hours'` expire; sent rows older than the 72 h state
  cooldown expire with their deliveries.

## The hot tier (2026-12-12)

Daily claims describe a completed day. The hot tier claims about the newest 15-minute sell-price
bucket, from `price_snapshots` — the listed ask, never mixed with trade averages. One pattern
ships: `sell_move`, and only when two lenses agree. The move must be unusual for the item
(robust z against its trailing 48 hours of 15-minute returns) and unusual against the items
moving in the same window (robust z over movers only — most items do not change their sell
price in a quarter hour, and a scale over those zeros is zero). The own scale is half the
interquartile range of the trailing returns (×1.4826, as a sigma), not the MAD: measured
2026-12-14 over 21 days of dev snapshots, the MAD read zero for 97.7% of mover observations
(an item flat in most buckets has a zero MAD and can never claim), so the MAD bars (move z ≥ 4,
cross z ≥ 3) fired only on event days — 89 sampled findings, 78 of them on 9–10 Dec. At the
shipped IQR bars (move z ≥ 8, cross z ≥ 5) the same window reads 211 sampled firings
(10.06/day), held@1 91.5%, lift@1 11.22×, median level-retention@1 1.00, spread over ordinary
days as well. Scales over nonzero returns only were measured and rejected (21–134 firings/day:
flood). A breakout cell measured the same way failed (lift 1.00× on 834
firings, 30/day would flood the channel), so no breakout pattern ships. A flat cross-section
(cross MAD = 0) claims nothing; measured 2026-12-13 on dev snapshots over 289 fifteen-minute
windows, no window with at least ten movers had a zero cross MAD, so the guard stays as is.
Every scan's rejections are counted (`insight.hot.*` in the perf summary), so a silent day
says which guard held it.

Hot moves under 3% do not post even when statistically unusual (`HOT_MIN_MOVE = 0.03` in
`hotPatterns.ts`); measured on the 2026-12-15 probe, this removes ~4% of would-be findings and
leaves the shipped z bars unchanged.

Hot claims queue in the same `insights` table with `tier = 'hot'` (migration 022) and expire
after 30 minutes instead of a day: a fifteen-minute move posted hours later is no longer hot.
An item rests 4 hours between hot cards, the channel backstop is
`HOT_MAX_CARDS_PER_DAY = 12`, posts are silent and never stamp the daily cadence
(`last_sent_at` stays the daily tier's alone), and hot claims are not digest-suppressed in v1 —
a same-day digest move and a hot move are different windows and units, so an overlap is
accepted and visible rather than hidden. The detector reads the database only (one aggregate
query per completed 15-minute bucket, ~103 ms measured on dev): the newest completed bucket is
the unit, the bucket still filling is excluded, and captures inside one bucket do not rescan it.
When the newest snapshot is older than 10 minutes the tick queues nothing. The card is `renderHot`: title `<item> — HH:MM UTC`, the
sell price and move against the item's usual 15-minute move, and a `-# trade avg` context
line when the item has a daily feature row.

## The commands

| Subcommand                | Behaviour                                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `/insight add channel`    | subscribe one text or announcement channel; checks `canPost`; replaces an off row; one channel per guild (`MAX_CHANNELS_PER_GUILD = 1`) |
| `/insight remove channel` | unsubscribe; succeeds only for a channel that has a row                                                                                 |
| `/insight list`           | per channel: cadence, last post or `no insight sent yet`, `· N findings waiting`, or the off line                                       |
| `/insight interval hours` | set the rate cap; choices 1, 2, 4, 6, 12, 24                                                                                            |
| `/insight preview [item]` | show the insight cards of the latest built day; reads only                                                                              |

`preview` shows the cards the latest built day produced: `InsightStore.scan` → `choose` →
`renderPublic` against `lastCompletedDay(now)`. It inserts no row, writes no delivery and does not
stamp `last_sent_at`. It does not replay the job's due check, its digest-echo suppression or its
queue, so it is a view of the day, not a promise of what will post. Unbuilt features answer so; an
empty result says `No card today: no claim was strong enough, or the cap or cooldown held it.`

A channel the bot can no longer post in keeps its row. `/insight list` prints
`#name — off — I can no longer post there`; `/insight add` removes the off row before storing the new
channel. The job deletes a row only when the channel is missing from the guild cache.

## States and failures

| State                   | Behaviour                                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Empty day               | no candidate, no post; zero cards is valid                                                                                                                         |
| Features missing        | `ensureFeatures` calls `buildAll`; a thrown build logs and skips only the daily produce/post — the hot tier, which never reads the feature rows, still scans and posts |
| No channel              | `listSubscriptions()` is empty, so `publish` returns before any feature work                                                                                       |
| Permission lost or gone | lost permission keeps the row and shows `off`; a channel missing from the cache is removed                                                                         |
| Cold member cache       | `guild.members.me` is null, so one pass is skipped; the row stays                                                                                                  |
| Send fails              | caught and `break`; the claim is not marked delivered, so the next tick retries it                                                                                 |
| Delivered or late       | `insight_deliveries` holds the (claim, channel) pair, so a second tick posts nothing; a claim older than `insight_channels.created_at` is skipped for that channel |

## The gate, measured

Measured 2026-11-30 on dev `idleclans_dev`, `30d`, 30 days, read-only: one `SELECT`, no transaction,
no lock, no write. `scripts/insight-measure.ts` replays the days exactly as the job would
(`buildFeatures` → `detect` → `choose`) and prints what each pattern would have produced.
Rerun 2026-12-12 (42-day window 2026-10-30..2026-12-10, 29 measurable days) after repairing the
script's stale imports; the replay computes each day's market return in memory, so its
`isolated_move` reading is not the production path (the stored index is still empty — D32).

### What each column asks

- **`fires/day`** — findings per measurable day. 18 of 30 days are measurable: the `30d` history
  starts 2026-10-30 and a feature needs `MIN_BUCKETS_ANY = 14`, so 2026-10-31..11-11 builds none. The
  rate divides by the 18 measurable days, not by the calendar, so it is comparable to `MEASURE-RESULTS.md`.
- **`fires/item/month`** — `fires/day ÷ items taking part per day × 30`. How often one watched item
  would be named.
- **`held@n`** — the share of findings still true n observations later. A price claim holds while the
  price stays in the same tenth of the window it was made about; a move claim holds while the same
  quantity keeps its sign and at least half its size. A day the item has no observation on is
  **excluded**, not counted as a failure: history that has not happened is not evidence against the
  claim, and counting it would measure the calendar.
- **`lift@1`** — `held@1 ÷ base rate`, where the base rate is that pattern's firings ÷ all eligible
  item-days. A claim with lift 3 is three times more likely to still be true tomorrow than a claim
  picked on a random day. This is the column that separates "true" from "true of everything".
- **`median retention`** — `|next value| ÷ |claimed value|`, the share of a move that survived
  ignoring direction. **For a price level this is the price ratio**, so it lands at 1.00 and is not a
  discriminator there; it is the column that matters for `isolated_move` and `volume_regime`.
- **`median reversion@3`** — of the price move that ended at the claim, the share given back three
  observations later: `(claim − after) ÷ (claim − before)`, clamped to `[0, 1]`. 0 means the price
  kept going, 1 means it returned to where it started.
- **`gate`** — `verdict()` in `src/domain/insight/measure.ts` against `FLOORS`.

### The floors

Fixed **before** the sweep ran, so the bar could not be fitted to the numbers:

| Floor         | Value  | Applies to                                         |
| ------------- | ------ | -------------------------------------------------- |
| `lift`        | ≥ 2    | level facts (`history_position`, `timeline_event`) |
| `held@3`      | ≥ 0.25 | level facts                                        |
| `reversion@3` | ≥ 0.5  | moves (`isolated_move`, `volume_regime`)           |
| `retention`   | ≥ 0.5  | moves — either this or `reversion@3`, not both     |
| `findings`    | ≥ 20   | any pattern, before a verdict is given at all      |

The single number these replace — `GATE = { state: 0.8, event: 0.7 }` — asked a **spike** to repeat
itself. An isolated move is defined as not repeating; a new low is what a bounce leaves behind. That
gate failed every pattern while saying nothing about whether the claim was true, so it is gone.

### The shipped bar (`EXTREME = 0.1`)

```text
extreme 0.1 · history_position 83.2 f/day
  cards/day median 2 · max 2 · 13 of 42 days produced 0 cards

pattern             fires/day fires/item/month  held@1  held@3  held@7   lift@1 median retention median reversion@3  gate
------------------------------------------------------------------------------------------------------------------------
history_position        83.24             4.79     72%     63%     57%    4.48x             1.00               0.00  PASS (lift 4.5x, held@3 63%)
isolated_move            0.69             0.04     13%     20%     25%   94.45x             0.47               0.88  PASS (rev@3 0.88, ret 0.47)
volume_regime            0.10             0.01    100%    100%    100% 5037.33x             1.04               0.24  too few firings (3<20)
timeline_event          61.03             3.51     64%     58%     52%    5.45x             1.00               0.16  PASS (lift 5.5x, held@3 58%)
```

- **A price at the bottom or top tenth of its 30-day range is 4.5× more likely to still be there
  tomorrow than a random item-day**, and 63% of those claims still hold three days later (57% at
  seven). That is a real, checkable statement, and it is what the card prints.
- **`isolated_move` passes on the corrected fluctuation and now ships.** Measured against each
  return's own day, it fires 0.69 times a day (20 firings, exactly the judging floor) and gives
  back 88% of its move within three observations. The evidence is thin — twenty firings is the
  smallest sample the gate judges at all — so the pattern earns its place narrowly. In production
  it can only fire once three index days cover its fluctuation window; until the stored index
  history accumulates, `multiple` stays null and the pattern stays silent. The hot returns are
  computed in double precision in SQL: bigint division truncates to whole numbers in Postgres,
  which flattened every return to -1/0 until the cast landed (found by the live check, 2026-12-13).
- **`volume_regime` has 3 firings in 42 days on dev** — too few to judge. It stays unmeasured, which
  is not a pass.
- **The cap is what controls the channel, not the pattern.** 83 history_position findings a day
  against a cap of 2 means selection is by score; the card is the top of a ranked list, not a
  random draw.

### The sweep: the bar is not the lever

```text
extreme   history_position f/day   fires/item/month   held@3   lift@1   reversion@3
0.1                        88.06               5.21      53%     3.64x          0.45
0.05                       63.94               3.78      55%     5.22x          0.57
0.03                       53.83               3.19      53%     6.09x          0.70
0.02                       49.33               2.92      52%     6.62x          0.72
0.005                      43.67               2.58      51%     7.36x          0.75
```

- **The time-honoured fix — a tighter bar — buys almost nothing.** Below 0.05 the curve flattens:
  at 0.005 the pattern still fires 43.7 times a day, because the case that survives is "the price
  equals the 40-bucket minimum or maximum", which happens on many consecutive days for an item that
  trades rarely. A threshold cannot remove a persistent fact; a per-item cooldown can, and the
  shipping design has one (72 h state, 24 h event).
- **The event rows do not move with `extreme` at all** (1.94 / 0.11 every run). They are governed by
  `MULTIPLE_MIN`, `VOLUME_RATIO_MIN` and `STREAK_MIN`, which is the check that the bar was injected
  into the right place and nowhere else.
- **Decision: `EXTREME` stays 0.10.** It clears the floors with the most coverage and needs no copy
  change. The gate was the broken part, not the bar.

Posting has been live since 2026-12-01 under the cap and cooldown above. What the code says is
which patterns _may_ post (`verdict` = `pass` through the production path): `history_position`,
`isolated_move` and `timeline_event`. `volume_regime` is unmeasured and is not in
`POSTABLE_PATTERNS`.

That is not advice in a doc: `POSTABLE_PATTERNS` in `src/domain/insight/scan.ts` is the filter
`findingsOf` applies, so a claim from a pattern the measurement did not pass never reaches the
queue, `/insight preview` or a card. The test beside it fails if the set and the recorded
measurement ever disagree — a pattern joins on a measured pass, never on an argument. The queue's
cooldown follows the same split: a level fact waits 72 h (`LEVEL_PATTERNS`), a move 24 h.

## What this does not do

- **`1y` claims are not measured or gated.** `marketReturnFor` returns `null` for `1y`, so the event
  patterns cannot be judged there; the gate covers `30d` only.
- **Per-item subscriptions.** Cut from v1: no `insight_watches` table and no three subcommands.
  `/insight item <name>` is phase 2.
- **No app-side book work.** `book_hourly` keeps the rows it already has and is no longer written:
  the rollup ran on every `MarketInsights.tick` and nothing read it, so both are gone.
  `MarketInsights` never calls the vendor; the in-app `TradeIngestJob` does, off-peak (B21).
- **One daily price source.** `price_daily` and `trade_buckets` both hold daily prices; rows for the
  removed detector may remain in `insights`, and neither is merged or cleaned (Tech debt 1 and 2).
- **A daily market brief and its retention config** (phase 2), derived weekly history beyond one year
  (YAGNI), and `simple-statistics` as a dependency (the statistics are hand-written in `stats.ts`).

An earlier version of this file specified a book-state detector: it read order-book depth on both
sides and claimed a `dry_sell_side` state. It was rejected because listed depth is not trade
(`VOICE.md`: "Listed depth is not trade"), it could not be measured against trade history, and the
design review that rejected it adopted only its UX rules. The detector, its tests and its copy were
removed; this file describes only the trade-average system that runs.
