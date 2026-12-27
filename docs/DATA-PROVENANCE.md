# Data provenance — every figure the bot prints

Who reads this: an agent adding, changing or defending a number the bot prints — when: a figure has no traceable source, or an upstream field looks wrong.
Neighbours: [GAME-MECHANICS.md](GAME-MECHANICS.md) · [CHART.md](CHART.md) · [CONVENTIONS.md](CONVENTIONS.md) · [ARCHITECTURE.md](ARCHITECTURE.md).

The bot reports market facts. Every number must trace to a source; this file records that source
and when it was last checked. If a number is not in this table, the bot must not print it.

The T01 **Data** field names these sources explicitly: `Idle Clans public market API` for the live
quote, `Idle Clans trade history` for trade averages, and `Idle Clans trade summary` for `/trades`.

**Last live verification:** `2026-11-14T02:06:13Z` — `game-data` build **1.6800**,
`/Configuration/market-settings` → `sellTaxPercentage: 1`.

## 1. Market figures

| Figure | Source | Field | Verified | Observed at the check |
|---|---|---|---|---|
| Ask (what you pay) | `GET /PlayerMarket/items/prices/latest` | `lowestSellPrice` | live | 626 items returned |
| Bid (what you receive) | same | `highestBuyPrice` | live | 41 items at `0` (= no buy order) |
| Ask depth | same | `lowestPriceVolume` | live | 28 items at `lowestSellPrice: 0` (= no sell order) |
| Bid depth | same | `highestPriceVolume` | live | — |
| Top 10 offer levels (sell prices and buy orders) | `GET /PlayerMarket/items/prices/latest/comprehensive/{id}` | `lowestSellPricesWithVolume`, `highestBuyPricesWithVolume` | 2026-12-20, live | `{key: price, value: units}` rows; observed asks/bids 10/10, 10/8, 10/9, 7/7, 8/0; no vendor timestamp; fetched on demand for the Offer book card, cached 5 min under `dee:comprehensive:<id>`, stamped with our fetch time; listed depth, not trade; a malformed side fails the book closed |
| Sell tax | `GET /Configuration/market-settings` | `sellTaxPercentage` | live | `1` (percent, sell side, offers ≥ 100 gold) |
| 24h average ask / range | our own `price_snapshots.ask` | derived | **partial** | the window is 24 h *of rows we hold*; after an outage it is shorter (see audit finding 7). `/graph` now prints the covered span instead of calling a 1.7 h move a 24 h move; measured 2026-11-21: 52 polls / 1.65 h in the window, **609 of 609** quoted items under 20.4 h |
| Trade average 1d/7d/30d | `GET /PlayerMarket/items/prices/latest/comprehensive/{id}` | `averagePrice1Day`, `averagePrice7Days`, `averagePrice30Days`, `tradeVolume1Day` | 2026-12-20, live, cached 5 min | `dee:comprehensive:<id>`, TTL 300 s, behind a shared 20 calls/min budget that answers a missing snapshot rather than waiting; a failed call is a missing line, never a failed card |
| Units traded (per item, window) | `GET /PlayerMarket/items/prices/summary?period=1d\|7d\|30d\|1y` | `tradeVolume` | 2026-12-26, live | units that changed hands in the window, never listed depth; public for all four periods; 546/637/662/672 item entries; `/trades` shows the top 5 by it |
| Highest-priced single trade (per item) | same | `maxTradePrice` | 2026-12-26, live | the highest single trade price for that item in the window; no quantity; `/trades` sorts items by it, calls the list `Highest-priced single trades`, never says largest, and never treats it as a sell price |
| Latest trade window | same | `lastTradeTimestamp` | 2026-12-26, live | the start of the latest trade bucket; equals the latest non-empty history bucket for item 31 on 1d/7d/30d/1y; `/trades` says `Latest trade window`, not an exact fill time |
| Items traded / units traded | derived from the summary | count of `tradeVolume > 0`; sum of `tradeVolume` | derived | `546` items / `40.30m` units at the 1d probe; top lists one row per item; `prices[]`, `volumes[]` and every summary average stay excluded |
| Median of the window averages | `GET /PlayerMarket/items/prices/history/{id}?period=1d\|7d\|30d\|1y` | `averagePrice` per bucket | derived | the middle of the averages `/graph` draws, unweighted — **not** a median sale price: the vendor publishes only per-bucket aggregates, so no per-sale row exists to take a median of |
| Trade average | **never used** | `dailyAveragePrice` / averages inside `prices/summary` | rejected by design | not read anywhere in `src/`; only the three trade-only summary fields above are read |

| Figure (unused) | Source | Field | Verified | Note |
|---|---|---|---|---|
| Traded prices (daily/half-hour) | `GET /PlayerMarket/items/prices/history/{id}?period=1d\|7d\|30d\|1y` | `lowesSellPrice`, `highestSellPrice`, `averagePrice`, `tradeVolume` | 2026-11-21, live | **trades, not listings** — Pine log 23:00–23:30 UTC: vendor 57 / 68 / 63 against our `ask 68 · bid 57`; `averagePrice` tracks the printed `trade avg 1d`; `tradeVolume` is units traded, not `ask_volume`. Reaches back a year, but the bucket widens with the window (30 min / 6 h / 1 day / 1 week) and other `period` values answer 400. **`/graph` reads it**; it may still never backfill `price_daily` (D29), whose open/close/low/high are ask-based |

## 2. Catalogue figures

| Figure | Source | Verified | Observed |
|---|---|---|---|
| Items | `GET /Configuration/game-data` + `/Items/metadata` → `items` | live (build 1.6800) | **1009** |
| Craftable outputs | same, `ItemReward > 0`, `BaseTime > 0`, ≥1 cost | live | **189** |
| Tradeable | `/Items/metadata`.`tradeable` → `items.tradeable` | live | **676** |
| Craftable **and** tradeable (the autocomplete set) | join of the two above | live | **161** |
| Display name | `/Items/metadata`.`name` | live | contract: ≤100 chars, no duplicates (max 44) |
| Recipe costs | `game-data.Tasks.*.Items[].Costs[].{Item,Amount}` | live | potion 410 = 135×15, 274×10, 2×2 |
| Level requirement | `game-data…LevelRequirement` | live | potion 30; titanium arrow 65 and 70 |
| Skill per recipe | `game-data…Skill` | live | potion 19 (Brewing); arrow 7 (Crafting) |
| Base task time | `3,600,000 / (BaseTime × ItemAmount)` | live | potion `72,500 ms` → 50/h |
| Category | derived from the producing skill | live | `deriveCategory()` |

**The counts drift.** On 2026-11-13 the same checks gave 627 quoted / 27 ask-0 / 43 bid-0 /
110 volume ≥ 1000; on 2026-11-14 they gave 626 / 28 / 41 / 111; on 2026-11-21 they gave
632 / 24 / 47. Treat every count in the docs as "as observed on <date>", never as a constant. No
code hard-codes them: the digest computes its eligible count at runtime.

**Coverage drift matters as much as counts.** On 2026-11-21 the raw table held 52 polls in the
previous 24 h (the bot was down on 11-19 and 11-20), so every quoted item's window covered
1.65 h. A 24 h card must never present that as a day's move: it prints the span it actually has.

## 3. Modifier figures (R53)

`docs/GAME-MECHANICS.md` is the authority: 37 mechanics, each with its source (wiki page or
game-data field) and a confidence class. Ten negative findings record what does **not** exist.
The 13 open gaps are listed there (§7) and are never guessed in code.

| Modifier | Mechanic id | Source | Status |
|---|---|---|---|
| Guardian's brewing spoon | M04 | wiki `Guardian's_brewing_spoon` + game-data item 741 | wiki-only, modelled |
| Delicate manufacturing | M06 | wiki `Delicate_manufacturing` | wiki-only, modelled |
| Arrow crafter | M07 | wiki `Arrow_crafter` | wiki-only, modelled |
| Smelting magic | M23 | wiki `Smelting_magic` + `Upgrades.Items` type 10 | verified-live, expected value |
| Potion of forgery | M24 | wiki `Potion_of_forgery` + `PotionData` id 3 | verified-live, expected value |
| Rounding of a fractional ingredient | gap U1 | — | **unknown** → labelled "expected", never guessed |

## 4. Item ids used in code and tests

All confirmed in `items` at the check above.

| Id | Name | Tradeable | Skill |
|---|---|---|---|
| 2 | Chestnut log | yes | 8 |
| 31 | Coal ore | yes | 12 |
| 42 | Titanium ore | yes | 12 |
| 46 | Titanium bar | yes | 13 |
| 135 | Cabbage | yes | 15 |
| 265 | Titanium arrow | yes | 7 (2 recipes) |
| 274 | Enchanted flax | yes | 14 |
| 410 | Potion of resurrection | yes | 19 |
| 741 | Guardian's brewing spoon | yes | 19 |
| 927 | otherworldly_bar | yes | 13 |

## 5. Test fixtures

| Fixture | Where | Provenance |
|---|---|---|
| digest/alert/mention fixtures | those test files | **synthetic** — deterministic shapes |

A test never asserts a live price; it asserts arithmetic over a fixture. The live values above are
recorded so the fixtures can be refreshed against a real market day.

## 6. Public archive figures (X01)

The public archive is generated from read-only copies; it is not a Discord card and has no runtime
API. It publishes only daily sell-price closes and the stored market pulse.

| Figure | Source | Verified | Note |
|---|---|---|---|
| Daily sell-price close | our `price_daily.close` | production SELECT 2026-12-27 | last observed sell price per UTC day; 26,061 item-days over 672 items in the 45-day window ending 2026-12-26; only `close`, never bid/open/low/high/samples in the public JSON |
| Latest snapshot (separate) | latest `price_snapshots` row per item | same | ask/bid shown as sell price/buy order; `0`/`null` means no offer; capture time printed; never folded into the daily series |
| Market pulse | `market_index_daily` (`value`, `items_count`, `method_version`) | same | 6 rows (14–18 Dec, 26 Dec); daily median return, 105–110 contributors, method v2; not an index level or forecast |
