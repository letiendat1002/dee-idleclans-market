# Coding & product conventions — Dee IdleClans Market

Who reads this: any agent or maintainer writing, reviewing or releasing a change here — when: before the first edit, and again before the commit.
Neighbours: [AGENTS.md](../AGENTS.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [ROADMAP.md](ROADMAP.md) · [DEFERRED.md](DEFERRED.md).

Binding convention for every change in this repository. It exists so that the bot behaves the
same way whether it was written in one session or ten, and so that a reviewer can check a diff
against a written rule instead of against taste.

Read `AGENTS.md` (repo root) first — it is the short map to this document.

---

## 1. Source-of-truth order

| # | Document | Binding on |
|---|---|---|
| 1 | `docs/CONVENTIONS.md` (this file) | **how to build here** — style, invariants, code, tests, git |
| 2 | `docs/ARCHITECTURE.md` | flows, topology, tables, budgets — which file owns which job |
| 3 | `docs/ROADMAP.md` | scope: decisions D1–D6 and the track list |
| 4 | task memory (`tasks/<slug>/`, **outside** this repo) | where the current task stands, what was ruled |

When two disagree, this file wins on style, `ARCHITECTURE.md` wins on how a flow is wired,
`ROADMAP.md` wins on scope, and the task memory wins on "where were we". A conflict is never
resolved silently: write it as a deviation record (§12) in the same change.

The v2 design spec, the build plan and the session ledger are **private** ticket artifacts. They
are not in this repository; the maintainer reads them from the private notes folder beside the
clone. A public doc that needs one of them names what it needs instead of linking a path that
does not resolve here.

The private notes are versioned in the private repository `dee-idleclans-private`, which holds
`docs-private/`, `tasks/`, `ops/`, `assets/` and `evidence/`. `<private notes>/CONVENTION.md`
there records which document wins and the reload prompt after a compaction.

A skill's body is not memory: it loads as a tool result, so a compaction drops it while the
skill's index line survives in the prompt. Re-call the skill when its trigger matches. For
anything drawn (embed, chart, colour, type scale, spacing) read `VOICE.md` +
`UI-DESIGN.md` first; those two win over any skill. Call `skill ui-ux-pro-max` only when
choosing a new style, palette, font pairing or chart type.

---

## 2. Product invariants

### 2.1 Facts, not advice

The bot reports market facts and arithmetic over market facts. It never tells a player what to
do, and it never estimates profit.

v1 shipped `/profit` and recommended `otherworldly_dragon_slayer_crossbow` at 295,045,214,400
gold/hour — an item with exactly one listed unit and one trade in 24 hours, off by 720,000×. The
causes were: comparing an **ask** against a **24h trade average** (different units), ignoring
market depth, and ignoring player gear. The owner's own counter-example then showed buying ore
and smelting bars *is* profitable, because of `upgrade_smelting_cost` (Smelting magic tier 3 =
30% material saving) — which v1 had missed. The official Idle Clans calculator misses it too.

The lesson that shaped v2: a profit calculation multiplies many inputs; one wrong input flips
the sign, and the official site proves the problem is unsolved. **The owner ruled: no profit
output.**

### 2.2 Like-for-like units

| Market field | Means | Unit |
|---|---|---|
| `lowestSellPrice` | the **ask** — what you pay to buy | gold per unit |
| `highestBuyPrice` | the **bid** — what you receive selling | gold per unit |
| `lowestPriceVolume` | ask-side depth | units |
| `dailyAveragePrice` / `averagePrice` | **trade average** — a different unit | never compare with an ask |

Never compare an ask with a trade average. `dailyAveragePrice` and the averages/bucket arrays in
`prices/summary` are excluded for exactly this reason.

Trade-only facts are a separate unit, never book quotes: `prices/summary` may contribute only
`tradeVolume` (units traded in the window), `maxTradePrice` (the highest single trade price for
that item in the window) and `lastTradeTimestamp` (the start of the latest reported trade window;
verified equal to the latest non-empty history bucket for item 31 on 1d/7d/30d/1y, 2026-12-26).
`tradeVolume` is not listed depth; `maxTradePrice` is a completed trade price, never a sell price or
buy order, and is never compared with an ask. Never call it a "largest trade": the field carries no
quantity. The `/trades` card labels it `Highest-priced single trades` and calls
`lastTradeTimestamp` the `Latest trade window`.

On screen the two book sides are named after the player's action, never after the API field:
**ask → `sell price`**, **bid → `buy order`** (`VOICE.md`, `UI-DESIGN.md`). "Buy price"
is banned because it reads as the ask.

### 2.3 No unmodelled, undisclosed formulas

The v1 `/profit` command applied a mechanic it did not understand (`upgrade_smelting_cost` was
missed) and was wrong by 720,000×. The rule is no longer "no formulas": research first
(`docs/GAME-MECHANICS.md` is the authority), then model a modifier behind an explicit user
input or disclose it in the assumptions line. Never silently assume "no boosts", never hard-code
a bonus you cannot source, never apply a speed boost to the hour figure.

No number may be derived from gear boosts, enchantments, housing, houses, clan upgrades,
toolbelt or yield procs **without disclosure**. The only permitted *unconditional* derived rate
is:

```
3,600,000 / (baseTimeMs × itemAmount)      → labelled "base task time"
```

The label is not decoration: the first draft showed "222 bars/hour" for the titanium bar, a
figure that had silently applied a 46% speed boost — "exactly the formula risk this design
exists to avoid". The word **"bars"** must not appear in the UI.

### 2.4 Wording

Alert text states facts ("at 24h low"), never instructions ("BUY NOW"). The bot reports; the
player decides.

### 2.5 Privacy

A DM alert that cannot be delivered is recorded as `delivered = false` and surfaced in `/watchlist`
("DM blocked — enable DMs to receive alerts"). It is **never** posted publicly as a fallback.
The alert stays disarmed until the user re-issues `/watch`.

---

## 3. Live-data invariants

Verified against the live Idle Clans API (2026-11). These are facts about the feed, not
preferences.

1. **A price of `0` means "no offer".** The market writes `0` with volume `0` for "no sell
   order". 27 of 627 quoted items have no sell order, 43 have no buy order. A `0` is a *missing
   observation*, never a price of zero, and it must be filtered out **before** any average.
2. **Item id `0` is a real item** (Spruce log). Ids run 0..1008. A guard like `id <= 0` throws
   away every live poll.
3. **Tradeable comes from the catalogue**, `items.tradeable`. 676 catalogue items are tradeable
   but only 627 have a market price — deriving tradeability from quotes misreports up to 49 real
   tradeables and inflates the craft margin. A component is non-tradeable only when the
   catalogue explicitly says so; an unknown component is treated as tradeable (it then has no
   ask, which makes the verdict `UNAVAILABLE` — the safe outcome, because an unknown cost must
   never be silently priced at zero).
4. **Ask and bid are different sides.** An item with a bid but no ask cannot be bought. 161
   items are craftable+tradeable but only 158 of them have a lowest sell price.
5. **The sell tax is `1.0` %** (`/Configuration/market-settings` → `sellTaxPercentage: 1.0`). It
   applies to **both** legs of the raw comparison (both are sales) and **not** to craft-vs-buy
   (both are purchases). The tax-adjusted figures are exact — round at the display layer, never
   in the data.
6. **110 of 627** traded items pass the volume floor (`askVolume >= 1000`). That is the
   universe a digest can ever report; a header must count the eligible items, not the catalogue.

---

## 4. Architecture map

```
src/
  index.ts                 Discord client, interaction routing, job wiring
  registerCommands.ts      slash command registration — global only; the guild copy is cleared
  collector.ts             the market collector: its own entry point, no Discord token
  cache/CacheService.ts    Redis sliding window + rate limiter
  commands/                one file per slash command
  ui/theme.ts              colours, icon ids, money/footer formatters — the shared vocabulary
  ui/chartHistory.ts       trade history → the 900×260 raster, drawn in-process; null under two points
  ui/reply.ts              safeReply — the one way to answer an interaction that may have expired
  ui/channel.ts            canPost — the one View+Send check every posting surface uses
  ui/guard.ts              answerRefusal — the one way a command answers a refusal
  ui/share.ts              the card buttons: `Post to channel` (cooldown, attribution line)
                           and one watch button per direction (opens the /watch form)
  ui/insightCard.ts        the insight card: a finding → an embed
  events/MessageHandler.ts @mention → public showcase embed (Task 9)
  jobs/
    runner.ts              the one runner of the periodic jobs: advisory lock, timeout, metrics
    AlertDispatcher.ts     /watch DM alerts, one-shot with hysteresis
    MarketDigest.ts        per-guild scheduled digest post
    MarketInsights.ts      the daily insight cards
    TradeIngest.ts         the trade buckets of one period
    VaultNotifier.ts       per-guild clan vault post, one message per poll
    snapshotFreshness.ts   how old a snapshot may be before it is not a price
  services/                the application layer: one use case per file
    IdleClansApi.ts        the only place that talks to the Idle Clans API
    ItemCatalogue.ts       game-data + metadata → Postgres `items`; backs every autocomplete
    MarketService.ts       polls `prices/latest` → `price_snapshots`
    SnapshotStore.ts       reads snapshots + 24h ask history
    WatchlistService.ts    the /watch rows; the SQL lives in the repository
    DigestSettings.ts      digest_channels rows (channel, interval, owner)
    InsightSettings.ts     insight_channels rows (channel, interval, quota)
    InsightStore.ts        insights + insight_deliveries rows
    VaultLog.ts            vault_channels + vault_events rows
    TradeBuckets.ts        the trade buckets of one item, period and bucket
    MarketIndex.ts         the daily market index
    BotStats.ts            the guild and command counters
    AlertDeliveryStore.ts  the Redis delivery receipt of one alert row
    DmChannelStore.ts      the cached DM channel of one user
    digestCooldown.service.ts  the per-item cooldown of the digest
    featureBuild.service.ts    the daily features of every tradeable item
  domain/                  PURE: no clock, no database, no network, no randomness
    AlertEngine.ts         is this move notable?
    marketStats.ts         how much a return can be trusted
    mappers.ts             the row → value converters the use cases share
    market.ts              the market value shapes: Period, TradeBucket
    insight/               the insight engine: patterns, features, select, stats, measure, scan
  repositories/            the SQL, one file per group of tables it owns
    watchlist.repository.ts     the `watchlists` table
    alertCooldown.repository.ts the `alert_cooldowns` table
    feature.repository.ts       the `item_features` table
    snapshot.repository.ts      `price_snapshots` + `price_daily`
    catalogue.repository.ts     `items` + `catalogue_meta`
    tradeBucket.repository.ts   the `trade_buckets` table
    marketIndex.repository.ts   the `market_index_daily` table
    digestSettings.repository.ts `digest_channels` + `guild_settings`
    insightSettings.repository.ts the `insight_channels` table
    botStats.repository.ts      the `bot_daily` table
    vault.repository.ts         `vault_channels` + `vault_events` + `vault_deliveries`
    insight.repository.ts       `insights` + `insight_deliveries`
  ports/
    jobLock.ts             the lock port (types only): JobLock, JobLockProvider
  db/
    pool.ts, migrate.ts    Postgres pool + migration runner
    advisory.ts            session-scoped Postgres advisory locks and their keys
    jobLock.ts             the Postgres adapter of the job lock port
    migrations/NNN_name.sql
  utils/                   logger, errors (DeeError tiers), RateLimiter, dates
```

### 4.1 Layer rules

- **Pure functions stay pure.** The modules of `src/domain/` — `AlertEngine`, `marketStats`, the
  `insight/` engine — take their whole world through parameters and must not touch the clock, the
  database, Redis, the network or `Math.random()`. Their only imports are within `src/domain/`, so
  the emitted CommonJS has no runtime dependency on `db/pool`. This is what makes them
  unit-testable without a network.
- **One owner per table.** `snapshot.repository.ts` owns `price_snapshots` and `price_daily`;
  `watchlist.repository.ts` owns the CRUD of `watchlists`; the `AlertDispatcher` drives the *state
  transitions* of a watch row (`armed`, `last_fired_at`, `delivered`) through
  `WatchlistService.markFired`, i.e. through that same repository. A second writer must not appear.
- **One place talks to the API.** `IdleClansApi` is the only module that calls `fetch`. Its
  requests carry a timeout (30 s) — without one a hung request never settles, the market poll's
  `finally` never resets the `polling` flag, and the feed dies silently and permanently.
- **Jobs take the Discord `Client` as a parameter** (`AlertDispatcher.run(client)`,
  `MarketDigest.start(client, intervalMs?)`). No global registry, no new infrastructure file.
- **Autocomplete never calls the Idle Clans API.** It answers from the catalogue in Postgres and
  must respond inside three seconds.

### 4.2 Data flow

```
Idle Clans API ──poll every 2 min──> MarketService ──> price_snapshots (Postgres)
ItemCatalogue  ──on build change───> items (Postgres) + recipes JSON
snapshot rows  ──> src/domain/ (pure) ──> embeds + DMs
```

### 4.3 Target architecture (modular monolith, ports/adapters)

Một process, một repo, chia tầng theo trách nhiệm. Không microservice, không ORM, không DDD đầy đủ: ports/adapters ở mức "hexagonal-lite".

```
entrypoint adapters -> application (use case) -> domain
adapters (repositories, ui, platform) -> ports (interface) + domain
```

Luật một chiều: mũi tên chỉ đi vào trong. Entrypoint biết `application/`; `application/` chỉ biết `domain/` và `ports/`; adapter biết `ports/` + `domain/`; `domain/` không import gì ra ngoài chính nó. Không import ngược ra ngoài, không vòng import.

| Tầng | Chứa | Được import | Không được import |
|---|---|---|---|
| entrypoint adapters | `src/commands/`, `src/jobs/`, `src/events/` | `src/application/`, `src/ports/` | `src/repositories/`, `src/db/` |
| application | `src/application/` (mới), tạm thời `src/services/` | `src/domain/`, `src/ports/`, `src/repositories/` | `discord.js`, SQL trực tiếp, `src/ui/` |
| domain | `src/domain/` | chỉ trong `src/domain/` | db, Redis, network, clock, `src/ui/` |
| ports | `src/ports/` (chỉ interface) | `src/domain/` (`import type`) | implementation, `discord.js` |
| repositories | `src/repositories/` (chỉ SQL) | `src/ports/`, `src/db/` | `src/application/`, `discord.js` |
| ui | `src/ui/` | `src/domain/` (`import type`), `discord.js` | `src/repositories/` |
| platform | `src/db/`, `src/cache/`, `src/utils/` | thư viện ngoài | `src/application/`, `src/commands/` |

**Golden rules**

- SQL chỉ trong `src/repositories/`. Không `pool.query` ở application, command hay job.
- `discord.js` chỉ trong `src/ui/` và entrypoint adapter; `src/application/` và `src/domain/` không import nó.
- `src/domain/` thuần: nhận đủ input qua tham số, không đọc clock, db, Redis, network hay `Math.random()`.
- Không service nào import service khác. Cần dữ liệu của service khác thì đi qua port, hoặc use case điều phối cả hai.
- Không vòng import. `src/architecture.test.ts` đọc import graph và fail khi có cạnh sai tầng hoặc chu trình.
- Đã enforce: tầng (bảng trên), `src/domain/` thuần (kể cả không đọc clock/`Math.random()`/`process.env`), và SQL chỉ qua `src/db/` (chỉ `src/repositories/` + `src/db/` + hai entrypoint `index.ts`/`collector.ts` được chạm). Chưa enforce: "không service nào import service khác" — còn 5 cạnh runtime (`MarketService`→`IdleClansApi`/`SnapshotStore`, `featureBuild.service`→`TradeBuckets`/`MarketIndex`, `MarketIndex`→`TradeBuckets`); ghi ở cuối `src/architecture.test.ts`.

**Đặt tên theo vai trò (suffix)**

| Suffix | Tầng | Nghĩa |
|---|---|---|
| `*.repository.ts` | repositories | đọc/ghi nhóm bảng nó sở hữu, chỉ SQL |
| `*.service.ts` | application | một use case, ghép domain + port |
| `*.policy.ts` | domain | quyết định thuần, không IO |
| `*.gateway.ts` | adapters | cổng ra ngoài: Idle Clans API, Discord, cache |
| `*.card.ts` | ui | dựng embed/component từ một view model |

**Test theo tầng**

| Tầng | Test gì | Cách |
|---|---|---|
| domain | mọi nhánh quy tắc thuần | unit, không mock IO |
| application | use case + port | mock port, assert kết quả |
| repositories | SQL | chạy với Postgres của suite |
| ui | card render | assert field, không cần Discord |
| architecture | luật tầng | `src/architecture.test.ts` |

`src/jobs/runner.ts` là runner duy nhất cho job định kỳ: mỗi lần chạy lấy Postgres advisory lock qua port (`src/ports/jobLock.ts`, adapter ở `src/db/jobLock.ts`), có timeout và metrics. Lock giữ theo lần chạy chứ không theo lịch, nên hai replica vẫn phải là một.

**Chuyển đổi tăng dần.** Không big-bang. Module cũ chỉ chuyển khi có người sửa tới nó; `src/services/` nhỏ dần và biến mất khi rỗng. Code mới đi thẳng vào tầng đích.

**Không làm (cố ý)**

- Không repository cho mỗi bảng: một repository gom nhóm bảng nó sở hữu, không sinh file rỗng theo schema.
- Không ORM, không query builder; SQL viết tay như §6.3.
- Không `BaseRepository` generic hay abstraction dùng chung: lặp ít còn hơn một base class sai.
- Chưa có event bus hay outbox: chỉ thêm khi có nhu cầu thật, không dựng trước.
- Không microservice.
- Không big-bang rewrite.

---

## 5. Discord platform rules

- **discord.js v14** (the repo pins `^14.28.1`).
  - DM: `const dm = await client.users.createDM(userId); await dm.send({ embeds: [embed] });`
    `client.users.create` and `client.channels.create` are the **v12** API and do not exist in v14.
  - Ephemeral: pass `flags: 64`. `flags: 4096` is `SUPPRESS_NOTIFICATIONS` — that is what a
    digest post uses so it does not ping the channel.
- **Privileged intents stay OFF.** The bot must work without `MessageContent`; Discord's
  documented exception makes the content of messages that @mention the app available anyway.
  Task 9 adds `GuildMessages` only. Any other client that connects with this bot's token (an
  MCP server, a script) must not request those intents either — Discord closes the gateway with
  4014 "Used disallowed intents".
- **Bot permissions**: `SEND_MESSAGES`, `EMBED_LINKS`, `VIEW_CHANNEL` only. The bot cannot create
  channels, list members or delete other people's messages. The owner creates the digest channel
  and runs `/digest #channel`.

### 5.1 Permissions: who owns what

Two different systems, and the line between them decides what we build:

| Question | Owner | Where |
| --- | --- | --- |
| Who may run which command, in which channel | **Discord** | `Server Settings > Integrations > Manage` (per-command roles/channels), plus `default_member_permissions` set at registration |
| What permissions the bot received at install | **Discord** | the authorize screen (checkbox list), later the bot's role in `Server Settings > Roles` |
| Whether the bot may post in *this* channel *right now* | **the bot** | `canPost()` in `src/ui/channel.ts` (`permissionsFor(me)` incl. overwrites) |
| Which channel gets the digest, which clan the vault | **the bot** | our own tables + `/digest`, `/vault`; Discord has no per-guild app-settings surface |
| A blocked DM, a deleted channel | **the bot** | mark `delivered = false`, evict the subscription, never fall back publicly |

Rules that follow:

- **Never build permission UI.** No role picker, no "who can use this" store, no custom command
  visibility. Discord owns that axis; a copy of it is a second source of truth that drifts the
  first time an admin edits the Integrations page. The bot token cannot write command permissions
  at all -- Discord requires a Bearer token and Manage Guild + Manage Roles for that.
- **The command handler does not re-check the permission.** Discord has already decided who may
  run a command: the Integrations override first, the registration default after it. A
  `memberPermissions` check inside the handler is a second source of truth that cannot see those
  overrides, so it refuses exactly the roles a server admin allowed. Decided 2026-11-24 for
  `/digest` and `/vault`; any future config command follows the same rule.
- **Do keep the capability check.** Discord enforces permissions per request (403 / `50013`
  "You lack permissions to perform that action", `50001` missing access, `40043` interaction
  failed to send) and channel overwrites can be changed after install, so an install-time grant
  is a snapshot, not a contract. The check is a *capability* check with a friendly ephemeral
  error, not an *authorization* check.
- **Refuse before acting, with the missing capability named** (`I need Send Messages in this
  channel to post there.`), and never half-write: check, then write.
- **No channel permission exists in a DM**, so never gate a DM path on one; `canPost` returns true
  there by design.
- **An ephemeral reply still targets the channel**, so it can fail exactly when `SEND_MESSAGES` is
  missing; log that path instead of assuming the user saw the message.
- **Discord documents no prescribed missing-permission UX.** The ephemeral reply naming the
  capability is our house rule, not a Discord requirement -- do not cite it as one.
- **The OAuth invite must request `permissions=2147535872`** =
  `VIEW_CHANNEL | SEND_MESSAGES | EMBED_LINKS | ATTACH_FILES | USE_APPLICATION_COMMANDS`.
  Omitting `USE_APPLICATION_COMMANDS` gives the invited bot slash commands that do not work;
  omitting `ATTACH_FILES` leaves `/graph` unable to upload its PNG.
- **The showcase's second button** points at `https://idleclans.wiki/w/<Name_with_underscores>`
  (verified 200; the `idleclans.com/wiki/...` form is a 404). The second button ("Website") is
  the owner's placeholder — keep it in one named constant.
- **The bot ignores bot-authored messages**, so an @mention test must come from a user.

---

## 6. Code patterns

Every rule below exists because the failure it prevents has happened here, or would happen the
first time the bot meets load. They are grouped by the property they protect; the numbered
subsections are the review checklist, not a style guide.

### 6.0 House rules

- **English comments only.** No Vietnamese in the code. Docs under `docs/` are Vietnamese;
  user-facing copy (embeds, footers, README, the Discord application description) is English.
  The `Who reads this:` / `Neighbours:` header of a doc is the exception: it is agent navigation,
  in English like `AGENTS.md`, and the prose under it stays Vietnamese.
- **Docblock `/** */`** for anything describing a function, method, class or module-level
  constant. No `//` standing in for a docblock; no comment that restates the line below it.
- **Never `as any`.** No `@ts-ignore`, no `@ts-expect-error`, no `as unknown as T`. A narrow
  structural cast (`channel as PermissionedChannel`) is acceptable when the alternative is
  duplicating a union; say why in one line.
- **`"type": "commonjs"`** stays; relative imports carry `.js`.
- **No new dependencies** without an owner decision.
- **`npm run build` cleans `dist` first.** `tsc` never prunes a renamed or deleted module, and the
  image copies `dist` verbatim (`COPY dist ./dist` in the Dockerfile), so a dirty tree ships a
  module nobody imports or a missing one as a broken `require`. Never hand-edit `dist`.
- **No generated artifacts in git.** `dist/`, `node_modules/`, `graphify-out/`, `*.log` and every
  `.env*` stay ignored; a committed build output is a bug, not a convenience.

### 6.1 Shape and layering (maintainability)

- **Dependency direction**: `commands/` and `jobs/` -> `services/` -> `repositories/` -> `db/`, with
  `domain/`, `ui/` and `utils/` as leaves. No service imports a command; nothing above `db/` is
  imported by it. A cycle means one file is doing two jobs.
- **Pure stays pure** (§4.1): the modules of `src/domain/` take their world through arguments --
  no clock, no IO, no `Math.random()`.
- **One owner per concern**: `ui/share.ts` renders and posts a control card, `ui/channel.ts`
  decides whether posting is possible, `ui/reply.ts` answers an interaction that may have expired,
  `ui/theme.ts` owns money/footers/colours, `utils/errors.ts` owns the tiers. A second copy of a
  rule is how two surfaces start answering differently (the digest and vault schedulers had four
  copies of the same permission test before `canPost`).
- **Custom ids are a protocol**, `<surface>:<action>:<ids...>` (`graph:range:46`,
  `price:share:410`). Route with `startsWith` in `src/index.ts`,
  let the handler slice its own suffix, and never put rendered content in the id: the message
  outlives the process.
- **Split by responsibility, not by line count.** A 400-line module with one job is fine; a
  100-line module with three is not.

### 6.2 Errors (error-proneness)

- **Throw `DeeError` with a tier**: `E1` user error (ephemeral, shown), `E2` internal (generic
  reply + error log), `E3` unexpected (generic reply + full log). Unknown throwables are `E3`.
- **Never swallow.** An empty `catch {}` is forbidden. The two legitimate best-effort paths
  (cache warming, Redis fail-open) keep the catch *and* say why in the block or the docblock.
- **Log once, at the boundary that answers the user.** Do not log and rethrow the same failure at
  two layers.
- **Unexpected errors get an id** (`generateErrorId`) that is logged and shown, so a user report
  maps to one log line.
- **User copy names the capability or the input**, never the stack or the table name.

### 6.3 Postgres (performance + reliability)

- **Type the query, not the result**: `query<Row>('SELECT ...')`, row type declared once at the
  query. Casting the result (`as { rows: Row[] }`) is how a renamed column becomes `undefined` at
  runtime instead of a compile error.
- **One pool, with its guards**: 5 s connect, 15 s statement, 20 s client query, 10 connections,
  and an `error` listener so a database restart does not end the process (`src/db/pool.ts`).
  Never construct a second `Pool` or a raw `Client`.
- **A transaction is a dedicated client**: `pool.connect()` + `BEGIN/COMMIT/ROLLBACK`
  (`ItemCatalogue.sync`). `query()` runs one statement; two calls are not one transaction.
- **One round trip per question**: aggregate in SQL (`unnest`, `ANY`, window functions) instead of
  looping queries. `SnapshotStore.latestQuotes` and the daily backfill are the reference.
- **Every hot `WHERE`/`ORDER BY` has an index**, added in the same migration as its query. Current
  set: `idx_snapshots_item_time`, `idx_snapshots_time`, `idx_items_name_ci`, `idx_watch_user`, plus
  the partial indexes on `items`.
- **Snowflake ids stay strings** end to end; never `Number(id)` a `BIGINT`.
- **Migrations are forward-only, idempotent, one concern per file.** Before a `DROP TABLE`, record
  the row count and the search that shows no reader in the file header (precedent:
  `010_drop_v1_tables.sql`, five tables, zero rows, zero references).
- **Never write SQL against dev/prod**; `npm run migrate` is the only writer.

### 6.4 Redis, cache and limits

- **Cache is fail-open**: a Redis outage makes the bot slower, never broken. Every cache call
  returns a value or `null`; none throws into the caller.
- **TTL is a safety net, not the invalidation strategy** (the catalogue sync deletes its key).
- **A limit is atomic or it is not a limit.** The sliding window is one Lua script because five
  round trips let two callers both read `count = max - 1` and both be admitted.
- **The bucket lives with the command** (`MAX_USES` / `WINDOW_MS` in the command file) and a click
  on its controls spends the same bucket. A second number for the same action is a bug.

### 6.5 Time, concurrency, lifecycle

- **Every network call has a timeout** (`AbortSignal.timeout(30_000)` in `IdleClansApi`) and the
  caller resets its in-flight flag in `finally` (the market poll). Without the timeout a hung
  request never settles and the feed stops silently for good.
- **One process.** The rate-limit clock and the share cooldown live in memory, which is correct
  only while one instance runs; going multi-instance moves both to Redis. Until then, do not add a
  third in-memory store.
- **No fixed sleeps** in code or tests; wait on the event or the state, with a bound.
- **Shutdown is one function** (`shutdown(signal)` in `src/index.ts`): stop producers, close the
  pool and Redis, destroy the client. Both signals call it so the two paths cannot drift.

### 6.6 Observability

- `createLogger('TAG')`, structured fields, level from `LOG_LEVEL`.
- Log the outcome and the counts (`market snapshot stored {quotes:628}`), not every row.
- Never log the Discord token, the B2 key or a full interaction payload.

### 6.7 Performance claims need a measurement

A change justified by performance needs a before/after: `EXPLAIN ANALYZE` for SQL, a logged
duration for a job, a hit rate for a cache. Capacity numbers and what breaks first live in
the architecture audit; do not restate them from memory.

## 7. Testing conventions

- `npx vitest run <file>` for the focused test, `npm test` for the suite, `npm run typecheck`
  for the compiler. `npm run build` before shipping.
- **A test must fail when the implementation is reverted.** Prove it on a scratch copy under
  `/tmp` (copy the module + the test, symlink `node_modules`), never by breaking the real file.
- **No wall-clock dependence.** No fixed sleeps, no polling waits, no `Date.now()` in a test.
  Use vitest fake timers (`vi.useFakeTimers()` + `vi.advanceTimersByTimeAsync`) or inject the
  delay.
- **A test asserts a computed value, not a call.** Re-derive the expected number in the
  assertion (`toBeCloseTo(3511 / 11197, 10)`), never a hand-rounded literal — the rounded
  literal fails on the correct value, and the default 2-digit precision proves nothing.
- **Test files are excluded from `tsconfig.json`**, so `npm run typecheck` does not check them.
  Check them by hand:
  ```bash
  npx tsc --noEmit --strict --target ES2022 --module NodeNext --moduleResolution NodeNext \
    --esModuleInterop --skipLibCheck --types node src/<file>.test.ts
  ```
- **A test file needs a matrix, not a handful of examples**: one case per rule branch, one per
  edge case the data can produce, each with its own name.
- Mock the boundary, not the unit under test. A test that mocks the function it is testing
  proves nothing.

---

## 8. Git conventions

### 8.1 Branch, commit, merge

- **Branch** from `develop`, named `<type>/<short-desc>`; allowed types are `feat`, `fix`, `docs`,
  `chore`, `refactor`, `test`. One branch per coherent change, not per file. When the change has a
  GitHub issue, the slug starts with its number (`fix/42-teak-price`).
- **Hotfix exception**: a `fix/` branch that has to repair `production` while `develop` holds
  unreleased work is cut from `production` instead, and lands the other way round — PR
  `production` → `develop` after the release. No other branch starts from `production`.
- **Commit** message is `type: subject` — one line, imperative subject, no body, no trailer, no
  `Co-Authored-By`. The subject says what the code now does, not which file moved.
  Example: `fix: stop drawing a flat series as a gap`.
- **A pull request** is how anything lands on `develop` or `production`. Protection requires the
  `check` and `scan` workflows, so a direct push is not an option even for the owner.
- **Merge with a merge commit** (`gh pr merge --merge`). Squash and rebase-merge are disabled on
  purpose: the branch structure is the record of how a change was argued. Consequence: branch tips
  land in the history, so keep a branch to one purpose and delete it after the merge.
- **Never** force-push, never rewrite a pushed commit, never commit `.env` or a token.
- Feature work that spans sessions gets a task folder (§8.2), so a later session resumes from a
  file instead of from chat.

### 8.2 Task memory

Work that spans more than one sitting keeps a folder **outside** this repository, at
`<private notes>/tasks/<slug>/`, with two files:

| File | Holds |
|---|---|
| `IMPLEMENTATION_PLAN.md` | the task table with commit hashes, scope, files, verify steps, risk register |
| `CONTEXT_FOR_COMPACT.md` | objective, environment, gotchas, locked decisions, build/verify recipes, test status, remaining work, blockers |

Read the active task's `CONTEXT_FOR_COMPACT.md` before touching anything; it is written **before**
a compaction, not after. Anything that must survive a session boundary goes there; a fact that only
exists in the conversation is lost.

### 8.3 Release

**A release is a decision, not a step.** A change lands on `develop` and stops there. Several
changes accumulate; a release happens when the owner asks for one in that turn, or approves one the
agent proposed — never because a fix looks small. Approving a change is not approving its release.
When in doubt, ask "release now, or keep it on `develop`?" and wait.

**Default end state of any change: merged into `develop`, nothing else.** A slice of work does not
earn its own release — batch it. `production` stays on the host server; a deploy never moves it
back onto a laptop.

`production` is what the host runs. A release is exactly five steps:

1. PR `develop` → `production`, merge commit. CI must be green on the branch tip.
2. Deploy: `sudo systemctl start dee-idleclans-deploy.service` on the host. The deploy timer is
   **disabled**; releases are deliberate, never a side effect of a push.
3. Check the journal and `.deployed-sha`; the schema gate, the Discord smoke and the health gate
   must all pass, otherwise the script rolls back on its own.
4. Tag the deployed commit `vX.Y.Z` and push the tag **once**, lightweight (`git tag vX.Y.Z <sha>`),
   like every earlier tag; `version-guard` checks the tag, `package.json` and `CHANGELOG.md` agree
   before it is accepted. The tag also triggers `release-notify`, so a re-push (or a delete and
   re-tag of the same version) announces the release a second time in `dih-updates`.
5. PR `production` → `develop` (merge-back), so the next branch starts from the released code.

A `release/<env>/<date>` branch is not used: with one deployed environment, `production` **is** the
release branch. Introduce one only when a second environment (UAT/QC) with its own deploy needs a
freeze; until then it is a merge hop nobody reviews.

`CHANGELOG.md` gets its `[Unreleased]` entries in the PRs that make the change; the version section
is renamed and dated in the release PR, not afterwards.

**What the digits mean.** The public surface is the command surface, the shape of what the bot
posts, and the database schema — Discord has no consumer that pins a version, so "nobody imports
it" is not a reason to call a breaking change a patch.

- `MAJOR` — something a user relies on changes meaning or disappears: a command renamed or
  removed, a post that has to be re-read differently, a schema change that loses or rewrites data.
- `MINOR` — a new command, option, post or setting. Existing behaviour keeps working.
- `PATCH` — a fix, a wording change, a docs change. Nothing a reader has to learn.

### 8.4 Commit rule override

**This repo overrides the global commit rule.** The global `~/.config/opencode/AGENTS.md` keeps
"không commit tự động" as the default for other projects; here the agent commits at the end of each
finished unit of work — one commit per coherent change, no per-commit permission prompt. Run
`npm run typecheck && npm test` before committing. A push is not a deploy: releases follow §8.3.

### 8.5 Agent workflow

One implementer per task → a task review (spec compliance **and** code quality) → a fix round →
the ledger. Never dispatch two implementers for the same task at once, and never dispatch a second
implementer while the first might still be alive — check the session and the file mtimes first.
Review the fix diff; a task is not done until its review is clean.

---

## 9. Known debt

Deferred findings live in `docs/DEFERRED.md` (owner blockers, verification gaps, tech debt,
marketing). Current state, re-checked 2026-11-23 after the public-repo and release work — anything
also listed in `DEFERRED.md` follows that file:

`DEFERRED.md` is the only ledger; the two facts below are not duplicates of it but constraints an
agent must know before touching a release:

- The deploy check runs from its own checkout on the host, outside the workspace, not from this
  working tree: `deploy.sh` detaches its checkout, so pointing it at the dev tree
  would move `develop`. `dee-idleclans-deploy.timer` is **disabled**: on 2026-11-23 it deployed a
  freshly published commit on its own, which is not what a timer should decide. Releases are manual
  (§8.3). Backups and the watchdog are host timers described in the private ops notes.
- `develop`'s gate is `.github/workflows/tests.yml` on a hosted runner with Postgres and Redis
  services. It reproduces the suite, but it is not the host's docker stack: a failure that needs
  the container image (Dockerfile drift, alpine differences) will only show at deploy time.

Resolved in the 2026-11-17 pass (kept so they are not re-opened):

- ~~`ItemCatalogue.test.ts` casts mocks with `as any`~~ -- `vi.mocked(...)` everywhere, 0 left.
- ~~v1 tables `watchlist`, `clans`, `guilds`, `payments`, `users`~~ -- migration
  `010_drop_v1_tables.sql`, verified empty and unreferenced first, applied to both databases.
- ~~`/buy-or-craft`'s wiki URL is not percent-encoded~~ -- `encodeURIComponent` plus a test with a
  name carrying `&`.
- ~~`/buy-or-craft` has no `Post to channel`~~ -- built; the modifiers travel in the custom id.
- ~~No automated gate on `develop`, nothing deploys `production`~~ -- `tests.yml` runs on every
  push, and the host deploys `production` from its own cron check.
- ~~Node version mismatch between image and test toolchain~~ -- both on Node 22 (vitest 4 needs
  `Map.groupBy`).
- ~~`AlertEngine` `lo === hi` guard untested~~ -- test (e) reaches it.
- ~~`MarketService.ts` describes a `0` as "a price of zero"~~ -- the comment is gone.
- ~~`npm audit` reports 6 advisories~~ -- 0, with and without devDependencies.
- ~~Live prices are stale until the market poller is wired~~ -- the poller runs every 120 s.

---

## 10. Legal constraints

These are not negotiable and they are not a style choice:

- Phase 1 is **free** — no payment code.
- Never sell gold, items or accounts in game (NĐ 147/2024 §57).
- Never build or operate a payment gateway (NĐ 52/2024 §3.18).
- If charging ever happens: register the business, declare the tax, and under 1 billion VND per
  year it is exempt from VAT and personal income tax with an annual report by 31 January.
- The Idle Clans and Discord terms of service around automation are a live risk — confirm before
  any wide promotion. The bot reads public market data and sends notifications; it does not
  automate game actions, does not trade on the player's behalf, and sells nothing.

---

## 11. Live testing

`docs/DISCORD-TESTING.md` — how to run the bot, how to drive each command in the test guild
(`<dev-guild-id>`, channel `general` = `<dev-channel-id>`), and what each response must
contain. The agent-side runbook (MCP driver, intent pitfalls) is a private ticket artifact, read from the
notes folder beside the clone; `docs/DISCORD-TESTING.md` is the public half.

---

## 12. Deviation records (ADR)

A deviation from this document is allowed, but it is written down here with the reason and the
consequence. Format: `ADR-<n> · <date> · <decision>` then **Why** and **Consequence**, three lines
maximum. An unrecorded deviation is a bug in the process, not a shortcut.

**ADR-1 · 2026-11-23 · Merge commits, not squash.**
Why: the owner reads history as the argument behind a change, and a squashed commit hides how the
change was reached. Consequence: branch tips land in `production` and `required_linear_history` is
off. GitHub will not let squash be disabled while merge commits are enabled, so the button exists
— §8.1 says which one to press, and rebase-merge is off outright.

**ADR-2 · 2026-11-23 · Releases are manual, the deploy timer stays off.**
Why: on 2026-11-23 the timer deployed a commit minutes after it was published, before any tag
existed. A push must never be a deploy. Consequence: `systemctl start dee-idleclans-deploy.service`
is a release step (`. /8.3`), and nothing else triggers a deploy.

**ADR-3 · 2026-11-23 · One production environment plus a dev stack, no `pre`/`uat`.**
Why: there is one operator and one public bot; a staging tier would need a second application, a
second database and a second token rotation path for no added safety. Consequence: a risky change
is validated on the dev stack with the dev application, not with a pre-release tier.

**ADR-4 · 2026-11-23 · Public repository, private operations notes.**
Why: the code is useful to other server owners; runbooks, legal notes, vendor specs and marketing
assets are not. Consequence: public docs never link a private path (`§1`), and
`scripts/scan-secrets.sh` blocks an operator path or token from reaching a commit.

**ADR-5 · 2026-12-09 · Modular monolith with ports/adapters, migrated in place.**
Why: the bot is one process with one database and one Discord client, so microservices would add network hops, deploys and failure modes the owner has to operate; the cost that hurts is tangled imports, not process boundaries. Consequence: §4.3 fixes the layers and `src/architecture.test.ts` enforces them; modules move when they are touched, and there is no big-bang rewrite.

**ADR-6 · 2026-12-10 · The application layer calls the repository directly; a port earns its place only at a swappable seam.**
Why: a port per table would double the file count of a bot whose SQL is already tested through `vi.mock('../db/pool.js')`, and §4.3 asks for no empty abstractions. Consequence: `src/services/` may import `src/repositories/`, and `src/ports/` holds only the seams that must be swappable — today the job lock, where the runner has to run without Postgres in a unit test.
