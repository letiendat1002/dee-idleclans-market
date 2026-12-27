# UI design

Who reads this: an agent touching an embed, a chart card, a DM or a user-facing label — when: before editing any surface, and before choosing a new style, palette or icon.
Neighbours: [VOICE.md](VOICE.md) · [CHART.md](CHART.md) · [MARKET-INSIGHTS.md](MARKET-INSIGHTS.md) · [PRODUCT.md](../PRODUCT.md) · [CONVENTIONS.md](CONVENTIONS.md).

This file is the **design system of record** for the bot. Product context (users, positioning,
constraints, brand commitments) lives in `PRODUCT.md` at the repo root; do not create a second
`DESIGN.md` or a duplicate brand page -- a future session reads this file and `docs/VOICE.md`. — Dee IdleClans Market

An embed is the whole UI. Discord gives us one colour bar, one author line, a title, a
description, up to 25 fields, one footer and one image/thumbnail per embed — no fonts, no CSS,
no spacing control. The design below works inside those limits.

Binding rules from `docs/CONVENTIONS.md` still win: no profit advice, no unmodelled formula,
`0` means "no offer", the UI says sell price and buy order (never ask or bid), and no surface applies a game formula, so none draws an assumptions line.

## The landing page (`site/`)

The public site is a second surface with its own world: **an assay desk**. A dark desk (`#0a0d11`),
cream security paper (`#f1ead9`) with a faint turbulence grain, intaglio ink (`#191c20`), an indigo
security print (`#4b4fd2`, ink form `#3438a6`) and a brass seal (`#7a5a1e`). Libre Bodoni carries
display; Public Sans carries body, labels and tabular numerals; both are self-hosted woff2 with
`font-display: swap` and only the latin/latin-ext subsets.

Rules that keep it honest and cheap:

- Every number on the page is real production data with its snapshot timestamp printed next to it
  ("Example data, 2 Dec 2026 04:28 UTC"). Never invent a quote: the page's whole claim is that the
  bot prints facts.
- One document per idea, double-rule borders and serials instead of cards; the seal overlaps a sheet
  edge, it never sits in a corner as an icon.
- No framework and no CDN: `site/assets/site.css` + ~1 KB `site.js` (tabs, scroll state). Jekyll
  builds it on push to `production`; first view stays under ~150 KB.
- Legal pages (`privacy.md`, `terms.md`) use the same sheet through `_layouts/default.html`; the
  store table stacks into labelled slips at phone width.
- Interaction floor: skip link, visible focus rings, reduced-motion guard, ARIA tab semantics with
  arrow keys, honest `#anchor` nav.
- The affiliation notice lives in `terms.md` and `privacy.md` only. Marketing surfaces carry
  authorship (`Built by HRDDee.`), never the disclaimer: a notice on every page makes the first
  impression an apology, and the legal pages are one click from every footer.

Direction brief and the rejected alternatives: `.impeccable/surfaces/site-index-html.md` (local
tooling, not committed).

## Assessment of the surfaces before the design system

Snapshot of 2026-11-2x, kept for the reasoning; the sections below are what ships. `/profile` and
the plain-text `/unwatch` reply named here no longer exist.

| Surface                | Now                                                                                                  | Problem                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/watch` confirmation  | green, three fields                                                                                  | "Your alert" / "Delivery" read like form labels; no "what happens next"; `Alert 1268` (internal id) in the footer                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/watchlist`           | green, bullet lines, one long sentence per row                                                       | a wall of `•` text; DM-blocked and re-armed states are buried at the end of each line; no empty-state embed                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/unwatch`             | plain text reply                                                                                     | the only market command without a card — inconsistent with every other response                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `/digest` confirmation | green embed                                                                                          | fine, but "The bot cannot create channels" in the footer is an ops note, not user value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Digest post            | **no colour**, fake-aligned table via padded spaces, footer                                          | proportional font breaks the padding, so the table is ragged; no brand; arrows `▲▼` carry meaning but not colour                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Alert DM               | blue, one description block                                                                          | title says "Price Alert — X" for both directions; the number the user waited for is the third line, not the title                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/profile`             | `#5865f2` (Discord's own blurple)                                                                    | brand colour borrowed from the platform; "Hours offline" is a raw number with `h`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/help`                | green, five text fields, timestamp                                                                   | dense, undifferentiated; timestamp on a static reference is noise; no bot image                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `@mention` showcase    | blue, author line + thumbnail + description + four link buttons (`Add to server`, `Community server`, `Source on GitHub`, `Vote on Top.gg`) | the only public surface that advertises; the author line is what makes the reply recognisable, so it carries the name and avatar instead of repeating them in the title. The second button is the community server, not the game wiki: the label must name where it goes. The closing line claims only what is checkable -- live price and alert answers from the same 2-minute snapshot -- and not the price (`free`), which is the business model rather than a reason to install, nor "never stores your data", which the database contradicts |

Colour today means nothing: blue = info, green = success, blurple = borrowed, digest = none.

## Design system

One accent per embed, chosen by **state**, never by recommendation.

| Token     | Hex       | When                                                                                                               |
| --------- | --------- | ------------------------------------------------------------------------------------------------------------------ |
| `brand`   | `#6366F1` | market facts and reference surfaces (price, graph, digest and insight posts, alert DM, vault feed, help, showcase) |
| `success` | `#22C55E` | a user action that succeeded (alert armed or removed, digest or insight enabled)                                   |
| `warning` | `#F59E0B` | the data cannot carry the claim (thin market, no sell order, DM blocked, unfollowed item)                          |
| `muted`   | `#64748B` | empty states                                                                                                       |

Green is **never** used for "craft is cheaper": that would read as advice. The comparison stays
brand-coloured; only the market's own state (thin, missing, blocked) earns amber.

### Icons: custom application emojis

Unicode emoji render at whatever size and weight the client's font decides, so the same card
looked different on desktop, mobile and web. The bot now ships its own set as **application
emojis** on the Discord app (`POST /applications/{id}/emojis`, 128×128 PNG, one upload per icon),
so the artwork is identical everywhere and independent of the platform font.

Source: [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) (Microsoft, MIT licence),
**Flat** variant rasterised from SVG at 128 px. Flat was chosen over the repository's 3D PNGs
because at Discord's ~16 px rendering size the 3D shading turns into mud, while the flat shapes
stay readable.

| Token         | Fluent asset                  | Used for                                                       |
| ------------- | ----------------------------- | -------------------------------------------------------------- |
| `margin`      | Abacus                        | `/help` market block                                           |
| `wiki`        | Link                          | `/help` links block                                            |
| `up` / `down` | Chart increasing / decreasing | price direction: alert DM, digest, `/watch`                    |
| `alert`       | Bell                          | `/watch` + `/digest` hint, a watchlist row                     |
| `digest`      | Newspaper                     | `/help` server block, `/digest` and `/insight` confirmations   |
| `vault`       | Card file box                 | vault feed, `/vault recent`, `/vault list`, `/help` clan block |
| `warning`     | Warning                       | an unexpected-error reply, a blocked-DM row                    |
| `clock`       | Mantelpiece clock             | rate limit, a fired watchlist row                              |
| `dim`         | Official app icon (DIM)       | `/help` invite link next to user-facing links                   |

Ten tokens, and every one is drawn on a surface that exists — `craft`, `buy`, `depth`, `note`,
`watchlist`, `paused` and `lock` were uploaded for fields that the 2026-11-21 `/buy-or-craft`
removal took with it, so they were deleted rather than left as documented dead weight. A token is
added when its surface ships, not before.

**Platform limit that shapes the layout:** Discord expands `<:name:id>` only in embed
_descriptions_ and _field names/values_ — never in `title`, `author` or `footer`, where it shows
up as raw markup. Titles therefore carry no icon at all (they read better that way), and the
footer stays plain text.

The ids live in `src/ui/theme.ts`. Re-uploading an emoji creates a new id, so an icon swap means
editing that one file.

Brand line on hero surfaces: `setAuthor({ name: 'Dee IdleClans Market', iconURL: <bot avatar> })`,
and `setThumbnail(<bot avatar>)` where text density allows it (help, showcase, empty state).
The avatar comes from `client.user.displayAvatarURL()`, so no asset is shipped and nothing goes
stale. Data-dense embeds (the digest table) keep the author line but skip the
thumbnail so the columns keep their width.

### Money and prices

Gold is written the way the game writes it: `formatMoney(1000)` → `1,000g`. No surface prints a
bare number as a price, and no surface appends the word "gold" to a figure. Rounding is
deliberate: a fractional figure is not a tradeable price.

The market's units never mix:

- **ask** — the lowest price someone is selling at, what a buyer pays. The code and the database
  call it `ask`; **the UI never prints that word**, it says _sell price_ (`Sell prices · snapshot
05:56 UTC` in the footer). Every order-book figure, every margin and every alert threshold is a
  sell price; trade prices and traded units below are separate trade facts.
- **trade average** — the game's own `averagePrice1Day/7Days/30Days` from
  `/PlayerMarket/items/prices/latest/comprehensive/{id}`, the mean of prices that _traded_. It is
  labelled `trade avg` on its own line, with the window beside each figure (`1d 3,378g · 7d 3,391g
· 30d 3,388g`), and is never compared with a sell price or used in a margin. A failed request omits the
  line; it never guesses one.

- **trade price / traded units** — `prices/summary` contributes only `tradeVolume`, `maxTradePrice`
  and `lastTradeTimestamp` to `/trades`: units are units that changed hands (never listed depth),
  `maxTradePrice` is the highest-priced single trade for an item (never a sell price or buy order,
  never compared with an ask, and no quantity, so never "largest trade"), and
  `lastTradeTimestamp` is the start of the latest reported trade window (`Latest trade window` on the
  card), not an exact fill time. `prices[]`, `volumes[]` and every summary average stay excluded.

A third figure is not a third unit but the other side of the book: the **bid**, the highest price
someone is paying, i.e. what a seller receives. The UI says **buy order** (`Buy order 56g · 1,302
units`). It is not called "buy price": that reads as the price you pay when buying, which is the
sell price. Only `/price` and its Offer book card print a bid. `/graph` and `/trades` report
completed trade facts (trade prices, trade averages or traded units), never book quotes; never
compare them with an ask or buy order.

The brand appears once per embed: the author line. A title that repeats `Dee IdleClans Market`
reads like a form letter, so a title names the surface or the subject instead (`Commands`,
`Market Watch — 08:26 UTC`, `Pine log — 24h`). Wording follows `docs/VOICE.md`.

Footer is provenance, not metadata: `Sell prices · snapshot 05:56 UTC`. The populated `/price`
and `/trades` cards carry the same kind of provenance in a `Data` field (T01); muted/empty cards
and the other surfaces keep their footers. Item ids, guild ids and alert ids never appear in the UI;
they belong in logs. `/help` is the one documented exception: its footer carries `Made by HRDDee · 5 uses per minute per command (except /help) · digest, insights
and vault post publicly`, plus ` · catalogue HH:MM UTC` when this process knows the catalogue's
last sync, because the reader who was just refused looks for the rule on that card.

## The mark

Status: the shipped avatar is a **placeholder** (a cyan "DIH" monogram on a hexagon). No mark has
been chosen; a change to it is the owner's call.

A mark here is a picture of something in the product's world — never a monogram, never ornament. It
must name one of three referents, and a player must be able to name that thing at 96 px without a
caption:

- **market** — gold, an order book (two sides and the spread between them), a price arrow, a tag;
- **game** — coal ore, a pickaxe, a flax sprig, a log, a fish, a clan banner;
- **idle** — a clock hand, an hourglass, offline progress.

Rules that keep candidates honest:

- Letterforms alone fail (owner decision D10, `docs/ROADMAP.md` §0). So does an ornament nobody can
  name: [LOGO.md](LOGO.md) §1 is the test, and it is allowed to fail a candidate.
- **Ink on paper** is the palette that works on both surfaces: on the cream site the ink reads, and
  on Discord's dark a paper tile reads. Cream artwork on a cream tile does not — measure the ink,
  not the tile.
- Draw at 512 with an SVG source, flat colour, no gradient, no raster, ≤ 400 B of path data. Step
  down 256 → 128 → 96 → 64 → 40 → 32 → 20 → 16, re-drawing the micro variant rather than scaling:
  at ≤ 20 px the referent must survive in three shapes, and no size may rely on a font glyph
  (`cairosvg` draws text with subpixel colour fringing — use a path or drop the glyph).
- Do not upload a new icon to the Discord app before the owner has picked one: it replaces the
  avatar of every server using the bot at once.

Evidence, the rejected rounds, the measurements and the working files: [LOGO.md](LOGO.md).

## Per surface

- **price** — brand colour; author line; title = the item name (`Teak log`), thumbnail allowed
  because there are two lines only; `Sell price **115g** · 20,367 units`, then
  `Buy order **56g** · 1,302 units`, then the trade averages on their own `-#` line. A populated
  card carries a **Data** field instead of its footer: `Live quote · sell price & buy order in g ·
  Idle Clans public market API · snapshot 05:56 UTC · 2-min poll`; `Trade avg · completed trades
  in g · Idle Clans trade history · 1d / 7d / 30d` only when an average is shown;
  `Sell & buy orders · top 10 rows per side, on request`. Muted and empty cards keep
  `Sell prices · snapshot HH:MM UTC`. The action row carries `Watch below`, `Watch above`,
  `Sell & buy orders` and `Post to channel`. A side with no order prints as a sentence (`No sell
  order right now.`) instead of a zero; both sides empty turns the card muted with `No sell order
  and no buy order right now.` Unknown depth prints the price alone rather than `0 units`.
- **offer book (label `Sell & buy orders`)** — opened by the `Sell & buy orders` button under
  `/price` as a separate ephemeral reply; brand colour; author line; title `<item> — sell & buy
  orders`; no thumbnail (two dense tables, same reason as the digest); two compact fenced tables,
  one per side: `**Sell orders**` then `**Buy orders**`; columns `price / units / total units`;
  numeric cells right-aligned within each column. Total units adds that level and every
  better-priced level above it. The footer carries provenance: `Sell & buy orders · up to 10
  prices per table · fetched HH:MM UTC` when a table renders (our fetch time; the vendor
  payload has no timestamp), and `Sell & buy orders · fetched HH:MM UTC` on the muted both-empty
  card. A side
  with no order prints `No sell order right now.` / `No buy order right now.`; both sides empty
  turns the card muted with `No sell order and no buy order right now.` No trade-average line and
  no buttons on the card. A malformed or unavailable book is the failed-command warning line, no
  embed.
- **graph item** — brand colour; author line; title `<item> — average traded price, last 24 hours`
  (the other ranges read `last 7 days` / `last 30 days` / `last 1 year`); the trend is an
  **attached PNG** (`chart.png`, 900×260) drawn in-process. The picture carries **no text at
  all**: an amber line `#f0b429` 2 px over a 12% wash of itself, a dashed slate rule at the median
  of the window averages, slate volume bars
  `rgba(174,191,200,0.35)` below, no grid and no y axis — the same information design as the
  game's own market page, where every label lives in the HTML around the SVG. Geometry is
  measured from that page, not invented: first and last point 8 px in from the edges, price band
  10–190, volume band 231–260, bars 60% of the point spacing. The reader gets the numbers from
  the card: one line names every mark
  (`Line: average traded price · Bars: units traded · Dashed: median of the 49 window averages`) and a
  bold meta line states `**+9.0%** over 1 year · traded 99g to 190g`; one **fenced block** carries
  `last` / `median` / `low` / `high` / `volume`; a subtext states how many windows traded and the span they
  cover (`53 windows with trades · 2025-11-20 → 2026-11-19 UTC`). The fence stays because it is
  the only monospaced surface Discord gives us; it is used on `/graph` and the Offer book tables,
  which hold plain text numbers only — no custom emoji and no bold inside the fence. Footer =
  `Traded prices · one point per 1 week · last 2026-11-19 UTC`.
  A window with nothing traded turns the card muted; a single window draws no image and says so in
  words. The span and the footer date carry
  a year whenever the window is longer than a day: the vendor page prints day-and-month only, so
  its one-year axis reads "20 Nov … 19 Nov", which this card does not copy. No thumbnail: at a
  309px message the avatar column took 80px of roughly 300, and the fence broke to one word per
  line — measured, not feared.
- **trades** — brand colour; author line; title `Market trades — last 24 hours` (other ranges read
  `last 7 days` / `last 30 days` / `last 1 year`); no thumbnail. Description: bold totals line
  `**546** items traded · **40.30m** units traded`; when available, `-# Latest trade window
  21 Nov, 07:30 UTC`; blank then `**Most traded**` with up to five plain
  `Coal ore — 11.19m units` (one item per line, no numbering and no bold on item names); blank then
  `**Highest-priced single trades**` with up to five plain
  `Silhenik's lunar belt — 510,000,000g`. A populated card carries a **Data** field instead of
  its footer: `Trade summary · Idle Clans trade summary · last 24 hours · fetched 07:46 UTC`;
  `Units · completed trades`; `Coverage · 546 items with trades · top 5 most traded · top 5
  highest-priced single trades`. The range select menu and `Post to channel` sit in two rows like
  `/graph`. An empty summary turns the card muted with
  `No trades recorded in the last 24 hours. Try another range.`, footer `Traded units · no trades`,
  and only the range menu; an unavailable summary is an ephemeral warning line (no embed, no
  controls), including on a share refresh, which never posts. Trade prices never read as sell
  prices, and units traded never read as listed depth; an unknown catalogue row reads
  `Unknown item` without an item id.
- **digest post** — author line; title `Market Watch — HH:MM UTC`; one header line states the
  scope (`3 liquid items tracked · 2 notable moves since 13:30 UTC`); no fenced table. Each item is
  `<icon> **name**  avg → now  (+x.x%)` followed by two `-#` lines: `at 24h low · volume` (the
  average already appears in the row, so the second line does not repeat it), and
  `trade avg 1d · 7d · 30d` when the game published them; footer = provenance, because the cadence
  belongs in the header. The row's `avg` is the mean of our own ask snapshots; the `-#` line is the
  game's traded average. They are different units and the card never compares them, which is why
  the second line is labelled. A window the game reports as `0` is omitted, never drawn as `0g`.
  The title prints the snapshot minute, the same source as the footer, so the two never disagree. The fence was
  removed on purpose: inside one, `<:name:id>` prints as raw markup and `**bold**` as asterisks,
  so the aligned columns cost the icons and the emphasis. The rows are allowed to sit ragged.
- **insight post (scheduled)** — brand colour; author line; title `Market Insight — 27 Nov`; one
  `-#` scope line (`Nothing on sale for a day or more · items that actually trade`), then up to
  three findings of two lines each: the bold headline is the fact and the item (`**No sell orders
for 3 days** · Elite hammer`), the `-#` meta line is the last sell order (`last sell order
500,000g · 64 units · 23 Nov, 22:00 UTC`). Duration leads because that is the question a reader
  has; `Off the board` is the database state name and never reaches the screen. Footer = `Sell
prices · hourly book · at most every 4 hours · snapshot 14:24 UTC`. No thumbnail — three stanzas
  already fill a phone screen.
  **Replacement (shipped 2026-11-30; card restructured and posting on 2026-12-01):** the card above is the `v1.7.2` book-state
  shape and is no longer what the code builds. [MARKET-INSIGHTS.md](MARKET-INSIGHTS.md) is the
  reference: a card is a title (`Iron ore — 29 Nov`, the item and the day its numbers describe),
  then a two-line description — the bold fact, then the evidence with the price printed once — and
  no footer; `method_version` stays in the database. There is no scope line; the universe count and
  cadence are not printed. Follow that file, not this paragraph. The hot tier (2026-12-12) posts
  the same grammar with a clock-time title (`<item> — 14:32 UTC`), the sell price as its unit and
  an optional `-# trade avg` context line; see [MARKET-INSIGHTS.md](MARKET-INSIGHTS.md) §The hot tier.
- **alert DM** — title carries direction and item: `Price Alert — <item>` with the icon set in the
  description; the crossing price is the first line in bold; average, range and volume as the
  evidence line; trade averages on their own line; re-arm rule last in italics. Footer =
  snapshot time.
- **watch confirmation** — success colour; title `Alert armed — <item>`; the threshold in bold in
  the description (`A DM when the sell price falls below **3,200g**.`), with a muted line when the
  price is already past it (`-# The sell price is already below that, so the alert fires on the
next check.`); `Sell price now` and `What happens next` inline, the latter naming the DM
  requirement (`DMs from this server must be on`); no alert id.
- **watchlist** — success colour when every row is healthy, warning when a row is blocked or
  unfollowed; one line per item: `**Name** — above **1,194g** · sell price 3,395g` plus an
  indented state line only when something is wrong; the bell marks every row and the clock marks
  a fired one. A select menu removes one alert and re-renders the same card in place, so the
  removed row cannot linger above the menu. Empty state is a muted embed with the next step, not a
  bare string.
- **unwatch** — success embed, or a muted embed when there was no alert; the same title and
  description shape as the watch confirmation, so the pair reads as one flow. The no-alert card
  names the next step (`Use /watch to arm one.`).
- **digest confirmation** — success colour; title `Digest on — #channel`; "what happens next"
  in the description; the ops note stays but moves to the description, out of the footer, and
  reads as an instruction (`The bot cannot create channels. Create one, then run this command
again.`). `/digest remove` answers with a brand embed (`Digest off — #channel`) like its
  `/vault` and `/insight` siblings.
- **insight confirmations** — `Insights on — #channel` (success), `Insights off — #channel`
  (success, with a description), `Insights cadence` (brand), `Insight channels` (brand, muted when
  empty). `/insight list` gives each channel its own waiting count (`· 2 findings waiting`,
  dropped at zero) because delivery is per channel: a finding reaches every subscribed channel,
  so no server waits on a queue another server already emptied. Unlike `/digest`, the add card
  carries no "create a channel" ops note. The `v1.7.2` add card's
  `Silence means nothing crossed its threshold.` was false on four of the five ways the channel can
  go quiet and implied a threshold the user never set; since 2026-11-30 the add card names the real
  rule (a claim too weak to post, or the cap or cooldown) and points at `/insight list`,
  [MARKET-INSIGHTS.md](MARKET-INSIGHTS.md) carries `/insight preview`, and a subscription whose
  permission was lost is kept and shown `off`, not deleted.
- **vault confirmations** — `Clan vault on — #channel` (success) states that the channel starts
  with the next entry, not the history, and warns when the game could not be checked at subscribe
  time; `Clan vault off — #channel` (success); `Clan vault channels` (brand, muted when empty);
  `Clan vault — <clan>` (brand, muted when the window is empty). The list stamp and the replay
  header read `28 Nov, 14:24 UTC`; the ledger lines keep their compact `11-25 04:38` inside the
  backticks, where two more characters would wrap a phone line.
- **@mention showcase** — brand colour, author line, thumbnail; title `Idle Clans market intel`;
  description opens with the current Cursed flax sample from the newest snapshot when the item
  appeared in the last two polls and has an order (omitted when absent or the read fails), then
  names what it answers (`/price`, then `/watch` and `/digest`), the server-admin `/digest add`
  cue, and the one checkable claim (live price and alert answers from the same 2-minute snapshot);
  four link buttons: `Add to server`, `Community server`, `Source on GitHub`, `Vote on Top.gg`. The
  footer stamps the sample with its snapshot clock.
- **help** — brand colour, author line, thumbnail = bot avatar; one field per group, commands in
  inline code, the modifier list on its own line; the last field is `Links`, holding the invite,
  the website, the community server as `Community server` (the server's name; `PRODUCT.md` calls
  the same URL the Horde server), the source, `Vote on Top.gg`, `Support on Ko-fi`, then
  `Privacy · Terms`. No timestamp and no intro
  paragraph -- a reader opened this to find a command. The credit lives in the footer
  (`Made by HRDDee · ...`), not in the Links field: a footer renders as plain text, so a plain
  name costs nothing there, while the field is for actionable links. The Market block ends with
  the DM requirement (`Price alerts arrive by DM: enable DMs from this server.`).

## Interaction — as built

Every command replies **ephemerally**. The digest, insight and vault _jobs_ post publicly by design; the commands only configure them.

**The range is a command option, and a menu.** `/graph item` and `/trades` take `range` (`24h`,
`7d`, `30d`, `1y`, default `24h`), so the same answer is reachable from the palette, in a channel
where the message is never seen again, and with no component state. Each card carries a range select
menu (4 options, the current one marked default), so a reader already looking at a chart or trade
pulse switches window without retyping the command.

**`Post to channel`** sits on every public market surface: `/graph item`, `/trades` and `/price`. `/price`
also carries `Watch below` and `Watch above`: a button cannot hold a choice, so the card holds one
button per direction instead of making the reader type `below` or `above` into a form field. Each
opens the same modal as `/watch`, with the item and price pre-filled and only the number left to
type. Neither kind sits on `/watchlist`, `/watch`, `/unwatch` or `/help`: those hold personal
state or settings.

Constraints, all of them load-bearing:

- `customId` carries the state a control needs (the item id and range on `/graph`, the range on
  `/trades`), never the rendered card: the message outlives the process, so a restart must not leave
  a dead button.
- The menu acknowledges with `deferUpdate()` and edits the card; `/graph` also passes `attachments: []`
  so the old chart is replaced. If the acknowledgement itself fails, log and stop: never call
  `followUp` on an unacknowledged component.
- The post is the same embed (and PNG on `/graph`), prefixed by a muted `-# requested by @user`, and
  the ephemeral reply is edited to `Posted in #channel`.
- `SEND_MESSAGES` is checked before anything is rendered and the refusal names the permission.
- One post per user per card per minute (`src/ui/share.ts`). A muted `/price` card carries no button:
  it holds nothing to quote.
- No second rate limit: both controls spend the command's own 5-per-minute bucket. `/trades` can
  read a cached or newly fetched vendor summary on a refresh; a share refresh that has no data is
  refused before any channel post.

Shared code: `src/ui/share.ts` (`shareButton`, `postToChannel`, `selfAvatar`); routes in
`src/index.ts` (`graph:range:`, `graph:share:`, `trades:range:`, `trades:share:`, `price:share:`).

**`/help` identity block** — built. `/help` ends with one `Links` field: the invite, the website, the
community server as `Community server`, the source, `Vote on Top.gg`, `Support on Ko-fi`, then
`Privacy · Terms`. The credit
`Made by HRDDee` is in the footer next to the rate limit: a footer is plain text, so it cannot
mangle a markdown link the way the old footer did, and the field stays for links a reader can
act on. No product paragraph: `/help` is read to find a command, and `docs/VOICE.md` forbids
pitching where information belongs. The author line already carries the bot name and avatar, so
the credit is a person, not a second brand.

## /vault — the clan vault feed

- One embed per tick per subscribed channel; `/vault` accepts up to 5 channels per guild, and the
  clan log is fetched once per clan per tick and shared by every channel that follows it.
- Title `Clan vault — <clan>`; header `vault` token then `**12** new entries · 04:38–05:22 UTC`;
  footer `clan log · last 14 days`. `/vault recent` uses the same header wording, and an empty
  window turns the card muted.
- The body is grouped by direction — `**In · 7**`, `**Out · 3**`, `**Moved · 2**` — so a member
  asking "what came in today" reads one block instead of re-parsing thirty sentences. Each line
  leads with its UTC date and time and bolds the item and quantity:
  `` `11-25 04:38` alice added **5x Gold** to vault 1 ``. The date is always printed: a backlog
  posted a day late would otherwise read as today. `/vault recent` renders the same body, so the
  replay and the feed read alike.
- One post prints at most 30 entries; a larger backlog posts the next 30 on the following tick
  rather than a "… and N more" line the reader can never reach. `/vault recent` caps `limit` at 30
  for the same reason.
- Above the entries, `**Net recorded since 11-12**` sums the deltas the bot stored, per vault tier:
  `Vault 2 · +300,710 Gold · +3 Pine log`, the three largest items by net, the rest counted. A move
  subtracts from its source tier and adds to its target. This is a **recorded change, never a
  balance** — the game publishes deltas only — so the label names the day the record starts. The
  same block appears on the feed and on `/vault recent`.
- No ping, no DM, no backfill: `vault_channels.created_at` is the line, so a channel added today
  starts at the next entry, not at the history.
- An empty tick posts nothing. A channel the bot can no longer post in (left the guild, lost the
  permission) is removed from the table instead of being retried every tick.
- A failed fetch logs and keeps the stored events; nothing is posted into the channel about it.
- The footer is provenance only. It does not explain the API: "deltas only, the game publishes no
  vault totals" was a disclaimer on every post, not a fact a reader needs.

## Check before shipping a surface

- One accent colour, by state; no hex outside `src/ui/theme.ts`.
- Every embed has the author line, and no title repeats the brand.
- Icons come from `ICONS`; Unicode emoji only in terminal logs, and never `<:name:id>` in a title, author or footer.
- The footer is provenance (source and time), never policy, rate limits, ids or disclaimers — `/help` is the one exception named above.
- A failed command is an ephemeral plain-text line with the `warning` icon; no embed, so no accent colour. The old `danger` token was removed because no surface draws it.
- Prices go through `formatMoney`; `0`/`null` prints as a sentence, never as a number.
- The UI never says ask or bid; it says sell price and buy order.
- Trade prices and units traded are trade facts: format trade prices with `formatMoney`, never call
  them sell prices, never turn traded units into listed depth, and write `Highest-priced single
  trades`, never `largest`.
- An empty state is a muted embed that names the next step.
- Copy obeys `docs/VOICE.md`.

## What this deliberately does not do

- No thumbnails on the digest embeds — they would squeeze the evidence columns.
- No per-row colours in the digest: an embed has one accent, so direction is carried by the `up` / `down`
  tokens and the sign, which survives colour-blind readers and light/dark clients.
- No new copy claims: every label still describes a market fact.
- No chart library and no chart renderer. `/graph` used to POST a Chart.js config to QuickChart;
  since 2026-11-22 the picture is a 900×260 raster drawn by `src/ui/chartHistory.ts` at 2× and
  averaged back down. The vendor's own chart contains no text, so a font engine bought nothing:
  every label lives in the embed. Dropping the renderer removed a network dependency, its rate
  limit and its failure mode — the card can no longer lose its picture to a third party.
- No block-character plot. Tried first and dropped the same day: stacked `█` rows leave a gap at
  Discord's line height, so a multi-row plot reads as floating bars, and a 48-column line wraps on
  a phone, which is exactly what a fence cannot survive.
- No stored order-book history. `/price` prints the best level of each side with the units
  sitting at it; its `Sell & buy orders` button fetches the top 10 lowest sell prices and top 10
  highest buy orders with units on demand from the `comprehensive` endpoint, caches the snapshot for
  five minutes, and stamps the card with its fetch time. The card never claims depth history or
  levels beyond the top 10; its two sides are sell orders and buy orders.
- No multi-item graph. Every range reads the vendor's trade history for that window, bucketed by
  the range (30 minutes / 6 hours / 1 day / 1 week); the card does not read our `price_daily`
  rollup, so it cannot silently mix a rollup with vendor rows.
- No share button on a personal surface. `/price`, `/graph` and `/trades` can post a public copy;
  `/watch`, `/unwatch`, `/watchlist` and `/help` never do.
