# Roadmap — decisions, tracks, and what is left

Who reads this: an agent starting or resuming a session — when: at the start of work, and after every compaction.
Neighbours: [ARCHITECTURE.md](ARCHITECTURE.md) · [CONVENTIONS.md](CONVENTIONS.md) · [DEFERRED.md](DEFERRED.md) · [AGENTS.md](../AGENTS.md).

The durable ledger for this project. If a session is compacted, this file plus `ARCHITECTURE.md`
is the resume contract: read those two first, then only the docs a track names.

Last updated: 2026-12-27.

## 0. Decisions locked by the owner

| # | Decision | Where it lives |
| --- | --- | --- |
| 2026-12-27 | **Release 1.12.0: M01 `/price` offer book + M03 `/trades` + Top.gg links + backup reliability** | `develop` → backup fix PR #343 merge `e3ecf50` + fail-closed PR #344 merge `e874b03` → bump PR #345 merge `08cd0c4` → Release PR #346 merge **`b869f45`** → deploy on `dee` via systemd OK (backup, build, 4/4 healthy, restarts 0, errors 0, snapshot 40s, 10 commands incl `/trades`, image version 1.12.0, `.deployed-sha` `b869f45c1c6f`); tag lightweight `v1.12.0` = `b869f45` (`version-guard` + `release notify` success); merge-back PR #347 `e940715` (tree identical). Smoke on HORDE `#idle-bots`: `/help`, `/trades` (549 items/34.87m units), `/price Teak log` (135g sell / 46g buy) + `Sell & buy orders` card; first `/help` hit stale client `Unknown interaction`, reload cleared. B2 purge: 37 old versions deleted, 6 current objects/740.9 MiB kept. Codex release-gate audit: adjust/high (fail-closed gap) → fix → accept/high | `production` `b869f45`, tag `v1.12.0`; `DISCORD-TESTING.md` §15; evidence `internal/RELEASE-1.12.0-2026-12-27/` |
| 2026-12-15 | **Release 1.11.0: hot insights + audit fixes lên production** | `develop` → bump PR #321 → Release PR #322 `production` `b82ed4d` → deploy tay trên `dee` OK (backup trước deploy, 4/4 healthy, restarts 0, error 0, snapshot tươi 20s, schema `022_insight_tier`, dist có `HOT_MIN_MOVE`/`pruneFeaturesOlderThan`, 9 commands, `.deployed-sha` = `b82ed4d17`); tag nhẹ `v1.11.0` từ máy dev (`version-guard` + `release notify` success); merge-back PR #323 `ecc7a3c`. Nội dung: hot tier theo IQR (bars 8/5), picker global-best, completed-bucket scan + bound nửa mở, floor 3%, retry markers, prune `item_features` quá 90 ngày (PR #319/#320) | `production` `b82ed4d`, tag `v1.11.0` |
| 2026-12-12 | **`/graph` `median` is the middle of the window averages, unweighted** — one window counts once, and the dashed rule in the picture is drawn at that same value. Not volume-weighted and never a median sale price: the vendor publishes only per-bucket aggregates, so no per-sale median exists | `docs/CHART.md`, `docs/DATA-PROVENANCE.md` §1, `src/commands/graph.ts`, `src/ui/chartHistory.ts` |
| 2026-11-25 | **Release 1.3.0: note tự đăng khi tag, deploy fail tự báo, resolver công cộng** | `develop` → PR #45 → `production` `8ca86cd` → deploy `dee` OK (4/4 healthy, restarts 0, log error 0, snapshot 38 s, 8 command, `.deployed-sha` = `8ca86cd3`); tag `v1.3.0` (tag object `8d860ae`) từ máy dev; `version-guard` + `release notify` success, note trong `dih-updates` `1574969309720219781` có ping `Release [DIH]`; merge-back PR #46 `f260e44`. Container giờ có `dns: [1.1.1.1, 8.8.8.8]` (host stub timeout AAAA `discord.com` 2026-11-24) và `ipv4first` giữ nguyên. Deploy lần này suýt chặn ở bước `git fetch`: chính stub của host treo 8 s rồi trả `Temporary failure in name resolution` — đã trỏ tạm `resolvectl dns enp2s0 192.168.100.1` (xem `docs-private/OPERATIONS.md`) |
| 2026-11-23 | **Audit sau chart v3: tách image dev/prod, sửa `/help`, archive prompt cũ** | Phát hiện: hai stack dùng chung tag `dee-idleclans-helper:local` nên lần build dev 00:47Z đã ghi đè tag production tham chiếu, và image production (prune mất, container vẫn chạy) không còn để tạo lại → `docker-compose.yml` đổi sang `${STACK_PREFIX:-dee-idleclans-helper}:local` (prod resolve y nguyên), build lại tag prod từ `5349b75` (commit HEAD lúc prod start 08:51:42Z), dev chuyển sang `dih-dev:local`; `/help` còn ghi "sell-price trend over 24h, 7d or 30d" → "average traded price over 24h, 7d, 30d or 1y" + assertion; `RESTART-PROMPT.md` (2026-11-14) đang tự nhận authoritative và trỏ `src/ui/chart.ts` đã xoá → archive. 398/398 test, typecheck 0, build OK; prod container không bị restart (vẫn Up 18 h, image ID cũ) |
| 2026-11-23 | **`/graph` chart v3 committed và live-verified trên DIH Dev** (`0f9bed4`): bốn range 24h/7d/30d/1y đổi tại chỗ, ảnh 900×260 (512×148 trong Discord) | Coal ore: 24h `49 buckets of 30 minutes` `144g–150g` `14.42m units`; 1y `53 buckets of 1 week` `99g–190g` `4.78b units` `+9.0%`; 7d `29 buckets of 6 hours`; 30d `31 buckets of 1 day` — khớp site từng số ở 1y và 24h; 398/398 test, typecheck 0, build OK, ảnh lưu tại `personal/idle-clans/chart-2026-11-23-live-graph-{1y,7d,30d}-coal.webp`; evidence `docs/DISCORD-TESTING.md` §7.8 |
| D1 | Digest is capped at **1 channel per server** (abuse surface beats convenience) | `DIGEST-CONFIG-DESIGN.md` |
| D2 | Vault feed: up to **5 channels per server**, 14-day window, no backfill, no notifications | private ops notes §1 |
| D3 | The bot reports facts only: **no advice, no profit estimate, no undisclosed formula** | `CONVENTIONS.md` §2.1 |
| D4 | The agent **commits proactively in this repo**; the global "no auto-commit" stays the default elsewhere | `AGENTS.md`, `CONVENTIONS.md` §8 |
| D5 | Marketing never frames a limitation as the pitch ("no notifications", "no advice" are banned in copy) | this file, `VOICE.md` |
| D6 | Price history is **irreplaceable**: the upstream only serves a short window, so the DB is the long-term record. Two guarantees hold it up: a raw row is deleted only after its UTC day is in `price_daily`, and both sides (ask and bid) are archived, since a side not archived is gone for good | this file, track T7 |
| D7 | Monetization: **free 100%, donations without perks**. No premium tier, no rate-limit top-up, no paid feature; a donation may not unlock anything, because that turns it into a paid capability (Discord requires selling those through Premium Apps, which does not pay out to VN) and turns the money into business income | `docs/legal/LEGAL_DONATION_VN.md` |
| D8 | Code is **MIT and public**; GitHub Sponsors is one of the two donation rails | `LICENSE`, `README.md` §License, `.github/FUNDING.yml` |
| D9 | **Released and hosted** (2026-11-23): `v1.0.0`–`v1.0.2` tagged, `production` merged forward, and the stack runs 24/7 on the host server. The deploy timer stays disabled and a release is still the owner's call, made through `CONVENTIONS.md` §8.3; anything a doc marks as a later phase needs the owner's word in that turn | this file, `DEFERRED.md` D16, private ledger |
| D10 | **A mark must mean something in the world**: the avatar, site icon and OG artwork carry a direct or abstract referent to the market, the game or "idle" (a coin, an order book, ore, a pickaxe, an hourglass). A monogram or an ornament nobody can name is rejected; the cyan "DIH" avatar stays a placeholder until the owner picks a mark | `UI-DESIGN.md` §The mark, `LOGO.md` |

## 1. Tracks

Status: `done` / `active` / `queued` / `blocked`.

### T1 — Audit and corrections · done

Full audit (architecture, real-surface Discord testing, code-vs-docs alignment). Fixed the alert
DM title (custom emoji rendered as raw markup) and 15 false statements across the docs.
Evidence: `ARCHITECTURE.md`, the architecture audit, 400 tests.

### T2 — Flow diagrams · done

Produce three diagrams with the `archify` skill, checked against code, not against prose:
1. **Runtime flow** — gateway → interaction → rate limit → permission → service → Postgres/Redis.
2. **Data lifecycle** — one poll → `price_snapshots` → prune/rollup → digest/alert reads.
3. **Deploy flow** — push → `deploy.sh` → build → migrate → health gate → rollback.
Output: `docs/diagrams/*.html`. `ARCHITECTURE.md` links them instead of the ASCII sketch.

### T3 — Marketing copy · done (copy ready, portal edit is the owner's)

Research done by a librarian pass over `github.com/coreyhaines31/marketingskills` plus Discord
discovery guidance. Deliverables to land:
1. Portal description (<= 60 chars tagline + <= 400 chars body) that says what the bot does.
2. `README.md` rewritten around facts, with the run/test/deploy commands.
3. Digest footer: replace `digest only, no notifications` with provenance, not a limitation.
Constraint (D5): no negative framing, no profit language.

### T4 — Docs consolidation · done (2026-11-25, PR #68 + #70)

Sixteen docs, all written for an agent to act on. Goal: each file has one job, a header that says
who reads it, and links to its neighbours; `AGENTS.md` becomes the map + the five rules that break
the product, not a duplicate of `CONVENTIONS.md`.

### T5 — Known debt · done

1. Rate limiter is five Redis round trips; make it one Lua script (currently documented as a
   bounded overshoot).
2. `commands/*` import `safeReply` from `../index.js` — a circular-import shape; move it to
   `src/ui/reply.ts`.
3. A wedged container only shows `unhealthy`; add automatic recovery (autoheal or a supervisor)
   only if it can be done without another paid dependency.

### T6 — Deploy pipeline · done

Free, private-repo, single-host automation: build → migrate → restart → health gate → rollback,
plus the nightly backup. Research favours a host-side mechanism (self-hosted runner or a
pull/webhook trigger) because GitHub-hosted runners are not available for this repo. Must be in
the private deploy notes and in the T2 deploy diagram.

### T7 — Price history tiers · done (architectural)

The upstream serves a short window (averages up to 30 days, raw prices only live), so **what the
DB keeps is the only long-term record**. Today: raw 2-minute snapshots, pruned at **7 days** —
that is a 7-day memory for a market product.

Plan: two tiers.
1. `price_snapshots` — raw, kept 30 days (the cheap window; ~452 k rows/day, ~70 MB/day).
2. `price_daily` — one row per item per UTC day: open, close, low, high, volume, mean; **kept
   forever**. ~628 rows/day, ~230 k rows/year, a few MB a year. This is the dataset long-span
   analysis and any future model training reads.
3. Optional backfill: the API publishes `averagePrice1Day/7Days/30Days` per item, so a
   `price_daily` seed can be reconstructed for the last 30 days **as averages only** — label them
   as such, never as observed open/close.

Acceptance: a `/graph` range query and a documented retention policy; a test that a rollup row is
written once per item per day and that pruning never touches `price_daily`.

### T8 — Spam and rate-limit hardening · done

The Idle Clans API allows 50 req/min per IP globally; the bot currently uses ~0.6/min (no clan)
to ~5/min (20 clans). Confirm the failure modes under burst: one user cannot amplify API calls
(answers are shared/cached), autocomplete is debounced, and a 429 or a timeout degrades to a
stated "data unavailable" instead of a retry storm. Research the game's documented limits and
write the conclusion into `ARCHITECTURE.md` §6.

### T9 — Ship · done (2026-11-23 → 2026-11-25)

Shipped `v1.0.0` → `v1.3.1` through the §8.3 sequence: gates, PR into `production`, manual deploy,
health gate, tag, merge-back. The real-surface gate was exercised more than once (digest post,
`/help`, `/watch` DM, vault post).

### T10 — Live test 100% + data audit · done (2026-11-21)

Owner asked 2026-11-21 to re-exercise **every** shipped command on real Discord and audit the
numbers against upstream. Steps, in order:

1. Read `docs/DISCORD-TESTING.md`; confirm container health, DB reachable, Redis reachable.
2. Compare 10 items in `price_snapshots` against the live API — the same field, the same item.
3. Check the invariants: `0` filtered before any average, tradeable read from `items.tradeable`,
   covered-span disclosure, `price_daily.samples` matching the raw day.
4. `/price` — normal item, off-market item, autocomplete.
5. `/price-list` and `/graph` — ranges, span note, `Post to channel`.
6. `/watch` → `/watchlist` → `/unwatch`; no phantom rows left.
7. `/digest add/list/remove/interval`, `/vault`, `/help` in `#digest`.
8. @mention the bot — showcase embed must repeat the same numbers as `/price`.
9. Report a pass/fail table with the observed string for each step. "Should work" is not a result.

**Result 2026-11-21:** 8/8 commands driven, every observed string in `DISCORD-TESTING.md` §7. The
audit compared the newest poll field by field with upstream (`631/631`, zero mismatch on ask, bid
and both volumes), confirmed the `0` rows (22 ask / 45 bid), the 676-vs-631 tradeable split, and
`price_daily.samples` equal to the raw ask rows on both archived days. Both guards fired for real
(stale digest refused, failed fetch kept the snapshot). `/price-list` in step 5 is not this bot's
command: it belongs to the `Phoenix` bot in the test guild, and `AGENTS.md` named it wrongly.

### T11 — Market Insights · shipped in v1.7.0 (2026-11-27)

Goal: a pattern engine over our own database. It ingests, cleans and rolls up what we already
store, then posts the strongest patterns on an interval — a separate job with separate state,
posting to a separate channel: `「💡」idle-market-insight` was created for it (the v4 design's plan to
rename the digest channel was not what shipped, `docs/DEFERRED.md` D20), and the digest channel is
`idle-market-digest`.

Decisions locked: analysis is DB-only, so the job makes zero HTTP calls and every printed number
is reproducible in SQL; the cadence is per channel in a new `insight_channels` table, because the
digest's cadence is per guild and cannot drive two channels at different rates; each pattern
declares a baseline and a sample count and is ranked by surprise rather than by size
(QuickInsights); seasonality stays silent until two years of history exist; no model ever produces
a number.

Copy is part of the contract (`VOICE.md`): sell price and buy order, two raw counts instead of a
ratio, no column names, no scores in the body, the method in one footer line.

The spec is `docs/superpowers/specs/2026-11-26-market-insights-design.md` — **gitignored**, so the
tracked copy and the full ledger live in the maintainer's private notes repo
(`tasks/market-insights/`).

Open before any code: interval default and floor, retention, the seasonality gate, and whether the
existing channel is renamed (it keeps its id) or replaced.

### T11b — Market Insights redesign · shipped in v1.8.0 (2026-11-30), posting on 2026-12-01

Goal: make the insight feed say where today sits in an item's own price history, instead of one
rare book pattern that cannot fire on a liquid item.

The shipped card is dead by construction: at the 1,000-unit floor, **0 of 295** liquid items on
the dev stack had a 24-hour dry spell, and the 21 dry items had at most **101 units** listed in
seven days (D30 measured the same shape in production). The card also says `items that actually
trade` about a *listed-depth* filter, and its silence sentence is wrong on four of the five ways
the channel can go quiet.

Decision: keep `/insight`, replace its source of truth with **price history** — percentile, range position, robust z and MAD per item, plus residual against the market index — so a card says where today sits in the item's own history instead of whether a book row happens to be empty. Add `/insight preview` as the liveness proof and stop deleting a subscription silently. The book-state variant (two-sided depth) was rejected: it restates `book_hourly`, which `/graph` already shows. Per-server watchlist insights stay deferred (D30 Level 3); if the production replay fails every gate, the fallback is Level 2 (drop `/insight`).

Contract, card copy, pattern registry, calibration gates and the phased build plan:
**`docs/MARKET-INSIGHTS.md`** (tracked). D30 records the decision and the measurements.

**Status 2026-11-30.** Tasks 0–12 are merged (PRs #150–#153): trade history storage and backfill,
the market index, feature rows, four patterns, the picker, the renderer, the measurement replay,
the posting job and `/insight preview`. The gate was measured on the dev history and **no pattern
passed** (state 0.59 against 0.80; events 0.09–0.52 against 0.70); D31 holds the numbers. The owner
enabled posting anyway on 2026-12-01 to read the cards on a real channel, which is how the first
copy defect was found, and `DISCORD-TESTING.md` §7.10 records that live run.

**Status 2026-12-01.** Shipped as `v1.8.0`. The first two live cards buried the item at the end of
line 1, printed the day twice, claimed `1 Dec` for numbers taken on `30 Nov`, and carried a
`method v2` footer no reader can use. `v1.8.1` restructures the card: the title is the item and the
day its numbers describe, the fact and the price are bold, the footer is gone, the day comes from
`window_end` rather than `fired_at`, and one card goes out per due tick instead of the whole day's
quota in one second. Copy of record: `MARKET-INSIGHTS.md`; `VOICE.md` and `UI-DESIGN.md` follow it.

### T12 — Marketing · in progress (top.gg live; cập nhật description + commands sau release)

Copy đã chốt từ 2026-11-16; **top.gg listing live từ 2026-12-21** (avatar placeholder MK-B1 và ảnh
showcase MK-B4 vẫn owner skip chủ ý). Commands page đã import 9 lệnh ngày 2026-12-25; description
và payload 10 lệnh có `/trades` nằm ở `dee-idleclans-private/docs-private/MARKETING-COPY.md` §9.3d,
chờ production release rồi owner dán vào dashboard. `develop` có thêm link `Vote on Top.gg` ở README,
`/help` và nút trên `@mention` showcase (2026-12-26). Còn mở: MK-B5 autoposter top.gg (cần token),
MK-B6 đăng post forum.

### T13 — Metrics · shipped in v1.9.0 (2026-12-03)

Trả lời "bot có khoẻ và có ai dùng không" bằng số. Phase 0 (PR #227, #229) là một báo cáo tuần đọc
DB, gửi Telegram thứ Hai 08:00 ICT: pipeline giá (snapshot 24 h, giờ/ngày thiếu, item coverage so với
đỉnh 7 ngày), usage 7 ngày (digest/vault/insight/watchlist, alert), guild + tổng lệnh. Timer cài trên
host 2026-12-03 09:47 UTC, chạy thật lần đầu exit 0; lần tự động đầu tiên **Mon 2026-12-07 01:00 UTC**.
`docs/METRICS.md` giữ 10 câu hỏi: 5 có số, 5 để Phase 1 khi **≥ 30 guilds** (`guild_lifecycle` +
`guild_day` + Grafana tự host, ~400 MB; không SaaS). Không user id, không tham số lệnh, không nội dung.

Số thật ngày ship: 451k snapshot/24 h, 630 item (636 trong 7 ngày), 24/24 giờ, daily 7/7, vault 30,
insight 6, alert 285 item/1 guild, **1 guild thật** (`bot_daily`) — 3 là số `guild_settings` còn sót.
Còn mở: Phase 1 (ngưỡng 30), `server_count` lên top.gg khi listing được duyệt, xoá `bot_daily` khi
Phase 1 xong.

### T14 — Perf & scale · Phase 1+2 released in v1.9.3; alert fanout in v1.9.4

Mục tiêu đã chốt (owner duyệt 2026-12-05): **10 000 guild / 100 000 lệnh/ngày**, p95 ack ≤ 400 ms,
p99 ≤ 1,2 s, bot ≤ 48 MiB RSS/process, tổng stack ≤ 400 MiB, và **0 byte RSS + 0 request upstream
tăng theo user**. Hard invariant: output mọi lệnh **byte-for-byte giống hôm nay**; upstream game API
không được tăng tải (≤ 720 price polls/ngày, ≤ 50 history req/phút); **không thêm always-on infra**;
**không port Rust** — `renderHistoryPng` đo 12 ms (29 → 720 điểm phẳng) nên nó không phải nút thắt.

Số đo thật trên prod 2026-12-05 (đừng đo lại bằng phỏng đoán): upstream `prices/latest` 1,25–1,48 s,
history 0,56–1,07 s, `X-Rate-Limit-Limit: 1m` = **50 req/phút** (burst 60 → 429), period hợp lệ
`1d,7d,30d,1y`; hot query Postgres 1,1–2,2 ms (series 7 ngày 29 ms); `price_snapshots` **6 998 665 dòng /
1 097 MB** (564 MB heap + 533 MB index), 3 index (`idx_snapshots_item_time` 339 MB / 30,4 M tuple đọc,
`price_snapshots_pkey` 150 MB / 0 scan, `idx_snapshots_time` 45 MB / 155 M tuple đọc), ~450 k dòng/ngày;
bot 38,5 MiB RSS / 0,00 % CPU, Postgres 277 MiB, Redis 13,5 MiB; hiện **2 guild / 2 lệnh/ngày**.

Phase 1 (PR #252): `src/utils/metrics.ts` — registry bounded (512 sample/label, 64 label, label bị bỏ
thì đếm chứ không mất im lặng); `ack.*`/`final.*` (hai đồng hồ Discord: ack 3 s, final là câu trả lời),
`cmd.*`, `sql.*` (kèm pool wait + số dòng), `upstream.*` (status, 429, call bị budget bỏ qua),
`cache.*` hit/miss, `market.poll`, RSS/heap/event-loop p99; một dòng `performance summary` mỗi 5 phút
(`PERF_REPORT_MS` để đổi). **Không đổi hành vi**: chỉ bọc method response của interaction + đo quanh
call site; không dependency mới, không migration, không đụng traffic upstream.

**Đo được 2026-12-05** (`scripts/load-harness.ts`, dev DB: 638 item có giá, 23,6 ngày lịch sử):

| cửa sổ | dòng về Node | thời gian | heap |
| --- | --- | --- | --- |
| 24 h (đúng cửa sổ dispatcher) | 203 324 | 564,6 ms | +27,9 MB |
| 7 ngày | 824 315 | 2 127 ms | +44,6 MB |
| 30 ngày | 3 800 578 | 8 048 ms | +197 MB |

`latestQuotesFor` 3–15 ms (phẳng); `watchlists` listAll 4 ms (0 dòng) — **đây mới là phần duy nhất
theo số guild**. Kết luận quan trọng, và nó **đảo** cách ghi "O(users)" trước đây: item id được
dedupe trước khi query, nên giá của tick **không** theo số guild, mà theo **số item khác nhau × số
dòng trong cửa sổ**. 10 000 guild không làm tick nặng thêm; nút thắt là cửa sổ 24 h (203 k dòng mỗi
tick, mỗi 2 phút) và việc query đó kéo 203 k dòng thô về Node thay vì để SQL gộp. Trên prod
(450 k dòng/ngày, ~630 item) cửa sổ 24 h là ~450 k dòng ⇒ ước lượng ~1,2 s và ~62 MB mỗi tick.

Phase 2 đã merge PR #255 (`b6b54db`): dispatcher chỉ đọc series 24 h của item thực sự bắn DM
(cùng một `since` cho cả tick, sau DM cap); digest dùng một câu SQL gộp theo item
(`count/sum/min/max`, cùng bộ lọc `ask > 0`), còn `avg = sum / count` vẫn tính ở JavaScript để giữ
nguyên số double. **Không đổi output, threshold, lịch chạy, upstream request, dependency hay infra.**

Bằng chứng: đối chiếu độc lập trên dev DB 40 item cho **0 mismatch** về count/sum/average
(`Object.is`)/low/high, 13 442 dòng đọc cũ → 40 dòng aggregate; test DB so sánh trực tiếp aggregate
với series và signal; full gate **867/867 test (52 file)**. Chạy thật dev bot từ nhánh PR: trước
**196 959 dòng / 568,83 ms**, sau **1 858 dòng trong report window / aggregate 99,22 ms**, bot vẫn
healthy. Không có digest mới vì không có signal mới hết cooldown — đúng hành vi, không phải thiếu post.

Release `v1.9.3` shipped Phase 1+2: deploy `270a6b96` at 2026-12-06T06:06:51Z, 4/4 healthy,
restarts 0, 0 error/15m, snapshot 64 s, 9 commands, backup 96M uploaded; tag `v1.9.3` on `270a6b9`.
Đọc số production 24–72 h sau deploy. Failure matrix của brief đã làm trong verification (§5), không
còn pending. Các ứng viên (b) thu hẹp cửa sổ, (c) index/partition và (d) `price_daily` chưa cần mở vì
nút thắt đã đo đã được xử lý.

Release `v1.9.4` ships the alert-fanout hardening from the same audit: transient Discord failures stay
armed, each recipient is claimed once per run in Redis with a sent receipt, cached DM channels use one
REST POST with a stale-id fallback, the averages budget is shared, and a 110-second wall cap stops a
slow tick. Defaults stay 25 DMs per run at 1-second pacing; schema, dependencies and upstream traffic
are unchanged. Deploy `81dbd2ab` at 2026-12-06T16:52:42Z, 4/4 healthy, restarts 0, 0 error/30m,
snapshot 36 s, schema `021`, 9 commands; gate **909/909** tests (55 files).

## 2. Measured facts (do not re-measure by guessing)

| Fact | Value | Source |
| --- | --- | --- |
| quoted items per poll | 632 (2026-11-21) | `SELECT ... GROUP BY captured_at` |
| snapshot write rate | ~455 k rows/day (632 × 720); **453 458 rows in the 24 h to 2026-11-25 03:08Z** on the host | 1 085 777 rows / 1 718 polls; live query on `dee` |
| database size | **786 MB** (`price_snapshots` 5 079 611 rows; `price_daily` 10 077; `items` 1 009) — grown from 337 MB on 2026-11-25 | live query on `dee`, 2026-12-01 |
| bytes per snapshot row | ~153 B (heap + indexes) | 328 MB / 2.25 M rows, 2026-11-25 |
| upstream limits | 50 req/min/IP, 500 max limit on clan log | `DATA-PROVENANCE.md` |
| guilds, commands | **1 guild (HORDE), 8 global slash commands**; the dev app is a separate application | Discord API 2026-11-25 |
| tests | **933 across 58 files** — 916 pass, 17 skipped (DB-gated); the DB files need a live Postgres, which CI supplies | `npm test`, 2026-12-12 without a container; coverage 89.49 / 79.15 / 91.18 / 90.74 measured 2026-12-01 |
| trade-average cache | 5 min TTL; miss 2 942 ms, hit 1 ms; 20/min budget, 21st = `null` in 1 ms | in-container probe 2026-11-21 |
| 24 h window coverage | **453 458 rows over 24.0 h; 0 gaps > 20 min, largest gap 6 min (the 1.3.0 deploy)** | live query on `dee`, 2026-11-25 |
| newest-poll read | `DISTINCT ON` over 5.08 M rows **963 ms** → `WHERE captured_at = (SELECT MAX(captured_at) …)` **2.98 ms** | psql on `dee`, 2026-12-01 |
| chart render | 900×260 device buffer, 49 buckets: **32 ms → 18 ms** after the word-per-pixel rewrite | `/tmp` bench, 2026-12-01 |
| staleness caps | alerts and digest both refuse a snapshot older than 10 min | `AlertDispatcher.ts`, `MarketDigest.ts` |

## 3. Verified host and repo facts

Checked on the machine and in git, not inferred from docs. Re-check only if reality looks wrong.

| Fact | Value |
| --- | --- |
| branches | `master` (origin HEAD), `develop` (working), `production` (deploy) |
| divergence | `origin/production` = `bce5b0f` (tag `v1.13.0`); `develop` = `be40ae7` after merge-back #355 has the same tree; no code divergence |
| `dist/` and `node_modules/` | gitignored, so a deploy host **must** run `npm ci && npm run build` before the image build |
| migrations | each `.sql` is applied by one `pool.query(file)` — a multi-statement file is one implicit Postgres transaction, but the `schema_migrations` insert is a separate statement, so a crash between the two replays the file and must stay idempotent |
| test DB | unit suites mock `db/pool.js`; three suites (`SnapshotStore`, `WatchlistService`, `insight.integration`) require live Postgres/Redis. CI supplies both; on 2026-12-27 a disposable local Postgres (127.0.0.1:55433) and Redis (127.0.0.1:56380), with migrations 001–022 and item 8 seeded, made all **70 test files / 1213 tests** pass. Without those services the 3 suites fail; this is an environment gap, not a code defect. |
| GitHub Actions on a private repo | hosted runners are billed; **self-hosted runners are free** (do not consume included minutes) |
| deploy target | single host, Docker Desktop (Linux), compose stack `postgres + redis + bot` |

## 4. Resume contract

After a compaction, read in this order: this file → `docs/ARCHITECTURE.md` → the doc the active
track names → the files the active track touches. The todo list is restored by the harness; if it
disagrees with this file, **this file wins** and the todo list is rebuilt from it.

The checkout on disk was renamed `dee-idleclans-helper` → `dee-idleclans-market` on 2026-12-05 to match the
repository. Historical session notes under `.superpowers/sdd/` still spell the old directory; the container,
volume and database names on the host are unchanged and still say `helper`.

Anything deliberately parked — owner blockers, verification gaps, tech debt, marketing — lives in
`docs/DEFERRED.md`, with the trigger prompt to pick it up again. Do not reconstruct that list from
memory.

Monetization and licensing are settled (D7, D8): the bot stays free, a donation carries no perk,
the code is MIT. Read the private legal note on donations before touching anything user-facing about
money — it holds the only **verified** list of rails a Vietnamese individual can actually withdraw
from, and the wording that keeps a tip a gift instead of a charity campaign.

Every track T1–T11 is closed. **T11b (Market Insights v2) shipped**: `v1.8.0` (price-history
patterns, `trade_buckets`/`item_features`, migrations 017–020, `/insight preview`), `v1.8.1` (card
shape: `{item} — {date of the data}`, one card per due tick) and `v1.8.2` (performance + audit fixes).
Posting is on at HORDE on the owner's decision — the gate was re-based rather than raised
(`FLOORS` in `src/domain/insight/measure.ts`, D31), `dry_sell_side` is retired (D30 records why the
pattern could only be true for items nobody trades), and `isolated_move` stays unbuildable until the
market index exists (D32).

**T14 (perf & scale) is released in `v1.9.3` and its alert-fanout hardening in `v1.9.4`.** Phase 1
(PR #252, `b85d1d7`) and Phase 2 (PR #255, `b6b54db`) are deployed; the verification harness (PR #257,
`d1d49c2`) and the full 871-test gate are on `develop`. Evidence: exhaustive equivalence on 634 items
× 24 h / 7 d / 30 d (0 mismatch), 1 200 property cases, live alert DM and digest, query-plan guard, a
10k no-fire tick that still issues 3 DB queries, and an 8 h dev soak (852 samples, 0 errors, 0
restarts, RSS +0.298 MB/h). Two limits stay recorded: p95 rose to 399 ms after a 55-minute host
suspend (spot check returned to 194 ms), and 10k Discord fanout is not measurable locally. Release
`v1.9.3` deployed on 2026-12-06 and `v1.9.4` followed the same day; read the real production numbers
for 24–72 h. The private report/evidence is `tasks/perf-scale/` in `dee-idleclans-private`.

**`v1.9.5` was the production head** (`b4c1c7c`, 2026-12-11) and changed layout only: every SQL
statement now lives in `src/repositories/*.repository.ts`, the pure logic in `src/domain/`, and all
four scheduled jobs run through `src/jobs/runner.ts` behind a Postgres advisory lock — same
statements, same numbers, same copy, no schema or dependency change. It also enforces
`no-explicit-any`, logs the gateway lifecycle, and carries the twelve-row smoke pass that followed
the refactor. `v1.9.4` (`81dbd2a`) carries the alert-fanout hardening, `v1.9.3` (`270a6b9`) the perf
work, and `v1.9.2` (`cec5a4f`) `loginWithRetry` (PR #198), so a boot whose DNS is not up yet cannot
leave the bot online-less but healthy — measured after the power cut, six minutes offline.
**`v1.10.0` and `v1.10.1` followed on 2026-12-12, `v1.11.0` (`b82ed4d`) on 2026-12-15, and `v1.12.0` followed**
(`b869f45`, 2026-12-27; tag `v1.12.0`); §5 records their content and production evidence. The M01 Offer book work
(feature tip `8b5367b`, 2026-12-20; PR #327/#328/#329), copy clarification (PR #331 → `4568307`,
2026-12-21), PR #333, Dependabot merges, M03 trade pulse (PR #340 → `ab804e8`, runtime `610dd69`),
Top.gg marketing (PR #342) and backup reliability (PR #343/#344) were all released in v1.12.0; after
merge-back #347, `develop` `e940715` had the same tree as production; the release-record docs PR #348
then advanced `develop` to `cfc50aa` (docs only).

**`v1.13.0` is the current production head** (`bce5b0f`, 2026-12-27; tag `v1.13.0`): T01 provenance Data fields, X01 static public archive and the `/price` interaction hardening. After merge-back #355 `develop` `be40ae7` has the same tree.
The next release is whatever the next code change is.

Open on purpose in `docs/DEFERRED.md`: D1 (one process), D5 (three `.env` copies), D30 (`/insight`
scope after the dry-sell-side measurement), D32 (no residual/market index). If a restored todo list
disagrees with this file, this file wins.

## 5. Progress log

| Date | What landed | Evidence |
| --- | --- | --- |
| 2026-12-27 | **Release 1.13.0 shipped to production** — T01 Data fields on `/price` and `/trades`, X01 static Market archive (672 items, 26,061 sell-price days, 6 pulse days), `/price` interaction hardening; Codex release-gate audit **accept/high, GO** | develop via bump PR #353 `0d8e708` → release PR #354 merge `bce5b0f` → deploy on `dee` 15:35:37Z via `dee-idleclans-deploy.service` (pre-deploy backup 185M at 15:35:12Z, image `sha-bce5b0f3`, 4/4 healthy, restarts 0, schema 022, snapshot 39s, 0 error, 10 commands, `.deployed-sha` `bce5b0f324c9ca7d2d0a298bf34b3ccfb1ae9ac7`) → tag `v1.13.0` = `bce5b0f` (version guard + release notify + GitHub Release success) → merge-back PR #355 `be40ae7`; Pages live: `https://letiendat1002.github.io/dee-idleclans-market/` + `/archive.html` + `/assets/archive-data.json` 200, 672 items, 6 pulse days; archive generated 12:26:42Z, refresh manual; local gates **70/70 files / 1213/1213 tests**; real owner slash smoke pending; evidence `internal/RELEASE-1.13.0-2026-12-27/` |
| 2026-12-27 | **Production `/price` interaction incident: autocomplete guard + offer-book ack logging + catalogue invalidation hardening** — logs show one `Unknown interaction` at 12:06:12Z and a 2,980.84 ms `rest.respond` outlier; `/price` autocomplete now always attempts a guarded answer, lookup bounded by remaining budget, background cache warm serialized with sync and strict invalidation, offer-book defer failures log context; no production release | branch `fix/price-interaction-resilience` commit `13642f1`; PR #352 → `develop`; full gates on disposable Postgres/Redis **70/70 files / 1213 tests**, typecheck/typecheck:scripts/lint/format:check/build/scan-secrets; Codex final audit **accept/high**; evidence `internal/PRICE-INTERACTION-INCIDENT-2026-12-27/`; production still `b869f45`; **chưa release production** |
| 2026-12-27 | **T01 provenance fields + X01 static public archive implemented on develop** — populated `/price` and `/trades` carry Data fields, `/trades` lists are plain/no numbers/no bold; `/price` site specimen refreshed; X01 adds a separate static public archive (672 items, 26,061 sell-price days, 6 pulse days, 45 UTC days) reading generated JSON with no runtime API; read-only export command and operator docs | branch `feat/t01-x01-trust-archive` commits `0bd19c6` (T01) + `61e2d26` (X01); PR #351 to `develop`; typecheck, typecheck:scripts, lint 0 warnings/errors, format:check, build, secret scan, **68/68 files / 1188/1188 tests** on disposable Postgres 16 + Redis 7; browser QA default + sparse item + selector + null-side no-offer; Codex implementation audit **accept/medium**; evidence `internal/X01-PUBLIC-ARCHIVE-2026-12-27/`; W01 parked; **chưa release production** |
| 2026-12-27 | **Release 1.12.0 shipped to production** — M01 Offer book on `/price`, M03 `/trades` (tenth command), Top.gg vote links + copy clarifications, backup/watchdog reliability; Codex release-gate audit adjust/high → fail-closed fix → accept/high | PR #343/#344/#345/#346; production `b869f45`, tag `v1.12.0`; deploy 06:14 UTC on `dee`, 4/4 healthy, restarts 0, errors 0, snapshot 40s, image 1.12.0, 10 commands incl `/trades`; merge-back PR #347 `e940715`; smoke HORDE `#idle-bots` `/help` + `/trades` + `/price Teak log` + `Sell & buy orders`; evidence `internal/RELEASE-1.12.0-2026-12-27/` and `DISCORD-TESTING.md` §15 |
| 2026-12-27 | **Backup gate fixed + B2 purge** — local hourly backup kept; B2 daily upload once/UTC day, fail-closed on listing failure; watchdog off-site freshness 3h → 26h; purged 37 old B2 versions (6.78 GB) keeping 6 current objects (740.9 MiB) | PR #343 merge `e3ecf50`, PR #344 merge `e874b03`; backup test 13 cases + watchdog 10; full gates 65/65 files / 1151 tests + shellcheck; host hotfix sequence then release; backup post-deploy logs `daily/archive already on b2` + `healthcheck pinged`, B2 6 objects unchanged; Codex audit adjust/high → accept/high; evidence `internal/RELEASE-1.12.0-2026-12-27/` |
| 2026-12-26 | **M01/M03 release audit + Top.gg marketing** — README badge, `/help` link and fourth `@mention` button point to `Vote on Top.gg`; shared-snapshot copy now states only that live price and alert answers come from the same 2-minute snapshot; M03 cache validator hardened (rank/volume invariants + tests); PRODUCT lists `/trades` + sell & buy orders; Top.gg listing live, Commands page still 9 until production release; owner post-release paste staged | branch `feat/topgg-marketing` `650ff2f` (later evidence/docs refresh is docs-only); full local gates with disposable Postgres/Redis **65/65 files / 1151 tests** + coverage/static checks; dev image `34d7e8...`, bot `DIH Dev#5813` 10 commands; final M01 7 sell/5 buy, M03 24h 551 items/32.55m, Redis/API matched; Codex audit round 4 **accept/high**; proof `internal/M01-M03-RELEASE-AUDIT-2026-12-26/`; **chưa release production**; Top.gg description/commands owner update staged `MARKETING-COPY.md` §9.3d |
| 2026-12-26 | **M03 Trade pulse lên develop + deploy dev + live-verified** — `/trades [range]` (24h/7d/30d/1y) reads only `prices/summary` trade fields for top 5 most traded and highest-priced single trades plus items/units totals, latest trade window and fetch time; range menu + Post to channel (tenth command); empty/unavailable states and expired component ack handled; snapshot claims scoped to live price/alert answers | PR #340 merge `ab804e8`, commit `610dd69`; Codex plan `adjust`/high → impl r1 `adjust` → r2 `adjust` → r3 **accept/high**; local suite with disposable Postgres/Redis **65/65 files / 1147 tests**, static checks and scratch revert proofs pass; dev stack rebuilt 09:02 UTC, bot `DIH Dev#5813`, `Registered 10 commands globally`, gateway Ready; live four ranges + range menu + share; Redis `dee:tradepulse:<period>` and public summary matched; failure/empty cases not forced live; **chưa release production** |
| 2026-12-21 | **M01 Offer book: visible copy clarified; dev redeploy; full verification** — button/title/footer `Sell & buy orders`; headings `Sell orders (price you pay)` / `Buy orders (price you receive)`; columns `price / units / total units`; plain footnotes; `/help` updated; internal names, `price:depth`, cache, top-10 and read-only unchanged; owner approved the feature | PR #331 merge `4568307` (commit `6afcbe5`); disposable Postgres/Redis suite **62/62 files / 1090 tests** + coverage/static checks; dev image `0cfa176...`, bot+collector recreated 01:56 UTC, bot `DIH Dev#5813` healthy; live desktop: Teak log (10 sell/5 buy), Gold precision ring (empty buy), Elite longsword (empty sell), `/help`; API/Redis matched, cache miss→hit; real-phone and live failure paths unverified; M01 10-player test **chưa chạy**; **chưa release production** |
| 2026-12-21 | **M01 Offer book lên develop + deploy dev + live-verified; right-align UI** — nút Offer book trên `/price`; cache comprehensive dùng chung 5 phút/20 calls mỗi phút; hai bảng top-10 sell/buy; không trade average/button trên depth card; `docs/UI-DESIGN.md` + test right-align; 9 commands | PR #327 merge `bd5239c`, PR #328 `9457bfd` (live-test docs + proof), PR #329 `8b5367b` (right-align, commit `4089565`); `tests` 62/62 files với Postgres+Redis; dev stack native Docker context `default` healthy, bot `DIH Dev#5813`; live: Teak log/Offer book (10 asks/4 bids) + Gold precision ring (empty buy side) + post-fix right-align recapture 16:21 UTC; M01 10-player test **chưa chạy** (owner waiver; không phải evidence); **chưa release production** |
| 2026-12-14 | **Hot detector observability + IQR scale: sweep đo lại scale, detector bắn cả ngày thường** — replay production 104 tick cho thấy 97,7% mover-observations bị loại vì own-MAD = 0 (5.295/5.419) và 0 findings trong ~23h sau cluster 2026-12-13T00:00–03:00Z (đúng cửa sổ bug #301); sweep 21 ngày: MAD(4,3) PASS gate nhưng 78/89 findings dồn vào 9–10 Dec, nonzero/fallback flood 21–134/day bị bác, IQR(8,5) PASS (211 sampled, 10,06/day, held@1 91,5%, lift 11,22×, retention 1,00) và bắn cả ngày thường → đổi scale sang IQR half-width ở SQL, bars moveZ 8/crossZ 5, rename `madRet`→`scaleHalf`; rejections đã đếm vào PERF summary từ #310 (`insight.hot.*`, live trên DIH Dev movers=flat-baseline đúng chữ ký đo được); perf follow-up ghi DEFERRED D36/D37 (scan theo bucket, polling theo subscription), chưa làm | PR #310 merge `df26f40` (counters) + PR #312 commit `930c206` (IQR scale); **chưa release production** |
| 2026-12-13 | **PR5 gate: bật tích lũy bucket 1d trên dev sau env `INGEST_1D` + prune 45 ngày; hot tier tách khỏi daily build (#307)** — probe 2026-12-13 xác nhận vendor `1d` là bucket 30 phút thật nhưng chỉ cho cửa sổ 24h qua nên không backfill ngược được; ingest `1d` gated mặc định tắt (production không đổi hành vi) kèm prune hàng ngày, dev đã bật `INGEST_1D=1` và smoke backfill ghi 935 rows thật, tích lũy chính thức từ khung off-peak 22:00 UTC; protocol đo đăng ký trước trong DEFERRED D35 (own-z ≥4, cross-z ≥3, units ≥50; PASS cần firings/ngày trong [1,12] trên ≥7 ngày tích lũy và median retention ≥0.5; đo sớm nhất ~2026-12-20) — cell chưa ship; hot post tự nhiên trên dev vẫn bằng 0 (chưa từng có dòng `tier='hot'` nào, detector lặng vì thị trường dev quá yên: 224/289 window thiếu mover) nên đã thêm bước quan sát 24h đầu vào checklist release private §7 | PR #308 merge `0f94262` + #307 merge `fdfd400` |
| 2026-12-13 | **Follow-up harness sau sweep: scripts typecheck + watchdog firing + Postgres integration** — `tsconfig.scripts.json` đưa scripts vào typecheck (bắt ngay `verify-equivalence.ts` hỏng import từ đợt refactor domain-move, cùng lớp #294); watchdog test thêm 3 case bắn alarm thật (stale local, remote rỗng, drill overdue) và vào CI lần đầu; backup test pin `OnFailure=`; integration test trên Postgres thật pin tier isolation + cast `::double precision`; `/help` enumeration theo builder vault + `assertNever` cho claim kind tương lai; mutation killed cả ba mặt mới; **production release vẫn giữ nguyên theo chỉ đạo owner cho tới khi chốt 3 quyết định thiết kế** (PR5 gate, `ensureFeatures` early-return, cross-section MAD=0) | PR #305 merge `9d4d908` |
| 2026-12-13 | **Sweep lịch sử bug/invariant: hot card không còn ăn quota + cooldown daily** — `deliveryState` đếm/đọc mọi tier khiến 2 hot card là hết `max_cards_per_day` và một hot delivery chặn daily card của item đó 72h/24h; lọc `tier='daily'` tại SQL root (`null` `last_delivered` = item chỉ từng nhận hot; count vắng mặt về 0 thay vì NaN fail-open); đóng gap còn lại của 3 bug live (#298 mọi cách viết của flat zero, #299 cast `::double precision`, #301 render isolation hai kênh) bằng property/regression test với mutation bar 8/8 killed (M5 sống sót lần đầu, test viết lại dạng hai kênh); `ui` hết import type từ `services` nhờ rule mới ở architecture test; residual risk đã inventory trong PR body (scripts/watchdog/systemd/migration/site copy, cross-section MAD=0, `ensureFeatures` early-return) | PR #303 merge `b442224` |
| 2026-12-13 | **Fix hot tier kẹt queue: `foundAt` qua JSON về dạng string** — `renderHot` throw `at.getUTCHours is not a function` mỗi tick có claim nóng, claim ngồi tới hết TTL 30 phút rồi expire lặng lẽ (owner báo qua `/insight list`: `1 hot finding waiting`, zero post); revive Date tại boundary deserialize + render hot bọc try riêng để không giết cả tick daily; backlog `149 findings waiting` là hình dạng bình thường (producer ~140/day so với consumer cap 2/day) | PR #301 merge `1c3c37c`; bằng chứng `docs/DISCORD-TESTING.md` §11 |
| 2026-12-13 | **Hot insight tier lên develop + live-verified (2 bug live-check)** — migration `022` (tier, TTL 30 phút cho hot), detector hai lens trên sell price 15 phút (backtest 28 ngày: 114 firings, lift 12.06×, PASS; breakout bị loại vì lift 1.00×), post silent tối đa 12/ngày + cooldown 4h/item, không đụng cadence daily; live check bắt 2 bug production SQL (numeric dạng string #298, chia bigint cắt số #299) — replay bằng chính SQL+detector production: 52 findings/28 ngày; preview thật trên Discord chạy đúng, hot post chưa quan sát trong cửa sổ test (detector lặng lúc thị trường yên, đường post có unit test) | PR #297 merge `4036e79` + fix #298 `8149e88` + #299 `9d145db`; bằng chứng `docs/DISCORD-TESTING.md` §11; **chưa release production** |
| 2026-12-12 | **Market insights PR3 — hot detector thuần + backtest** — `hotPatterns` hai lens (own-history robust-z ∧ cross-sectional movers), `hotMoveStats` một query/tick (~103 ms ở baseline 48h), sweep 9 tổ hợp đều PASS, mặc định moveZ 4 / crossZ 3 (114 firings ≈ 4.1/ngày); cell breakout FAIL lift nên không ship | PR #296 merge `91d281d`; `scripts/insight-hot-measure.ts` |
| 2026-12-12 | **Market insights PR2 — nối market index, đóng D32** — job dựng index trước feature build (cửa sổ chặn theo `windowEndingAt`), `fluctuation` tính theo market return từng ngày (`method_version` v3); đo lại 42 ngày: `isolated_move` PASS (reversion@3 0.88, đúng 20 firings) → vào `POSTABLE_PATTERNS`; ngày median return = 0 thì beta null đúng thiết kế | PR #295 merge `b461c35`; `docs/MARKET-INSIGHTS.md` gate 2026-12-12; `docs/DEFERRED.md` D32 đóng |
| 2026-12-12 | **Release `1.10.1` — D33 downtime comms lên production**: bump → PR #290 merge `bc8b9b0` → PR #291 merge `6c0abc4` → đặt `UPDATES_CHANNEL_ID` vào env production → deploy (gates qua, rollback không kích hoạt) → tag `v1.10.1` (`version guard` + `release notify` success) → merge-back #292 `d564662`; boot đầu trên prod log `boot gap {"gapMinutes":0,"notified":false}` (đúng thiết kế im lặng) | `CHANGELOG.md` [1.10.1]; `.deployed-sha`=`6c0abc46…` khớp `origin/production`; (b) còn bước tay owner ở `docs/DEFERRED.md` D33 |
| 2026-12-12 | **D33 downtime comms đóng** — boot notice (gap từ `price_snapshots`, ngưỡng mặc định 10 phút, env `UPDATES_CHANNEL_ID`/`BOOT_NOTICE_MIN_GAP_MIN`) + bot ping healthchecks 5 phút đi cùng beat (`BOT_HEALTHCHECK_URL`); live trên DIH Dev: threshold=0 post notice vào #digest, mặc định im lặng đúng thiết kế, `healthcheck pinged` khi có URL | PR #289 feat/downtime-boot-notice; bằng chứng `docs/DISCORD-TESTING.md` §10; bước tay owner còn lại cho (b) ở `docs/DEFERRED.md` D33 |
| 2026-12-12 | **Release `1.10.0` — `/graph` median lên production**: bump → PR #286 (`a4a1eea`) → PR #287 merge `cd2ae51` → deploy host (backup/build/health/schema/Discord smoke qua, rollback không kích hoạt) → tag `v1.10.0` (`version-guard` + `release notify` success) → merge-back #288 (`8ca2c4e`); kiểm thật trên Horde: `/graph item Coal ore` trả `median 139g` trên 49 windows | `CHANGELOG.md` [1.10.0]; deploy `.deployed-sha`=`cd2ae516…` khớp `origin/production` |
| 2026-12-12 | **`/graph` median live-verified trên DIH Dev** — hàng `median` trong fence + đường đứt tại median của các window averages (không trọng số, một window đếm một lần, không phải median sale price); 24h: `median 50g` trên 28 windows (`last 61g / low 47g / high 72g`), PNG rule ở hàng 155 với 424 cột đứt (8–889), amber 11–180 giữ nguyên là mark trội; 7d re-render tại chỗ: `median 53g` trên 29 windows — median tính lại theo range | PR #284 merge `870e29c`; dev stack rebuild từ `3c0cf25` (kèm merge-back #282 `e8071d5`, docs #283 `3c0cf25`); bằng chứng trong `docs/DISCORD-TESTING.md` §9 |
| 2026-12-11 | **Release `v1.9.5` — code layout only, behavior identical**: mọi câu SQL vào `src/repositories/*.repository.ts`, logic thuần vào `src/domain/`, bốn job định kỳ chạy qua `src/jobs/runner.ts` sau Postgres advisory lock; compose ghi rõ bot chạy một replica vì lock giữ theo lần chạy. Thêm `no-explicit-any` được enforce, gateway lifecycle được log (dispatch stall đo được, park như accepted risk), và smoke pass 12 dòng sau refactor. Không đổi statement/số/copy/schema/dependency | PR #278 (`e2629a9`) refactor → #279 (`8ef22eb`) smoke pass → #280 (`89ccbab`) release, merge `b4c1c7c`, tag `v1.9.5`; `version guard` + `release notify` success; CI `tests` trên `production` success; **933** test (58 file: 916 pass, 17 DB-gated); merge-back #282 |
| 2026-12-06 | **Release `v1.9.4` — alert fanout hardening lên production**: transient/permanent Discord errors tách đúng, Redis claim + sent receipt, cached DM channel gửi một REST POST với stale fallback, shared averages budget, wall cap 110 s, metrics `discord.dm_*`; mặc định 25 DM/tick ở 1 s, schema/dependency/upstream không đổi | PR #265 bump `faf44a6` → #266 release, merge `81dbd2a`, tag `v1.9.4`, deploy `81dbd2ab` lúc `16:52:42Z`; 4/4 healthy, restarts 0, 0 error/30m, snapshot 36 s, schema `021_bot_daily`, 9 commands; **909/909** test (55 file); `version-guard` + `release-notify` + Release object success; merge-back #267 `0bcdcaf`; 24–72 h metrics pending |
| 2026-12-06 | **Release `v1.9.3` — perf Phase 1+2 lên production**: SQL aggregate cho digest, series chỉ đọc cho alert bắn, metrics bounded; output/threshold/schedule/upstream/schema không đổi | PR #261/#262, merge `270a6b9`, tag `v1.9.3`, deploy `270a6b96`; 4/4 healthy, restarts 0, 0 error/15m, snapshot 64 s, 9 commands, backup 96M uploaded; cgroup 37,18/22,38 MiB, process RSS 96,69→98,38 MB (khác metric); 24–72 h pending |
| 2026-12-06 | **Perf track verification — bằng chứng thay vì suy luận**: exhaustive equivalence 634 item × 24 h/7 d/30 d (**0 stats mismatch, 0 signal mismatch**, tới 3,68 M dòng aggregate, không seq scan); 1 200 property case; failure matrix timeout history/aggregate; live dev `/watch` → DM `Cursed flax` at 115g < 116g (404 snapshots, avg 119g, range 113–152g) → `/unwatch` sạch; digest thật `Market Watch — 19:24 UTC` 112 item / 5 moves; 10k watch no-fire vẫn **3 query**; gate **871/871** (53 file). 8 h soak xong: 852 sample / 7,09 h runtime, 0 error/restart, RSS **+0,298 MB/h**, p95 399 ms sau host suspend, spot-check 194 ms; 10k fanout chưa đo | PR #257 merge `d1d49c2`; report `VERIFICATION-REPORT.md` + evidence trong private repo; **chưa release** |
| 2026-12-05 | **Perf track Phase 2 — bỏ bulk history read mỗi tick, output giữ nguyên**: dispatcher đọc series 24 h chỉ cho item bắn DM (cùng `since`, sau DM cap); digest đổi ~203 k dòng/tick thành một SQL `GROUP BY item_id` trả `count/sum/min/max` (~600 dòng), average vẫn `sum/count` ở JS nên bit-identical. Đối chiếu dev DB 40 item **0 mismatch**; dev bot thật: **196 959 dòng / 568,83 ms → 1 858 dòng trong report window / 99,22 ms**. Không đổi wording/threshold/schedule/upstream/dependency/infra | PR #255 merge `b6b54db`; typecheck/lint/prettier sạch; **867/867** test (52 file); build sạch; CI xanh; chưa release |
| 2026-12-05 | **Perf track Phase 1 — bot có profiler trong process**: `src/utils/metrics.ts` (registry bounded 512 sample/label, 64 label) đo `ack.*`/`final.*` (đồng hồ Discord: ack 3 s vs final), `cmd.*`, `sql.*` (kèm pool wait + số dòng), `upstream.*` (status/429/budget skip), `cache.*` hit/miss, `market.poll`, RSS/heap/event-loop p99; một dòng `performance summary` mỗi 5 phút (`PERF_REPORT_MS`). Bọc **tại chỗ** method response của interaction (discord.js 2.6.3 không có hook REST) nên **không đổi hành vi, không dependency mới, không migration, không đụng traffic upstream**. Nền đo lấy trước khi code: upstream `prices/latest` 1,25–1,48 s + giới hạn **50 req/phút**, `price_snapshots` 6 998 665 dòng / 1 097 MB (index pkey 150 MB không ai đọc), `renderHistoryPng` 12 ms ⇒ **không port Rust**. Track T14 mở ở §1 | PR #252; typecheck/lint/prettier sạch; **856/856** test (51 file); build sạch |
| 2026-12-02 | **top.gg: submit xong** — 4 bước (ID → Details → Review → Verification) với headline 136 ký tự, long description 1 227, category `Idle Game`/`Idle Clans` (tự tạo)/`Game`/`Utility`/`stats`, English, invite `permissions=2147535872` (form mặc định `0` sẽ làm `/graph` không gửi được PNG), repo, support = invite `fepAZKG2Ss`, website. Đang **verification queue 1–2 tuần**; trang 404 tới khi duyệt. Đồng thời **đo lường MK-G1**: migration `021_bot_daily.sql` + `src/services/BotStats.ts` ghi guild count và số lệnh/ngày (không id người dùng), nối vào ready/guildCreate/guildDelete/interactionCreate | Draft card hiện headline mới; `npm run typecheck` sạch; **831/831** test (50 file); chi tiết field ở `MARKETING-COPY.md` §9.3a, target/proof bar ở §9.5 |
| 2026-12-02 | **Nghiên cứu 2 kênh marketing + viết sẵn ad**: đọc toàn bộ 6 post trong forum `3rd-party-tools` của server Idle Clans chính thức (không phải server Horde) — Sentinel 194 reply/7 reaction, Skilling Profit Calculator 49/18, Golem Tracker bot 40/6, Clan Tracker 9/3, Loadouts 0/1, Profit Radar mất bài gốc. Rút ra 5 quy luật: mở bằng vấn đề, đúng **một** ảnh chụp UI thật, nêu giới hạn ở cuối, dùng thread làm changelog, kết bằng câu hỏi. Viết sẵn post forum (`/price` `/graph` `/watch` `/digest`, 5 quyền, câu "unofficial" chỉ khi đăng trong server chính thức) và gói top.gg: tái dùng short **136/139**, 12 category, long description, 3 screenshot, không vote reward, không paid | `docs/MARKETING-COPY.md` §9.1–§9.4; `docs/DEFERRED.md` §4.7 (MK-B5 autoposter, MK-B6 post), G4 skip + G5 ✅; nguồn top.gg: add-bot guide, v1 schema, thông báo "no bump" của bot top.gg, trang auctions |
| 2026-12-02 | **Site publish (đóng MK-B2)** — merge `develop` → `production` để Pages dựng lại `site/**`. Đây là **publish, không phải release**: không đổi `src/`, nên không bump `1.8.5`, không tag, không announce; bước deploy trên host không chạy được từ phiên này (`ssh root@dee` → `Permission denied (publickey)`), và không có gì để deploy. Owner đồng thời **skip MK-B1 (avatar), MK-B3 (top.gg), MK-B4 (ảnh showcase)** | PR #218 merge `cced17d`; pages run `46895802602` success; live `https://letiendat1002.github.io/dee-idleclans-helper/` → footer `Built by HRDDee.`, FAQ `Who runs it?`, **0** chuỗi "not affiliated" trên index, privacy/terms vẫn còn câu pháp lý |
| 2026-12-02 | **Marketing: ledger đầy đủ 25 mục** — audit các surface hiện có (App Directory live, top.gg chưa có, site chưa release bản mới, README 0 ảnh, không có phép đo) và ghi thành 4 nhóm: **4 blocker** (avatar placeholder, site chưa live, top.gg chưa tồn tại, ảnh showcase cũ), **6 gap** (không đo được install, copy portal lệch `MARKETING-COPY` §3, README không ảnh, invite chưa test server sạch, chưa xác nhận bot trong Horde, không demo động), **4 debt** (bảng §8 lỗi thời, invite hard-code 5 chỗ, hai tên song song, `og.png` cũ), **6 câu hỏi** (thị trường, định vị, kênh content, ngân sách, đếm guild, tên listing) + 5 việc verify rẻ | `docs/DEFERRED.md` §4.1–§4.6; `docs/MARKETING-COPY.md` §8 cập nhật trạng thái row 1/5; track **T12** ở §1 |
| 2026-12-02 | **Bỏ disclaimer khỏi mặt tiền marketing**: owner thấy câu "Not affiliated with Idle Clans or Discord" mở đầu mọi trang là tiêu cực. PR #213 đảo thứ tự + nêu đúng pháp nhân (Isam Games); PR #214 gỡ hẳn khỏi site: footer còn **`Built by HRDDee.`**, FAQ "Is it affiliated…" → **"Who runs it?"** với câu trả lời tích cực (dev cá nhân, MIT, dự án cộng đồng miễn phí). Câu pháp lý chỉ còn trong `privacy.md` + `terms.md`, cách footer một click. Luật ghi `docs/UI-DESIGN.md` | Jekyll build `jekyll/jekyll:4` xanh; `grep -c "not affiliated" _site/index.html` = **0**; privacy/terms vẫn còn câu đó; footer 390 px = 1 dòng, không tràn; 827/827 test; CI xanh; merge `53a135d` + `5dffd78` |
| 2026-12-02 | **Logo: dừng, giữ placeholder** — owner bác hai vòng (loupe/flax/plate vô nghĩa; 6 hướng market/game/idle quá basic) rồi chốt hướng **DeeIH block** (D là gáy, `IH` trên, `ee` dưới) và yêu cầu dừng. Chưa có mark chính thức: `site/assets/dih-icon.png` và avatar Discord vẫn là placeholder "DIH". Research + 2 vòng bị loại + 6 hướng ở `docs/LOGO.md`; bản DeeIH (4 biến thể, size ladder, mock) ở `.impeccable/logo/v4/` (local, gitignored) | `docs/LOGO.md`, `.impeccable/logo/v4/{marks4.py,brand4.png,review4.html}`; không commit asset nào |
| 2026-12-02 | **Avatar: chốt luật nghĩa, research kinh tế Idle Clans, loại hai vòng thiết kế**: owner bác 3 finalist (loupe/flax/plate) vì "không liên quan gì tới Market, Game, Idle Clans", nên luật thành **D10** — mark phải gọi tên được một vật trong thế giới sản phẩm ở 96 px (market / game / idle), monogram và ornament vô nghĩa bị loại. Research từ nguồn chính thức: tiền tệ là **gold**, giá luôn viết "gold 128"; market là **Player Market** với buy offer + sell offer (order book, spread, 1% thuế người bán, 3 slot); volume 24h dẫn đầu **Coal ore 14.38m**, Titanium ore 2.88m, Steel arrow 2.37m, Titanium bar 1.43m, Magical log 1.36m (624 item, 40.58m unit); flax là họ hàng thật (Cursed 819.9k, Magical 110.1k, essence 26.5k); skill nuôi market: Mining, Foraging, Fishing, Woodcutting, Smithing; "idle" là cơ chế (token `Auto loadout`, `Auto raid — fully AFK, even offline`); game là pixel art. Vòng 1 (12 concept) đo và ghi lại **lỗi metric**: presence tính cả tile nên báo sai cream-on-cream, số thật chỉ plate đạt 0.35 trên nền tối, flax 0.12. Vòng 3 dựng 6 hướng có nghĩa — `clock` (gold + nhịp idle), `book` (hai bên offer + spread), `ore` (Coal ore + mũi giá), `pick` (Mining + gold), `hourglass` (offline thành gold), `banner` (clan + market) — **chưa render/đo** | `docs/LOGO.md` §1–§5; `docs/UI-DESIGN.md` §The mark; nguồn: `idleclans.com/market`, `idleclans.wiki/w/Player_market`, `/w/Gold`; soạn ở `/tmp/dih-logo-lab/v3/marks3.py` |
| 2026-12-02 | **Release `v1.8.4` — landing page public, `/help` trỏ site + nguồn, listing App Directory viết lại**: PR #207 (polish + copy + hai link `/help`) → PR #208 (bump 1.8.4, CHANGELOG, package-lock) → PR #209 (`develop`→`production`, merge `fb13eb4`) → deploy `dee` **lần đầu thành công** (`.deployed-sha` = `fb13eb48`, 4/4 healthy, `Logged in as … #7997`, 0 ERROR) → tag `v1.8.4` (`version guard` + `release notify` success) → Pages build `production` xanh: `https://letiendat1002.github.io/dee-idleclans-helper/` **200** với nội dung mới (Cursed flax, `og:image:alt`, tape clock 04:26/04:28, privacy/terms/og 200) → merge-back PR #210 (`8231595`). Listing: Summary dẫn **Idle Clans market intel**, Expanded Description **1.168 ký tự** (What it answers: `/price`, `/graph`, `/watch`, `/digest`; câu snapshot 2 phút; read-only/free/MIT; bốn link Add to your server · Commands and FAQ · Community server · Source on GitHub), Links Website · GitHub · Community server, discovery vẫn **"You're already in!"** | `gh pr checks` xanh cả 4 PR; `check` (lockfile) fail một lần rồi xanh; public directory 200 đọc lại đúng copy + link; Lighthouse 100/100/100 đo ở PR #207 |
| 2026-12-02 | **Polish landing page + đồng bộ copy marketing trước phase Marketing**: tab specimen có dấu chọn rõ (thanh indigo inset + nền đậm hơn), panel xếp grid cùng ô nên sheet không còn nhảy ~58 px khi đổi tab, đồng hồ tape khớp snapshot 04:28 (04:26 / 04:28 / 04:30, trước đó "this answer" là 04:26), tên app trong mock Discord về một dòng có ellipsis ở 390/320, bỏ `loading="lazy"` trên icon đã cache (hết issue CLS), hero quote thành `role="group"`, thêm `og:image:alt` + `twitter:image:alt`. Copy: danh sách quyền thống nhất 5 quyền (View Channel, Send Messages, Embed Links, Attach Files, Use Application Commands) ở site/README/GUIDE/MARKETING-COPY; sửa invite cũ `2147502080` trong long-description top.gg (thiếu `ATTACH_FILES` nên `/graph` hỏng khi mời bằng link đó) thành `2147535872`; GUIDE lên **9 commands, v1.8.3** và thêm dòng `/insight preview`; `privacy.md` "Last updated" 2026-12-01; README + `PRODUCT.md` bỏ claim "materials cost" (không còn surface nào kể từ khi bỏ `/buy-or-craft`) | Jekyll build `jekyll/jekyll:4` xanh; Lighthouse **100** a11y/best-practices/SEO cả desktop lẫn mobile cho `index` và `privacy`; 0 console message; ảnh 1440/768/390/320 + no-JS (4 panel xếp dọc, không chồng); detector chỉ còn advisory `nested-cards` (mock Discord trong sheet là chủ ý). `/help` Links giờ có **`Website · commands and FAQ`** + **`Source on GitHub`** (nhãn nêu đích đến thay vì badge "open source"), và test giữ cả hai |
| 2026-12-03 | **Metrics Phase 0 — báo cáo tuần đọc DB, gửi Telegram** — 10 câu hỏi, 5 có số ngay (pipeline giá, usage 7 ngày, guild count); 5 để Phase 1 khi ≥ 30 guilds (2 bảng per-guild + Grafana tự host, không SaaS). `scripts/metrics-report.sh` chỉ SELECT, một tin Telegram, `PRINT=1` để in; test 12 case; timer thứ Hai 08:00 ICT (`Persistent=true`). Privacy thêm hàng aggregate theo ngày, bỏ câu "No analytics" tuyệt đối. Sửa luôn claim sai "top.gg is told about" trong migration 021. Chưa cài timer vì chưa deploy v1.9.0 | PR #227 merge `1894264`, PR #228 merge `b797188`; `metrics-report: 12 cases, 0 failed`, shellcheck + scan-secrets clean; chạy thật trên host: 451k snapshots/24h, 630 item, 24/24 giờ, vault 30, insight 6, guilds 3; gửi Telegram exit 0; ledger `tasks/metrics/` (private) |
| 2026-12-03 | **Release `v1.9.0` — backup không còn câm, và metrics lần đầu có số** — 24 commit thay đổi (46 kể cả merge) từ `v1.8.4`: retention off-site 3 ngày thay 30, `Restart=no` + alert riêng khi upload fail (sự cố 292 dump câm 02→03/12), `bot_daily` (migration 021), báo cáo tuần Telegram + timer, privacy hàng aggregate | PR #230 (bump) + #231 (release) merge `5cb61b2`; tag `v1.9.0` → `5cb61b2`; deploy 2026-12-03T09:41:39Z image `sha-5cb61b26`, 4/4 healthy, restarts 0, 0 error/30m, snapshot 34 s, 9 lệnh đăng ký; `bot_daily` = 1 guild/0 lệnh; metrics timer `Result=success`, next 2026-12-07 01:00 UTC; merge-back #232 → `88a8cf6`; backup 10:00 UTC dưới code mới `uploaded` + `healthcheck pinged`, remote còn **2 bản daily** (retention 3, bản 12-01 đã prune) |
| 2026-12-03 | **Release `v1.9.1` — vá `ws` HIGH (pong memory DoS)** — Dependabot báo `ws` 8.22.2 qua `discord.js → @discordjs/ws`; `npm audit fix` đưa 8.23.1 trong range `^8` của parent (không cần `overrides`, chỉ lockfile) | PR #235 (fix) + #236 (release) merge `1d72b14`; tag `v1.9.1` → `1d72b14`; deploy 2026-12-03T10:28:43Z image `sha-1d72b14b`, `ws` 8.23.1 trong container, 4/4 healthy, restarts 0, 0 error, snapshot 44 s, `npm audit` 0; merge-back #237 → `9dab623`; métrics timer vẫn enabled, next 2026-12-07 01:00 UTC |
| 2026-12-01 | **Áp dụng advice của audit run-1 — docs khớp dữ liệu lưu, bốn lỗi biên đóng**: `GUIDE` §5 nêu đúng vault lưu tên nhân vật, item, số lượng (14 ngày) và "usernames" là Discord username; `site/privacy.md` thêm `insight_channels`, `insight_deliveries` (72h), `alert_cooldowns`, tả backup đúng script (hourly gzip, 7 bản local, 30 ngày remote, archive tháng, không claim mã hoá) thay câu "nightly and encrypted", thêm `/insight remove` vào danh sách xoá; autocomplete có budget 120/phút/user ngay tại dispatch trong `src/index.ts` nên phủ mọi command (bị chặn trả danh sách rỗng); `InsightStore.expire()` chạy trước guard không-subscriber; `DigestSettings.removeChannel` xoá `guild_settings` + `alert_cooldowns` khi channel cuối bị bỏ; `postToChannel` từ chối member thiếu Send Messages | PR #186 (merge `4ae1a2d`), 820/820 test, typecheck/lint/prettier 0, CI `check`+`scan`+CodeQL+GitGuardian xanh; audit run-1 để lại 16 record (3 confirmed / 8 needs_validation / 5 rejected) trong `run-1/` của notes repo |
| 2026-12-02 | **Landing page dựng lại thành "assay desk"** — mỗi câu trả lời là một tờ chứng từ có dấu: nền bàn tối, giấy kem, mực indigo, dấu brass; Libre Bodoni + Public Sans self-host (woff2, swap), không framework/CDN, first view < 150 KB. Dữ liệu mẫu trên hero **lấy thật** từ prod (Cursed flax 128g, bid 121g, avg 1d 128g / 7d 136g / 30d 136g, 24h 120–140, −8,6%) kèm timestamp; bỏ serial giả. Trang legal dùng chung sheet; bảng lưu trữ của privacy xếp thành slip có nhãn ở 390px; nav 390 hiện đủ anchor. Build Jekyll kiểm bằng `jekyll/jekyll:4` trong Docker (xanh), ảnh 1440/390 đã soát. **Chưa live** — trang public chỉ đổi ở release kế tiếp (Pages build từ `production`, path `site/**`) | `site/index.html`, `site/assets/{site.css,site.js,fonts,og.png}`, `_layouts/default.html`; hướng + luật ghi ở `docs/UI-DESIGN.md` §The landing page |
| 2026-12-01 | **Release `v1.8.3` — chặn lỗi bot sống mà không có gateway session khi boot**: PATCH, không migration. PR #202 (bump 1.8.3 + CHANGELOG) → PR #203 (`develop`→`production`, merge `a788b67`) → deploy `dee` **thành công lần đầu** (`deployed a788b67c`, 4/4 healthy, image `sha-a788b67c`, `.deployed-sha` = `a788b67c`, schema `020`, snapshot trễ 44 s, `Logged in as … #7997`, 0 ERROR/WARN) → tag `v1.8.3` lightweight **push một lần** (`version guard` + `release notify` success) → merge-back PR #204 (`5878d8f`) | chỉ deploy + tag; không đổi hành vi nào ngoài đường login lúc boot |
| 2026-12-01 | **App Directory bật discoverability — app vào danh sách công khai của Discord**: portal `discovery/status` all-green (slash commands, verified, 2FA owner, community support server `HORDE [Hordian]`, summary + expanded description + tag + locale, install URL, ToS + Privacy links), owner bấm `Enable Discovery`; portal xác nhận `Your changes were saved!` + `You're already in!` và nút đổi thành `Disable Discovery`. Kiểm lại ngay: `discord.com/discovery/applications/1569644838012325968` trả **200** (trước đó 401) với `<title>Dee IdleClans Helper | Discord App Directory</title>` và summary đúng | không cần code; portal báo tối đa 24 h để lan ra mọi discovery surface |
| 2026-12-01 | **Mất điện thật trên host — reboot-test D11 tự xảy ra, và lộ một lỗi boot**: cúp điện, host boot 14:53:24Z, Docker lên, 4/4 container healthy lúc 14:54:06 (**~41 s**), Postgres crash recovery xong (`database system is ready to accept connections`), dữ liệu nguyên: 5 179 202 snapshot / 10 077 `price_daily` / 1 009 item / schema `020`, `.deployed-sha` vẫn `22acfbc`; gap dữ liệu thực tế **3 phút 54 s** (14:50:11 → 14:54:05); timer backup/drill/watchdog + `tg-listen` active, `systemctl --failed` rỗng, dump 14:00 (71 MB) có trước khi mất điện. **Lỗi lộ ra:** bot login lúc 14:54:11 fail `EAI_AGAIN discord.com` (DNS chưa sẵn sàng), không retry ⇒ process sống nhưng **không có gateway session 6 phút**, healthcheck (heartbeat event-loop) vẫn báo healthy nên watchdog không restart; sửa: restart tay 15:00 bot online lại, và `loginWithRetry` (5 lần, 5/10/15/20 s, hết thì `exit(1)` để `unless-stopped` thử lại) | PR #198 (merge `29b00d9`), 827/827 test, coverage 89,49/79,15/91,18/90,74; fix **chưa release** nên prod vẫn là `v1.8.2` |
| 2026-12-01 | **Release `v1.8.2` — perf + audit fixes + README lên production**: PR #194 (bump 1.8.2, lockfile, ledger #193) → `develop` `f22de53`, PR #195 `develop`→`production` merge `22acfbc`; deploy lần 1 **fail** ở `npm ci` trong build với `ERR_SSL_CIPHER_OPERATION_FAILED` (TLS transient, không phải code) ⇒ `rollback` chạy **thật** lần đầu: stack ở lại `98fae8e`, `.deployed-sha` không đổi, notice `Deploy failed` có trong `dih-updates`; retry cùng commit **pass** (schema + Discord smoke + health gate), `.deployed-sha`=`22acfbc`, image `sha-22acfbce`, 4/4 healthy, log `Logged in as … #7997` + `boot identity {"applicationId":"1569644838012325968","database":"postgres/idleclans"}`, version `1.8.2`; tag `v1.8.2` push một lần ⇒ `version guard` + `release notify` xanh, `pages` build lại từ `production` nên site + README công khai là bản mới; drill rollback sau deploy (`ROLLBACK_DRILL=1`, cùng sha) rc=0, `.deployed-sha` không đổi, `up -d` no-op vì image trùng (0 restart), không post notice; merge-back #196 `94eb552` |
| 2026-12-01 | **Rollback drill an toàn + boot identity cho D5**: `deploy.sh` nhận `ROLLBACK_DRILL=1`, chỉ chạy khi `origin/production` bằng đúng `.deployed-sha` nên `build_at` + `compose up -d --wait` chạy thật mà version không đổi; `notify_failure`/`notify_status` bị chặn trong drill, `rollback` nhận exit code nên drill trả 0; thêm 2 case vào `deploy.failure.test.sh` (drill chạy + drill từ chối khi branch đã đi). `src/index.ts` log `boot identity` (application id + `DATABASE_URL` host/db) sau login để lệch `.env` giữa 3 bản hiện ngay trong `docker logs`. Verify App Directory: app đã listed (`/discovery/applications/1569644838012325968` render đủ Add App, 5 lệnh, category Games, ToS/Privacy) — còn thiếu short description và Support Server link (field portal của owner) | PR #193 (merge `f2e522f`), 824/824 test, coverage 89,51/79,19/91,48/90,73, lint/prettier 0 |
| 2026-12-01 | **Bốn bước hiệu năng sau review đo đạc — đọc market một lần mỗi tick, rollup/prune có mốc, chart typed array**: `latestQuotes()` đọc đúng poll mới nhất (`WHERE captured_at = (SELECT MAX(captured_at) …)`) thay `DISTINCT ON` toàn bảng (4,85 s → 2,97 ms trên 3,6 M dòng); `MarketDigest` dựng `DigestMarket` (snapshotAt, eligible, signals) một lần trong `tick()` rồi chia cho mọi guild đến hạn, guild chỉ còn đọc cooldown + channel; `rollupCompleteDays` bỏ ngày đã có trong `price_daily` (`offset >= 2`, hôm qua luôn đọc lại), `pruneOlderThan` xoá theo lô 50 000 (`ctid IN … LIMIT`) thay một lệnh 13 M dòng; `renderHistoryPng` ghi 1 word/pixel qua `Uint32Array` + `wordOf` endian-safe, downsample bỏ trung bình 4 mẫu khi cả khối cùng màu (32 ms → 18 ms, ảnh không đổi) | PR #190 (merge `e5822ad`), 824/824 test, typecheck/lint/prettier 0, CI `check`+`scan`+CodeQL+GitGuardian xanh; `cache` PNG theo `(item, range)` cố ý bỏ — `CacheService` chỉ JSON, ~55 KB base64 cho ~8 ms render; đo lại trên prod qua SSH (`docker exec … psql`, SELECT only): 5,08 M dòng / 786 MB (≈11 ngày, trần 30 ngày ~13,6 M), câu `DISTINCT ON` cũ 963 ms → câu mới 2,98 ms, `idx_snapshots_item_time` đỡ câu cũ nên 7 ngày log không có timeout/`digest failed` — rủi ro digest timeout không xảy ra trên prod hiện tại |
| 2026-12-01 | **README thành mặt tiền: hero icon, nút invite, hàng badge, bảng lệnh**: icon crop từ app card (`docs/assets/dih-icon.png`, 100px, bo góc), `Add to Discord` + `Website` (for-the-badge), badge tests/release/Node ≥22/MIT, bảng lệnh đổi sang "câu hỏi nó trả lời", thêm Installing/Self-hosting/Contributing/Support/License; bỏ header nội bộ "Who reads this / Neighbours" khỏi file công khai; repo homepage set `https://letiendat1002.github.io/dee-idleclans-helper/` | PR #187 (`16cbc6c`), PR #188 (`ee7f428`); render qua GitHub Markdown API, 6/6 badge 200 SVG (release `v1.8.1`, tests `passing`), mọi link tương đối tồn tại; trang công khai vẫn là bản cũ vì default branch `production` |
| 2026-11-29 | **T11b Market Insights redesign — duyệt design, chưa code**: card hiện tại chết vì sàn 1 000 unit không gặp spell khô 24h nào (dev: 295 item đạt sàn, **0** khô; 21 item khô có ≤101 unit/7 ngày); card còn claim `items that actually trade` cho filter **listed depth**, và câu "silence" sai ở 4/5 nguyên nhân im. Chốt: giữ `/insight`, mở thành book-state card (event sell/buy depth so baseline 6 ngày + sell orders returning + dry state, in hai phía, rank surprise, tối đa 3), thêm `/insight preview`, không xoá subscription âm thầm; Level 3 hoãn, fallback Level 2 nếu replay fail | Đo dev 2026-11-29, 130 115 giờ `book_hourly`, 676 item tradeable: 45/79 item tăng/giảm gấp đôi sell depth, 30/63 item tăng/giảm gấp đôi buy depth (Meat burger buy 18 178 393 unit vs median 61 198; Cabbage 3 440 834 vs 205 104). Review Impeccable: 25/40 heuristic, 5 issue P0–P2 (claim sai, silence, một phía book, pending count, doc/code drift). Hợp đồng + plan: `docs/MARKET-INSIGHTS.md`; D30 cập nhật |
| 2026-11-29 | production merge `21b697e` (PR #144), tag `v1.7.2`, deploy host `dee` image `sha-21b697ee`: 4/4 healthy, restarts 0, 0 error, snapshot 31s, schema gate 016; **lần deploy đầu fail và rollback** (lý do không giữ — deploy tay không tee; checklist §5 nay dùng `tee -a deploy.log`), lần hai `deployed 21b697ee`; 533 test, 39 file |
| 2026-11-27 | **Đóng D22: không ship trade side**: đo 150 item thanh khoản nhất bằng trade history 7 ngày (bucket 6h, API công khai, không ghi DB) — volume spike 34,4 firings/ngày với 45% còn bận ở bucket kế; price move 23,1 firings/ngày với 66% giữ ≥ nửa move sau 6h; cả hai dưới ngưỡng 90% | 101/120 item có firing ⇒ nhiễu. Không thêm code, không migration `016`. Chi tiết + cách tái lập: `docs/DEFERRED.md` D22 |
| 2026-11-28 | **Release v1.7.1** — `/vault add` kiểm tên clan với game, `/watch` hỏi direction bằng choice + card 2 nút, insight giao theo channel (`016_insight_deliveries.sql`, G11 đóng, G12 ghi lại), quét copy toàn bộ command: 531 test, coverage 87,4% dòng | production merge `a69401e` (PR #133), tag `v1.7.1`, deploy host `dee` image `sha-a69401ee`: 4/4 healthy, restarts 0, 0 error/30m, snapshot 114s, 9 command, schema gate 016, backup 51M + healthcheck pinged, `version guard` + `release notify` success |
| 2026-11-27 | **Release v1.7.0 — Market Insights**: `/insight add|list|interval|remove` + job 5 phút post card "off the board" khi sell side trống ≥24h (calibration gate 8 ngày prod: 29,88 firings/ngày, 0,88 accepted/ngày); migration `015` thêm `insight_channels`, `insights`, `book_hourly` (rollup từ `price_snapshots`); ACK trước mọi I/O ở `/price`, `/graph`, `/unwatch`, `/watchlist`, `/digest`, `/vault` + nút share (D23 đóng, `/watch` là ngoại lệ có lý do: modal không mở được sau defer); log `insight posted` | bump `1.7.0` (package/lock/CHANGELOG), PR release `develop → production`, deploy tay trên `/opt`, tag `v1.7.0`, merge-back; gate cuối là smoke card + `/insight add` trên prod do owner bấm; PR #114/#115, merge `b212b2e`, deploy `b212b2e5` 14:04Z, tag `v1.7.0`, merge-back #116 → `f57a63f`; 4/4 healthy, `restarts=0`, 0 error/30m, snapshot 87 s, **9 command** (có `/insight`), smoke card prod `1575875872609804350` xoá `204`; `/insight add` chạy trên prod qua browser 14:20:51Z (guild `1150269874514440294`, channel `1575767451520475136`, interval 240), card thật đầu tiên `1575879924399472812` lúc 14:24:12Z với **3 stanza** (Elite hammer 500,000g · Superior Brush 5,000,000g · Superior club 250,000g) |
| 2026-11-28 | **Quét debt trước release: 44 cast `as` biến mất, `/help` nói giờ catalogue, ledger bớt sai**: mọi `query<Row>` ở biên Postgres giờ tự type dòng (44 chỗ `as { rows, rowCount }` bị xoá, `src/ui/share.ts:87` giữ nguyên vì không phải biên query) — `tsc`/oxlint/510 test xanh; `ItemCatalogue.lastSyncedAt` đặt ở cả hai nhánh sync và `/help` in `catalogue HH:MM UTC`, im lặng trước lần sync đầu (D11 đóng); `AGENTS.md` không hề lặp `CONVENTIONS.md` — chỗ lặp thật là `CONVENTIONS.md` §9 ↔ `DEFERRED.md`, §9 gộp còn 2 ràng buộc release (D6 ghi lại); G7 sửa lại: `deploy.sh` **đã có** `scripts/deploy.failure.test.sh` chạy trong CI, chỉ `backup-db.sh` là chưa; G6 (nhãn graphify) bỏ khỏi track vì ngoài scope. `VaultLog.rollup` giữ aggregate bằng TS kèm số đo 2026-11-28: 49 dòng / 9 KB, tier nằm trong text nên SQL `GROUP BY` cần migration mà không mua gì |
| 2026-11-28 | **`v1.7.1`: nút Watch trên `/price`, vàng không còn `x`, insight bỏ item mỏng**: nút **Watch price** mở form `/watch` đã điền item + giá bán hiện tại (`price:watch:<id>`, không defer vì modal không mở được sau defer — đúng luật D23); vault in `**6,969,696 Gold**` thay cho `6,969,696x Gold` (so tên không phân biệt hoa thường, item vẫn giữ `Nx`); feed `/insight` bỏ item có `sum(book_hourly.ask_volume)` 7 ngày < **20** — replay 8 ngày production: 1,38 → **0,63** accepted/ngày, persistence 94% → **92%**, vẫn qua gate 90% (D24 đóng) |
| 2026-11-28 | **Card insight nói sự thật người đọc cần, không nói tên state trong DB**: headline `No sell orders for 3 days · Elite hammer` (từ `body.hours`) thay cho `Off the board since …`; dòng 2 là lần bán cuối đầy đủ — giá, số unit, giờ UTC (`last sell order 500,000g · 64 units · 23 Nov, 22:00 UTC`), nên `detectDrySellSide` lưu thêm `lastOfferVolume` của đúng giờ có offer; một dòng `-#` phạm vi nói card là gì và cadence (`Items with no sell orders for 24 hours or more · ranked by market volume · at most every 4 hours`); footer chỉ còn provenance. `/insight add` bỏ "book states" và câu "create one first", `/insight list` hiện số finding đang chờ (`queuedCount()`, trước đó unused) | PR #121 (merge `b1416aa`); đã render thật trên dev stack (`#todo`, message `1576099760538918983`, đã xoá `204`) và đối chiếu 505/505 test, typecheck 0, lint 0, `scan` xanh; gate D22/D24 ghi lại: không lọc thanh khoản vì card thật toàn item có giao dịch |
| 2026-11-28 | **`/vault add` kiểm tên clan với game trước khi subscribe**: game so đúng chữ hoa và trả 404 cho tên lạ, nên một lần gõ sai trước đây thành subscription 404 mỗi 5 phút và không bao giờ post; giờ kiểm bằng `getClanLogs(clan, 1)` — log rỗng thì từ chối và nói tên phải khớp chữ hoa, game không gọi được thì vẫn subscribe kèm cảnh báo chưa kiểm | PR #131 (merge `c1781f6`) |
| 2026-11-28 | **`/watch` hỏi direction bằng choice, card có 2 nút, và quét copy toàn bộ command**: direction là tập đóng nên thành option (`falls below`/`rises above`), form chỉ còn ngưỡng; card `/price` thành `Watch below` + `Watch above`; sweep 30 file cho cùng một kiểu ngày `28 Nov, 14:24 UTC`, empty state muted, picker chỉ text/announcement, và formatter dùng chung trong `src/ui/theme.ts` | PR #131 (merge `c1781f6`) |
| 2026-11-28 | **Insight giao theo channel — G11 đóng**: queue cũ claim một lần và đọc subscription cũ trước, nên server lâu năm lấy hết finding; migration `016_insight_deliveries.sql` ghi delivery theo channel **sau** post thành công, `expire` giữ row `sent` đủ 72h cooldown, `/insight list` đếm `N findings waiting` của chính channel. Đo Postgres 16 rời chạy code thật: A và B cùng nhận 3, A lần hai 0; G12 ghi lại finding có thể cũ ≤24h (giữ burst khi add muộn) | PR #131 (merge `c1781f6`) |
| 2026-11-27 | **Full luồng Market Insight trên scheduler thật (graceful, không đụng dev/prod)**: copy dev DB bằng `pg_dump` (dev chỉ SELECT) sang Postgres scratch + Redis scratch, seed 26 giờ `book_hourly` liền mạch cho một item (25 giờ `ask_volume = 0`, 1 giờ còn offer), chạy chính image dev với token dev trỏ vào scratch. Tick đầu tiên: `insights queued {queued:1}` → `insight posted {channelId, posted:1, ids:["1"]}`; row `sent` + `sent_at` + `channel_id`; card đúng nội dung ("Nettle · last sell price 1,250g", "Had sell orders until 26 Nov, 12:00 UTC"). Message test xoá `204`, scratch xoá hết, dev bot chạy lại healthy | `develop` = `dccaab1`; chứng minh produce → claim → post → markSent chạy trong cùng process, không phải ghép từng mảnh test |
| 2026-11-27 | **Mọi command ACK trước I/O (D23 đóng) + log mỗi lần insight post**: `deferReply`/`deferUpdate` lên trước `rateLimiter.check` ở `/price`, `/graph`, `/unwatch`, `/watchlist`, `/digest`, `/vault` và nút share; range menu báo từ chối bằng follow-up nên không thay chart bằng lỗi; `/watch` giữ nguyên vì modal không mở được sau defer; `publish()` log `insight posted {channelId, posted, ids}` để phân biệt "không có finding" với "post hỏng" | PR #110 (`cc9c1f3`), PR #111; test từng command pin thứ tự (defer được gọi kể cả khi limiter từ chối); 502/502 test, typecheck 0, lint 0, CI xanh |
| 2026-11-27 | **Chứng minh thật cho Market Insights: DB trắng, SQL queue, post thật**: migrate đủ 15 file trên Postgres 16 trắng (014 + `015` apply sạch); harness chạy 11 nhánh SQL thật — partial unique `insights_pending` (rescan không nhân bản), `claim` mark `sent` trước post (lần hai trả 0), cooldown 72h, expire 24h; dựng embed thật và gửi vào `#todo` của server test bằng token dev, `flags: 4096`, DOM hiện card; avatar bot dev set giống production (emoji + avatar là hai khác biệt config còn lại) | **11/11 PASS**; message `1575823029806833748`, card thử đầu (chưa có avatar) xoá `204`; chuỗi dry liền mạch trên dev hiện **9h** (01:00Z → 09:00Z) nên post từ dữ liệu thật chờ ~15h collector không restart; scratch Postgres + harness đã xoá, cây sạch |
| 2026-11-27 | **DIH Dev vẽ giống production: emoji thuộc app đang chạy**: `ICONS` dựng token qua `iconToken()` + `ICONS_JSON` (name → id của app), mặc định giữ id production nên production không đổi; copy nguyên 9 emoji (`margin`, `wiki`, `up`, `down`, `alert`, `digest`, `warning`, `clock`, `vault`) từ app production sang app dev; `docs/ENVIRONMENTS.md` §3.1 ghi quy trình copy | PR #106 (merge `61a5bcd`); live DIH Dev: card `/insight add` có `img alt=":digest:"` với src id `1575806155525984343` (app dev) thay vì chữ `:digest:`; 502/502 test; CI `check`+`scan`+CodeQL+GitGuardian xanh |
| 2026-11-27 | **`/insight` ACK trước mọi I/O**: `deferReply` lên trước `rateLimiter.check`, limiter nằm trong try/catch sẵn có nên một lần từ chối vẫn trả lời trong cùng reply ephemeral; test pin thứ tự (defer đúng 1 lần kể cả khi limiter từ chối) | PR #107 (merge `b55df6d`); đo trước fix: interaction tạo `09:45:24.061Z`, callback tới Discord `09:45:27.450Z` = 3,39 s → `10062 Unknown interaction`, user thấy "The application did not respond"; sau fix card trả lời bình thường |
| 2026-11-27 | **T11 PR1 — `/insight` và book rollup lên `develop`, chưa release**: 3 detector (dry sell side, book flipped, pinned at edge), queue `insights` claim-trước-khi-post + cooldown 72h, `book_hourly` rollup từ `price_history`, `/insight add\|remove\|list\|interval` (rate cap 240 phút, floor 60), migration `015` | PR #102 (`2db9104` → `develop`), `check`+`scan`+CodeQL+GitGuardian xanh, 500/500 test; coverage 87,33 / 75,25 / 89,51 / 88,49 |
| 2026-11-27 | **Calibration gate loại 2/3 pattern**: replay 8 ngày production (638 item, 125 853 giờ) đo persistence +6h — dry 94% (0,88 accepted/ngày) pass, flip 81% và pinned 78% fail dù đã siết ngưỡng, thêm cửa sổ xác nhận 6h và đo lại đúng statistic của card. Dry nâng 12h → 24h; flip + pinned gỡ khỏi engine (D21); sửa `SELECT item_id` và impact tính theo cả window (item dry có 0 ask volume trong 24h, nếu tính 24h thì mọi finding score 0) | PR #103 (merge `82a3864`); gate log `npx tsx scripts/insight-replay.ts <export> --days 8`; 496/496 test; CI `check`+`scan`+CodeQL+GitGuardian xanh |
| 2026-11-26 | **Release `v1.6.0` — vault feed đọc như sổ cái, và mọi surface vẽ bằng icon của app**: post vault nhóm theo chiều (`In`/`Out`/`Moved`), mỗi dòng mang ngày giờ UTC và item in đậm, footer `clan log · last 14 days`; card mở bằng net-change từng tier (chỉ cộng delta đã ghi, không giả làm số dư); `/vault list` có stamp `last_post_at` (migration `014`, nullable nên hiện `never` tới post đầu) để phân biệt clan im với feed chết; `/vault recent` cap 30 với nhãn `Newest N entries`; `/vault remove` dùng chung card với `/vault add`; tick >30 entry chỉ mark phần đã đăng; error reply dùng icon app thay emoji Unicode; item có giá mà catalogue chưa có vẫn hiện và search escape `%`/`_`; bộ icon còn 9 token, guard thứ 8 chặn token không surface nào vẽ | PR #98 (bump), #99 → `production`, deploy `46f93b7d` 4/4 healthy bot `1.6.0`, tag `v1.6.0`, merge-back #100; 426/426 test |
| 2026-11-26 | **Track T11 Market Insights mở — design v4, chưa có code**: engine insight đọc thẳng DB (ingest → clean → detect → post), **0 HTTP call** lúc phân tích nên mọi số truy lại được bằng SQL; tách channel `idle-market-insight` + rename `idle-market` → `idle-market-watch`; cadence theo channel trong bảng mới `insight_channels` (digest cadence đang per guild, không dùng được cho 2 channel khác nhịp); pattern khai báo baseline + sample count, rank theo surprise (QuickInsights); seasonality gate 2 năm; copy theo `VOICE.md` (hai con số thay tỷ lệ, không tên cột, method ở footer) | Spec `docs/superpowers/specs/2026-11-26-market-insights-design.md` (**gitignored** — bản track nằm ở notes repo của maintainer, `tasks/market-insights/`); detector chạy thật trên production: dry sell side 1, off the board 2, book flipped 5+, pinned 2 (631 item/24h, 184 item có volume ≥100) |
| 2026-11-26 | **Release `v1.5.2` — mention cooldown 60 s → 10 s, và lần bị bỏ qua có log**: owner báo ping lần đầu có card, lần sau im. Không phải crash: cooldown tính theo user id **xuyên channel** và nhánh skip `return` không log. Dựng timeline từ API Discord: mention `17:50:41.003Z` → reply `17:50:41.662Z`; mention `17:51:01.372Z` (channel khác, cách 19.4 s) → không reply; mention `17:56:28Z` → reply | PR #83 `c9a7dd5` (hằng số + `logger.debug` + test pin mốc 10 s và kịch bản 20 s), #84 (bump), #85 → `production`, deploy `d082d349` 4/4 healthy bot `1.5.2`, tag `v1.5.2` (Release object tự tạo), merge-back #86 `309f38a`; 410/410 test |
| 2026-11-25 | **Release `v1.5.1` và hai đường ủng hộ**: `/help` trỏ Ko-fi (`ko-fi.com/letiendat1002`, thẻ/PayPal — người chơi không cần tài khoản GitHub), GitHub Sponsors ở README, mention card thêm `Source on GitHub`; footer `/help` hết `[Privacy](…)` literal (Discord vẽ footer là plain text) nên policy vào field `Links`; `FUNDING.yml` khai cả hai rail; B4 đóng | PR #78 `9efad14`, #79 `c2db959`, #80 → deploy `34315152` (4/4, schema `013`), tag `v1.5.1`, merge-back #81 `83b704a`, #82 `0f31f80`; `ko-fi.com/letiendat1002` trả 200, title `Support HRDDee`; 410/410 test |
| 2026-11-25 | **Release `v1.5.0` — deploy không còn chết im lặng, và lockfile không lệch manifest**: `deploy.sh` gom `build_at()` dùng chung cho deploy và rollback, `build_at "$target" || rollback "the build failed"` (trước đó build fail chỉ làm unit exit, không DM); harness `scripts/deploy.failure.test.sh` (build/health/schema, stub docker+curl+npm) chạy trong CI; `version-guard` thêm bước so `package-lock.json` với manifest | PR #76 `454d7b8`, #77 `55606f5`, #73 `50dc545`, #74 `948f219` → deploy `948f219e`; trước fix harness báo `FAIL build: the webhook never said 'the build failed'`, sau fix 3/3 ok; host có `build_at` ×3 + `the build failed` ×1 |
| 2026-11-24 | **Release `v1.2.0` — quyền command do Discord sở hữu**: handler `/digest` và `/vault` thôi tự kiểm `Manage Server` (một role được server cho phép không còn bị từ chối sau gate); `/help` trỏ `Server Settings > Integrations` thay vì nêu tên quyền; `ENVIRONMENTS.md` ghi bot production ở Horde | PR #36 `8eb0684` + #37 `f549828` → `c3e937a` trên `develop`; release PR #38 (bump 1.2.0) + #39 → merge `19f9fe7`, `deploy.sh` ghi `.deployed-sha=19f9fe7b`, tag `v1.2.0` = `19f9fe7` (version-guard `success`), merge-back #40 → `a6fba8a`; 399/399 test, typecheck 0, lint 0, scan clean; prod 4/4 healthy, `image=sha-19f9fe7b` restarts 0, 8 commands, snapshot cách 82 s, `/digest list` trên Horde trả lời ephemeral (0 channel) — lần bấm đầu fail `EAI_AGAIN discord.com` (DNS blip của host lúc 16:16Z), lần hai OK |
| 2026-11-24 | **Live-test đủ 8/8 command trên production, rồi bot rời mọi guild**: `/watch` arm → fired → DM delivered (`delivered=t`, `00:40:09Z`), `/unwatch` xoá row; `/digest` add (cap 1 kênh) / list / interval / remove + đăng digest thật 00:51, 01:52, 02:53; `/vault` add → list → remove (DB 1→0 row); `/help`, `/price`, `/graph 7d`, `/watchlist`, `@mention` | DB kiểm chéo từng bước trên `dee`; `DELETE /users/@me/guilds/<id>` trả 204 cho cả hai guild, `GET /users/@me/guilds` rỗng; DIH Dev giữ guild test (bảng digest/vault/watch không có cột bot nên 1 bot/guild là ràng buộc) |
| 2026-11-24 | **RPO backup 24h → 1h + cổng chất lượng**: `backup-db.sh` dump lại mỗi lượt (bỏ `SKIP_IF_PRESENT`/`FRESH`), watchdog 26h/30h → **3h/3h**, unit host bỏ env chết; `npm run lint` (oxlint, deny warnings) và coverage thresholds 84/71/85/85 vào CI; migration `011` drop `guild_settings.digest_channel_id` + `digest_enabled` | dump `idleclans-2026-11-24.sql.gz` viết lại `03:52:32Z` (trước `00:00:06Z`), log `uploaded to b2` + `healthcheck pinged`, watchdog im lặng; `schema_migrations` có 011, `guild_settings` còn 3 cột; 399/399 test, coverage 84.89/71.74/86.47/85.92 |
| 2026-11-24 | **Release `v1.0.3` và `v1.1.0`; `/digest interval` thành lưới 15 phút**: `hours` 0–24 + `minutes` 15/30/45 (bỏ `0 minutes` vì optional), reply nói "1 hour 45 minutes"; drill restore **máy trắng** từ B2; luật release viết vào `AGENTS.md` hard rule 4 + `CONVENTIONS.md` §8.3 + checklist §0 | `1d0f4daa` rồi `d40679d0` deployed, 4/4 healthy, `Registered 8 commands globally`, payload Discord có `hours` 25 choices / `minutes` 3; drill: tải 5 s, postgres 3 s, restore 9 s, 1 832 176 snapshot, migrate skip 11; `develop` = `47d1cd3` |
| 2026-11-23 | **Alert chứng minh được và không còn mù phía off-site; reboot tự phục hồi sau đăng nhập**: `watchdog.sh` tách hàm `send_alert` (cooldown 12h dùng chung), thêm check tuổi file mới nhất trên `RCLONE_REMOTE/daily` (30h, đọc qua `rclone lsjson` để khỏi lệch múi giờ); `docker-desktop.service` (user) được enable | DM thật tới owner lúc 14:26 (`stale-backup alert sent`), stamp cập nhật; 3 nhánh của check mới chạy đúng: healthy = im lặng, remote 7h > ngưỡng 1h = `OFF-SITE BACKUP STALE`, path rỗng = `OFF-SITE BACKUP EMPTY`; `systemctl --user restart docker-desktop.service` → 4/4 healthy sau 29 s; shellcheck 0 finding |
| 2026-11-23 | **TypeScript 7.0.2** (bản port native) thay 5.9.3, chỉ đổi `package.json`/lock | build TS7 chạy được và **0 file `.js` khác** so với build TS5 (so `diff -rq` trên 36 file); 24 `.d.ts` khác chỉ ở dấu nháy (`"` → `'`), `.map` khác; sau merge `develop`: typecheck + build OK, 398/398 test với TS 7.0.2 cài thật |
| 2026-11-23 | **Release `v1.0.0` đầu tiên, có tag và có merge-back; lớp quy trình được viết xuống**: `CONVENTIONS.md` §8 (branch `type/scope`, commit `type: subject`, merge commit, release 5 bước) + §12 ADR (4 deviation), task memory ngoài repo, `CONTRIBUTING.md`/`GITHUB-SETUP.md`/`AGENTS.md` theo cùng luật; CI thêm `shellcheck`, ruleset chặn tạo/di chuyển/xoá tag `v*`; `deploy.sh` thêm smoke `GET /users/@me`, `backup-db.sh` retry rclone, `scripts/restore-drill.sh` mới; volume mồ côi và nhánh Dependabot rác đã xoá | merge commit thật: PR #10 `7e6db38` (2 parent), #11, #12 `d853c69`, merge-back #14 `49a574a`; `production` = tag `v1.0.0` = `.deployed-sha` = `d853c69`; 4/4 healthy, app 1.0.0; drill PASS (1009 / 1 464 072 / 10); shellcheck 0 finding; CI xanh `check`+`scan`+`build`+`version-guard` |
| 2026-11-22 | **Deploy tự động đã bật nhưng chưa deploy gì**: `deploy.timer` enabled, checkout riêng ngoài workspace (clone độc lập, `.env` 600); `deploy.sh` thêm guard "nhánh không có application" và "thiếu .env" | Tick 20:51:59 ghi `nothing to deploy: production has no application at c457bf8c`, exit 0; không có dump mới (file backup cuối vẫn 07:07), không có `.deployed-sha`, stack prod vẫn Up 5 h với ảnh cũ; `bash -n` sạch. Lý do guard: `production` = initial commit nên bản `deploy.sh` cũ sẽ gọi `backup-db.sh` mỗi 5 phút (≈4,6 GB/ngày lên B2) rồi chết ở `npm ci` |
| 2026-11-22 | **Chart restyled theo reference ICT**: panel navy `#0B1622`, grid chấm indigo, legend lên trên và tên kèm đơn vị (`Sell price (g)` / `Day low–high (g)` / `On sale (units)`), `On sale` đổi từ cột mờ sang **đường nét đứt màu amber** trên trục phải, bỏ viền trục, ngày xoay 35° | Hai series một panel cần hai hue: đường `#CBD5E1` thử trước nằm quá gần đường indigo nên không phân biệt được ở 512 px. Live trên DIH Dev: 24h `snapshot 10:53 UTC · 24h, 269 snapshots` + 30d `Priced days: 7 of the last 30` đổi tại chỗ, ảnh `chart-2026-11-22-live-{24h,30d}-restyle.{webp,-discord.png}`; 458/458 test, typecheck 0 |
| 2026-11-22 | **Chart không vẽ mẫu ngoài thang ở mép nữa**: mẫu nằm hoàn toàn ngoài domain bị bỏ khỏi đường (đường đứt), mẫu chỉ lấn một phần vẫn vẽ và clamp; dot "giá mới nhất" biến mất khi chính nó ngoài thang. Card 30d tick đúng ngày có bar và giới hạn 5 nhãn nên không đè chữ | Chestnut log 24h trước fix: 93 mẫu dưới `100g` vẽ phẳng ở `100g` suốt 9 AM–1 PM; sau fix đường chỉ còn đoạn trong thang, caption giữ `scale cut at 100g — 93 below`. Pine log 30d: nhãn `Nov 12 / 15 / 17 / 21`, nhãn cuối trùng bar cuối; synthetic 30 ngày ra `Oct 24 … Nov 17`, không đè. 458/458 test, typecheck 0, 5 test mới fail khi revert code cũ (worktree `/tmp`) |
| 2026-11-22 | **Chart không còn cắt mất mức giá mới nhất**: nếu giá cuối lặp lại ≥2 lần liền nhau thì domain nới tới mức đó (một mẫu lạc vẫn bị cắt); test render bằng interaction giả trong container dev | 37 mẫu `20g` + last `20g` trước đây bị domain `24g` cắt, hình không thấy cú giảm trong khi card ghi `sell 20g`; sau fix domain `20–25g`, chú thích `scale cut at 24g — 34 below` biến mất, 24h PNG 70 520 B / 30d 64 747 B, 452/452 test, typecheck 0 |
| 2026-11-22 | **Stack dev chạy thật**: `dih-dev` project với 4 container riêng, DB `idleclans_dev` restore từ dump (1 238 533 snapshot / 3 778 daily / 1 009 items), bot `DIH Dev#5813` chỉ ở server test, 8 lệnh global, collector poll vào DB dev | `docker compose -p dih-dev ps` cả 4 healthy; `/users/@me/guilds` chỉ có guild test; guard: token prod/dev khác prefix, `env_file` chọn theo `ENV_FILE`; prod không bị restart |
| 2026-11-22 | **`/graph` vẽ như trang market của game, và có 1 năm**: series đổi từ snapshot của mình sang trade history của vendor (`history/{id}?period=1d|7d|30d|1y`), thêm range `1y` (1 điểm/tuần), ảnh 900×260 vẽ tại chỗ bằng encoder nội bộ — bỏ hẳn QuickChart | đo trên trang thật: 49/29/31/53 điểm khớp 1:1 với payload API; `traded 99 to 190` = min/max trade price, `+9.0%` = avg cuối/đầu; chart 1 năm của ta có 53 điểm, ảnh 4–6 KB; 398/398 test, typecheck 0 |
| 2026-11-22 | **Dev/prod tách bằng hai Discord application**: DIH Dev (`1573952148209795072`) mời vào DeeLY's test server với quyền 2147535872; DIH bị gỡ khỏi server đó; compose thêm `STACK_PREFIX` để hai stack cùng máy không chung container/network/volume | `/users/@me/guilds` của DIH chỉ còn Clint's Polygon Abilities; DIH Dev `joined_at` 2026-11-22T06:55:13Z; `docker compose config` với `STACK_PREFIX=dih-dev` ra `dih-dev-*` |
| 2026-11-22 | **Collector tách khỏi Discord bot** (D16 bước 1): `src/collector.ts` chạy cùng image, service `collector` riêng, advisory lock chống hai writer, migration serialize bằng lock, heartbeat riêng cho từng process | stop `bot` 150 s → `price_snapshots` 1 272 661 → 1 273 293 (**+632**, một poll vẫn chạy), cả hai container healthy, heartbeat bot 10 s / collector 36 s, 450/450 test, typecheck 0 |
| 2026-11-21 | Monetization decided: **free 100%, donations without perks**; Premium Apps ruled out | Discord payout is US/UK/EU only and any paid app feature must be sold through it, so a VN operator cannot comply → `LEGAL_DONATION_VN.md` §2. Tax: cash gifts are outside the taxable gift list (TT 111/2013 khoản 10 Điều 2; Luật TNCN 2025 Điều 3), business-income risk stays and the exemption threshold is 1 tỷ/năm from 01/01/2026 (NĐ 141/2026). Rails checked against vendor pages: Ko-fi+PayPal ✅, VietQR ✅, GitHub Sponsors ✅ (VN in the supported list), Patreon ⚠️ membership-shaped, Buy Me a Coffee ❌ (no VN in the payout list), Stripe direct ❌ (VN = cross-border payouts only). NĐ 93/2021 wording trap recorded (never call it "quyên góp/từ thiện") |
| 2026-11-21 | Repo prepared to go public under MIT | `package.json` declared **ISC** while `LICENSE` said MIT → fixed + author filled; README gained §License and carves out `docs/reference/idleclans-swagger.json` (Idle Clans' API doc, not ours); `.github/FUNDING.yml` adds the Sponsor button; full-history secret scan clean — no bot token, no B2/AWS key, no private key, no real IP/email, only the compose default `idleclans:idleclans`; `.env`, `.superpowers/`, `docs/superpowers/`, `graphify-out/` never tracked; no `pull_request_target` in either workflow; 440/440 |
| 2026-11-21 | Data-reliability pass: trade averages cached 5 min behind a 20/min budget and never throw; digest refuses a stale snapshot; a poll losing >20% of the items is rejected; the 24 h card prints its covered span; `/price` stamps the item's own row; renderer body capped at 4 MB and must be a PNG | in-container: miss 2 942 ms / hit 1 ms / TTL 300 / 21st `null` in 1 ms; SQL: 52 polls, 1.65 h, 609/609 short windows; 438 tests; 9 reverted guards failed the new tests on a `/tmp` copy |
| 2026-11-21 | Chart drawn in the house palette: one labelled axis, units on sale as bars behind the line, bottom legend, clip note as a smaller muted subtitle | 22 chartQuick tests, 3 rendered PNGs inspected |
| 2026-11-15 | T7 two-tier price history | `007_price_daily.sql`; startup rollup wrote **1 209 rows / 2 days**, `samples` matched the raw row count per item-day, a restart wrote **0** (idempotent); prune cutoff moved to 2026-10-16 (30 days) |
| 2026-11-15 | T5.1 atomic rate limit | live Redis probe, same 20 concurrent calls at a cap of 5: round-trip version **20/20 admitted**, Lua version **5/20** with `retryAfterMs` 59 999 |
| 2026-11-15 | T5.2 `safeReply` moved | `src/ui/reply.ts`; 9 commands and their 9 tests now mock the new module, `index.ts` no longer imported by any command |
| 2026-11-15 | T5.3 unhealthy recovery | `scripts/watchdog.sh` + `deploy/dee-idleclans-watchdog.timer`, quiet on a healthy stack (verified) |
| 2026-11-15 | T6 deploy pipeline | `scripts/deploy.sh` (idempotent no-op verified), `deploy/*.service|*.timer`, `.github/workflows/deploy.yml`, `DEPLOYMENT.md` §8 |
| 2026-11-15 | T8 upstream budget | documented in `ARCHITECTURE.md` §6: no command calls the market API at request time; autocomplete is local |
| 2026-11-16 | migration 009 bid backfill | `009_price_daily_bid_backfill.sql`, idempotent `UPDATE … FROM` over raw rows; 11-12/11-14/11-15 now hold 588/586/588 items with a bid (was 26/22/20), re-run wrote 0 rows |
| 2026-11-16 | off-host backup on B2 | rclone 1.76.0 → private `discord-bot-dih`, 04:00 cron with `RCLONE_REMOTE`; restore drill from the remote copies: `price_daily` 1 889 rows / 1 762 with bid, full dump 584 194 raw / 1 889 daily / 1 009 items, 0 errors |
| 2026-11-16 | stale-backup alert | `scripts/watchdog.sh` ages the newest dump (limit 26h) → WARN + DM, 12h rate limit; proven by a stale dir (DM sent) and a re-run (suppressed) |
| 2026-11-16 | design pass: product context and listing copy | `PRODUCT.md` written (`/impeccable init`, now in the `AGENTS.md` doc map); `MARKETING-COPY.md` flips OPEN → **DECIDED** with strings measured (short 133/200, tagline 44, portal 261/400); the old recommended tagline was replaced because its first clause is a three-part fragment list, which `VOICE.md` bans |
| 2026-11-16 | showcase link and `/help` identity | showcase button `Website` → `Community server` (`idleclans.wiki` is third-party); `/help` last field is now `Links` (invite, DeeCorp, italic `HRDDee` credit -- italic because `-#` does not render in field values); the showcase closing line stopped claiming "never stores your game data", which the database contradicts; 425/425 tests |
| 2026-11-17 | release path works without a runner | `deploy.yml` trigger `push` bỏ (0 runner → run treo pending), host có checkout `~/deploy/dee-idleclans-helper` + cron 5 phút gọi `deploy.sh` với guard `[ -x ]` cho tới release đầu, `.deployed-sha` seed sẵn; release checklist (private notes) viết đủ quy trình gồm rotate credential |
| 2026-11-17 | CI gate on develop | `.github/workflows/tests.yml` chạy `npm ci` + migrate + seed + typecheck + test trên hosted runner với Postgres/Redis service; lần đầu fail vì Node 20 thiếu `Map.groupBy` (vitest 4) → Dockerfile, `engines`, CI cùng lên Node 22; container chạy `v22.23.5`, 441 test |
| 2026-11-17 | debt pass (code) | migration `010_drop_v1_tables.sql` (5 bảng v1, đã chứng minh trống + không tham chiếu, áp cả hai DB); `as any` trong `ItemCatalogue.test.ts` → `vi.mocked`; wiki URL percent-encode + test; `/buy-or-craft` có `Post to channel` với modifiers trong custom id |
| 2026-11-17 | backup missed a day, schedule made sleep-proof | 04:00 cron never fired: the laptop was suspended (`journalctl` gap 03:30-04:30) and cron does not run a missed job, so `daily/` stopped at 11-16. Ran the script by hand (8.5 MB, uploaded) and moved the entry to hourly with `SKIP_IF_PRESENT=1`: the first tick of an awake day dumps, later ticks reuse it and still do the monthly archive and the 30-day remote purge; both paths verified (skip path uploaded nothing new, empty dir path wrote the dump) |
| 2026-11-17 | docs consolidated into the repo | the five unversioned files in the sibling `../docs/` (phase-zero plan, competitor research, three legal notes) moved to `docs/research/` and `docs/legal/` with origin/status headers; vendor API spec → `docs/reference/idleclans-swagger.json`, `marketing.png` → `docs/assets/`; the refs that pointed at the old paths fixed (`PRODUCT.md`, `OPERATIONS.md` §10, the v2 design spec, inside the moved files); outer `docs/`, `requirement/` and the stale `graphify-out/` removed; graph rebuilt **1115 nodes / 2336 edges / 78 communities** |
| 2026-11-17 | `/graph` drawn honestly | `src/ui/chart.ts` rewritten around a pure `chartPlan()`: domain = 5th–95th percentile above 100 snapshots, trimmed to ±25% of the median and snapped to quoted prices, so item 1 draws 76–84g (its 55 thin-book samples at 229g and one at 254g are counted: `Scale cut at 84g — 56 samples above`), while item 387 draws 12,000–15,000g with 143 samples disclosed; a polling hole longer than twice the median interval breaks the line (`No sell price 03:40–07:14 UTC`), and the daily card draws one low/high bar per UTC day with `Priced days: 4 of the last 7`; 455/455, render 16ms, PNG 480×110 |
| 2026-11-17 | chart controls and channel posts | `/graph item` carries a range select menu (in-place re-render, `attachments: []` replaces the PNG) and `Post to channel`; the button also ships on `/price` and is deliberately absent on a muted card and on `/buy-or-craft` (recomputing a craft result per click). Shared `src/ui/share.ts`, one bucket with the command, one post per user per card per minute on fake timers in tests; 436/436 |
| 2026-11-17 | community server named correctly | the URL is the **Horde** clan server (clan `DeeCorp`, rename pending), so `/help` says `Horde server` and nothing user-facing names the clan; `PRODUCT.md`, `MARKETING-COPY.md` §2/§6/§7, `UI-DESIGN.md` and `VOICE.md` (§Attribution exception for the Discord application description) updated |
| 2026-11-17 | graph doc layer refreshed | 918 nodes / 2033 edges / 54 communities, `built_at_commit` = HEAD, 0 dangling edges; the merge pitfalls (edges keyed by their own `source_file`, never re-cluster, labels dropped by `update`) recorded in `AGENTS.md` |
| 2026-11-18 | `/graph` renders through a real chart engine | the in-process encoder has no font engine, so the picture carried no tick, axis label or title; `src/ui/chartQuick.ts` now POSTs the same `chartPlan()` decisions to QuickChart (Chart.js 4) and posts a 760×300 PNG with a `Price (g)` axis, an `On sale` axis from `ask_volume`, hour/day ticks, a legend and an in-image `scale cut at …` subtitle. Free-tier limits shaped it: 220-point buckets keep the config far under QuickChart's 200,000-character cap, and `x.min/x.max` are pinned to the observations (Chart.js otherwise drops the tail when y clips). `priceChartPng` stays as the fallback: the renderer answers `{ png, reason }`, and a failure logs its status or error message before the card uses the local encoder (probe with a dead endpoint: `null` in 179 ms, PNG still attached). Measured: 45 KB, 350–1000 ms per render, egress OK from the container, 463/463 |
| 2026-11-21 | T10 live pass + data audit closed | 8/8 commands on real Discord, every observed string in `DISCORD-TESTING.md` §7; poll vs upstream `631/631` with zero mismatch on ask, bid and both volumes; `0` on 22 asks / 45 bids, 676 tradeable vs 631 quoted, `price_daily.samples` equal to the raw ask rows (255 875 and 157 224); both guards seen firing. Four findings: the daily card called a close `now` (**fixed**, now `close`), a never-traded item printed `trade avg 0g` (**fixed**, the window is omitted), a "double space" that was the `down` icon dropped by `innerText` (**not a bug**), `AGENTS.md` listing `/price-list` (**fixed**) |
| 2026-11-21 | Chart readable at the size Discord shows | type is sized for the 512 px a reader sees (17 px ticks and legend, 22 px title) instead of for the 760 px it is drawn at; the units-on-sale bars finally have the `On sale` axis they were missing (hidden scale drew bars against nothing); the fence carries `sell / buy / spread / low / high / change`, with `buy` and `spread` omitted when the book has no buy order. The buy order was drawn as a dashed line over the sell line first and dropped: one scale turns a 3% day into four pixels at a 23% spread, measured on a real render |
| 2026-11-21 | Marketing dropped the "Free" lead | `VOICE.md` §Claims now says price is not a claim; the showcase closes with `Every answer comes from the same 2-minute snapshot, so two players quoting a price in the same minute see the same number.`; ruling repeated in `MARKETING-COPY.md` §3 and `UI-DESIGN.md` |
| 2026-11-21 | Rate limits: one table, logged refusals | `LIMITS` in `RateLimiter.ts` replaced eight copies of `5` / `60_000`; call sites are `check(userId, 'price')`, typed `LimitName`. A refusal logs `[RATE] rate limited` with user, command and `retryAfterMs`, because the cap had no evidence behind it. Probe in the rebuilt container: five passes, the sixth refused, Redis key `ttl = 47 s` |
| 2026-11-21 | Image compiles its own dist | the Dockerfile was `COPY dist ./dist`, so `docker compose build` after a source edit shipped the **previous** build and still reported success — a probe ran the old cap (`max = 10`) and passed 6/6. Now a multi-stage build compiles in the image, `.dockerignore` keeps the context small, and the build was verified with a deliberately stale host `dist` |
| 2026-11-21 | `/buy-or-craft` removed on owner request | the command, `src/services/CraftAdvisor.ts` and both of their test files are gone; `/help`, the @mention showcase, the registration list and every current-state doc stopped naming it. The shipped invite now asks for `VIEW_CHANNEL` + `SEND_MESSAGES` + `EMBED_LINKS` + `ATTACH_FILES` + `USE_APPLICATION_COMMANDS` (`2147535872`): the old `2147502080` never had `ATTACH_FILES`, so `/graph` could not upload its PNG in a freshly invited server (and `MARKETING-COPY.md` had decoded the old bits wrongly). Boot now clears the stale guild-scoped command copy in every joined guild, not only the test guild, because a duplicate can shadow the global one; 414/414 |
| 2026-11-22 | Chart draws the days that exist; the vendor history endpoint classified | the axis was pinned to the requested window on 2026-11-21 and reverted within hours: thirty days of empty canvas read worse than `6 of the last 30 days priced`. Captions stay. `GET /PlayerMarket/items/prices/history/{id}?period=1y` reaches a year, but a bucket checked against our own row (23:00: vendor 57/68/63 vs `ask 68 · bid 57`) proves it summarises **trades**, so it may not backfill `price_daily`; parked as D14. Candles rejected: our `open` is a wake-up artifact and the vendor has no open/close. Knowledge in `docs/CHART.md`; 448/448 |
| 2026-11-15 | T3 digest/vault footers, README | footer `refreshed every 2 minutes`, vault footer keeps only the 14-day scope; README rewritten |
| 2026-11-15 | T2 diagrams | `docs/diagrams/{runtime,data-lifecycle,deploy}-html` pass `archify check`; the ASCII sketch stays in `ARCHITECTURE.md` §1 for terminal readers, with links beside it |

| 2026-11-15 | Deploy automation installed on this machine | `deploy/*.service` read `DEPLOY_DIR` from the unit's `EnvironmentFile`; `watchdog.timer` **enabled** (last run green, stack healthy), `deploy.timer` **disabled by design** (its default `DEPLOY_DIR` pointed at a deploy checkout that does not exist here, so it can never detach the dev tree); host steps in the private ops notes |
| 2026-11-15 | Dev-dependency audit closed | `vitest` + `@vitest/coverage-v8` raised 2.1.9 → 5.1.0 (the 10 advisories were all dev-only; `npm audit --omit=dev` was already 0). Two mocks used arrow implementations as constructors, which vitest 5 rejects — changed to `function`; 401 tests and coverage 87.65% green, `npm audit` now **0** |
| 2026-11-15 | `.github/workflows/deploy.yml` validated | `js-yaml` parses it: one job `deploy`, `runs-on: [self-hosted, linux, dee-idleclans]`, triggers `push` + `workflow_dispatch` |
| 2026-11-15 | Marketing skills adopted globally | `~/.agents/skills/{copywriting,copy-editing}` (MIT, licence kept at `~/.agents/skills/MARKETINGSKILLS-LICENSE`); the binding override is recorded in `docs/VOICE.md` ("Skills defer to this file") |

| 2026-11-15 | Deploy gate defect, found by the diagram pass | the bot tolerates a failed migration, so `up --wait` alone proved nothing; `deploy.sh` now compares the newest migration on disk with `schema_migrations` before recording the release, and a failed query falls through to the same mismatch path (`|| applied=""`) |

| 2026-11-15 | Marketing copy reopened and parked | surfaces, options with counts, top.gg evidence (7 real listings) and the rejected drafts recorded in `docs/MARKETING-COPY.md`; a pasted invite link was found missing `applications.commands`; the permission bits the bot itself ships are `2147502080`, and the earlier "embeds need EMBED_LINKS" claim was wrong (the bot sends embeds without it) |

| 2026-11-16 | Digest cadence became a preset list | `/digest interval` is 7 choices (15/30/60/180/360/720/1440) instead of a free integer; live payload confirmed, `min_value`/`max_value` gone. 425 tests. Commit `3a18991` |
| 2026-11-16 | Slash commands are global, and that is not why a server saw none | `registerCommands()` writes `PUT /applications/{id}/commands` and clears the guild copy; the live app had 9 global commands, 0 guild-scoped in either guild, the newest registered 17.8 h earlier, so propagation was ruled out. The guild that showed nothing was invited with `scope=bot`, which never grants `applications.commands` |
| 2026-11-16 | Price archive hardened (D6) | migration `008_price_daily_bid.sql`: ask columns nullable, `bid_open/close/low/high`, `bid_samples`; rollup aggregates each side with `FILTER (... > 0)` and inserts a row when **either** side exists; prune now deletes a raw row only when its UTC day is in `price_daily`. Measured on the first rollup after the change: **68 rows** that the old ask-only filter had dropped (26/22/20 bid-only items on 11-12/14/15). Gate proof: 630/233 433/180 580 raw rows of the three archived days are deletable, all 124 751 rows of the un-archived day 11-16 are protected |

**Deviation from the T7 plan, recorded deliberately:** `price_daily` has no `volume` and no
`mean`. `ask_volume` is order-book depth, and summing depth into a daily "volume" would print a
number that means nothing; `mean` was not requested by any reader. Both can be added later, but
the daily tier is append-only, so an added column only has values from its own migration date on.

## 6. Marketing copy and design

**Decided 2026-11-16** (owner). The strings in `docs/MARKETING-COPY.md` §3 are the ones to paste:
short description 133/200, tagline `Idle Clans prices, one snapshot, in Discord.` (44), portal
261/400, long description. The tagline changed from the earlier recommendation because its first
clause was a three-part fragment list, which `docs/VOICE.md` bans.

Owner-side state, 2026-11-17 (`MARKETING-COPY.md` §7): the Discord application is renamed
`Dee IdleClans Helper` with the Portal description and the five tags -- done. top.gg is **deferred**
until after the first PRD release and the bot is hosted in the Horde server. Still open: trimming
the Portal description (advice in §6 there), creating the bot category in the Horde server
(announcements, feedback), and retaking the showcase screenshot in a clean channel -- the current
capture has a raw OAuth URL and an admin "kick and re-invite" line in frame.

**Update 2026-12-26:** top.gg listing live (approved 2026-12-21); the post-release description and
10-command update is in `dee-idleclans-private/docs-private/MARKETING-COPY.md` §9.3d.

The server behind `https://discord.gg/fepAZKG2Ss` is the **Horde** clan server, not a bot support
server; the clan is `DeeCorp` today and due a rename, which is why no user-facing string names the
clan (`Community server` on the showcase, `Horde server` in `/help`).

Design decisions, the credit rule and what is deliberately not done: `docs/UI-DESIGN.md`
(§Interaction) and `docs/VOICE.md` (§Attribution). Product context: `PRODUCT.md`.

**Design work, built 2026-11-17:** the `range` select menu on `/graph item` (re-renders in place,
`attachments: []` so the old PNG is replaced) and `Post to channel` on `/graph item` and `/price`
(same card, muted `requested by @user` line, `SEND_MESSAGES` checked, one post per user per card per
minute). Shared code `src/ui/share.ts`; both controls spend the command's own 5-per-minute bucket.
The removed `/buy-or-craft` carried the button too (built 2026-11-17, dropped with the command on
2026-11-18): the modifiers and the player's input travelled in the custom id, so a click re-rendered
the same expectation instead of silently rebasing it.

The dev container still ran the image built before the `/help` and showcase copy changes: a push is
not a deploy. Verified with `npm run build && docker compose up -d --build bot`; the disk and the
container now carry the same strings.

**Capacity and data ceilings after the 2026-11-16 review:**

**Closed on 2026-11-16** (kept here so they are not re-opened as open items):

- ~~Bid history only from the next rollup onwards~~ → migration `009_price_daily_bid_backfill.sql`
  backfilled the three archived ask-only days from raw rows (588 / 586 / 588 items with a bid);
  `samples` matched the raw count per side and a re-run changed nothing.
- ~~The monthly dump sits on the same disk as the database~~ → both files are now copied to a
  private B2 bucket daily at 04:00, 30 days of dailies kept remotely, restore verified from the
  remote copies.

## 2026-11-23 — the host can now be noticed dead, and the backup is proven on a schedule

- A successful backup pings `HEALTHCHECK_URL`; the absence of pings is the one signal a dead host
  can still send, so an external checker covers what the watchdog structurally cannot.
- `dee-idleclans-drill.timer` restores the newest dump on the first of each month, stamps
  `$BACKUP_DIR/.last-drill`, and the watchdog DMs when the stamp is older than 45 days.
- Ops units read `/opt` instead of the dev tree (D28), so switching branches no longer changes the
  code that watches production.

Still open:

- Days the bot was down have no rows at all (2026-11-13 is one). The upstream serves no history
  endpoint to backfill from, so a gap is permanent by design.
- Intraday raw rows older than 30 days are gone. If a longer intraday window is ever needed the
  lever is `RETENTION_DAYS` 30 → 90 (~3× the raw tier), not an hourly downsampling tier: measured
  286 B/row and no reader for it.
