# The mark — brief, research, and the rejected rounds

Who reads this: whoever next touches the bot's avatar, the site icon, the OG card or the App
Directory artwork — when: before drawing anything, and before proposing a direction again.
Neighbours: [UI-DESIGN.md](UI-DESIGN.md) · [PRODUCT.md](../PRODUCT.md) · [VOICE.md](VOICE.md).

Status: **no mark chosen.** The shipped artwork is a placeholder (a cyan "DIH" monogram on a
hexagon) that was never designed; it reads as an unintended word and says nothing about the product.

`docs/UI-DESIGN.md` §The mark carries the binding rules. This file carries the evidence: what the
game actually contains, the two rejected rounds with their measurements, and the six directions that
are still open. Rendered PNGs, contact sheets and the generator scripts live in `.impeccable/logo/`
(local tooling, gitignored — the SVG sources there are the working files, not shipped assets).

## 1. What the owner decided

> "3 cái logo của bạn tôi đánh giá là tệ, vì nó ko hề có ý nghĩa trưc tiếp hay trừu tượng đến
> Market, Game, Idle Clans, ... ko hề liên quan gì luôn, 1 logo vô nghĩa"

Binding: a mark must carry a **direct or abstract meaning tied to the market, the game, or "idle"**.
Letterforms alone are not a mark. Ornament with no referent is not a mark. Recorded as decision D10
in `docs/ROADMAP.md` §0.

The test a candidate must pass, written so that it can fail:

1. **Name it without a caption.** Show the mark at 96 px to someone who plays Idle Clans. They must
   name the thing (a coin, an ore, a clock, an order book) — not "a shape", not "a letter".
2. **Say the product in one sentence using that thing.** e.g. *"a coin with a clock hand — gold, on a
   timer"*, *"two stacked bars with a gap — the buy and sell sides of the market"*.
3. **Survive 16 px.** If the referent is gone at favicon size, the mark is decorative.

## 2. What the game actually contains (researched 2026-12-02)

Sources: <https://www.idleclans.com/market>, <https://idleclans.wiki/w/Player_market>,
<https://idleclans.wiki/w/Gold>, <https://www.idleclans.com/market/273>, <https://idleclans.wiki/w/Shop>.

Facts a mark can be built on:

- **Currency is gold.** Every price on the official site is written `gold 128`. Gold itself is an
  inventory item (`Miscellaneous`, shop value 1) — an object in the world, not an abstraction.
- **The market is the Player Market**: standing **buy offers** and **sell offers**, filled at the
  best available price, 1% seller tax, 3 offer slots (6 with premium). It is an order book, and the
  bot's whole job is reading it: best buy, best sell, the spread, volume, averages.
- **What actually trades** (24h, official market page): Coal ore 14.38m units, Titanium ore 2.88m,
  Steel arrow 2.37m, Titanium bar 1.43m, Magical log 1.36m. 624 traded items, 40.58m units in 24h.
  Flax is a real commodity family: Cursed flax 819.9k, Magical flax 110.1k, Common flax essence 26.5k.
- **The skills that feed it**: Mining, Foraging, Fishing, Woodcutting, Smithing, Crafting, Cooking,
  Carpentry. Mining leads volume; foraging and fishing feed the cheap end.
- **"Idle" is the mechanic, not a mood**: tasks run while you are away, and paid tokens exist purely
  to automate that (`Auto loadout token`; `Auto raid token — fully AFK, even offline`). Time converts
  into goods and gold with nobody at the keyboard.
- **The game is pixel art.** The official site and the item icons are pixel sprites. A mark in crisp
  engraving rather than pixel art is a deliberate contrast and must earn it; a mark that borrows a
  pixel silhouette says "game" instantly.

Three axes a candidate can stand on — pick at least one, and be able to point at the pixels:

| Axis | Referents available |
| --- | --- |
| **Market** | gold/coin, order book (two sides + spread), price arrow, tag, scales |
| **Game** | coal ore, pickaxe, flax sprig, log, fish, anvil, clan banner |
| **Idle** | clock hand, hourglass, sand, away/offline, auto-loop arrows |

## 3. Round 1 — 12 concepts, all rejected by the meaning test

Built in `.impeccable/logo/build.py`, each rendered at 40 px on the desk (`#0a0d11`) and on paper
(`#f1ead9`), then measured: *presence* (share of pixels at ≥3:1 against the background), *pairwise
distinctness* (1 − silhouette IoU), *geometry bytes*. Thresholds were presence ≥ 0.35 on both
backgrounds, distinctness ≥ 0.45, ≤ 400 B.

| Concept | Why it failed |
| --- | --- |
| seal, wax, stamp, ticket | craft-paper ornament; says "certificate", not market or game |
| scale | generic weighing; no game referent |
| tag | retail, not a player market |
| coin, chart, folder | too generic to be *this* bot; a chart is the site's job, not the avatar |
| loupe | "inspection" — abstract, no game object (it survived into round 2 anyway) |
| flax | a plant, not a market |
| plate | letterforms → violates D10 |

Measurement lesson that changed the system: the *presence* metric counted the cream tile as artwork,
so every cream-on-cream badge scored as "invisible" on paper even when the ink drawing read fine.
The metric was wrong, not the drawing. What the finalists did prove:

- only **plate** reached 0.35 presence on the desk; flax sat at **0.12** (thin stems vanish);
- indigo tiles sit at ~2.1:1 against the desk, so a tile alone never carries a dark surface;
- distinctness of the finalists: loupe/flax 0.59, loupe/plate 0.55, flax/plate 0.76 — all pass;
- geometry: loupe 53 B, plate 89 B, flax 356 B — all ≤ 400;
- art-to-tile contrast: 7.1:1 for indigo art, 2.7:1 for the brass plate.

## 4. Round 2 — 3 finalists, rejected by the owner

Rendered in full (SVG source + PNG at 512/256/128/96/64/40/32/20/16, banner 960×540, OG 1200×630)
into `.impeccable/logo/artifacts/`, contact sheet `.impeccable/logo/choice.png`.

| Mark | What it was | Verdict |
| --- | --- | --- |
| loupe | indigo tile, cream lens, Bodoni `g` | no link to market/game/idle — fair: a loupe is a generic inspection trope |
| flax | indigo tile, three cream stems + boll, seal with a check | flax alone is a plant; the seal was paper craft, not market |
| plate | brass plate with `DEE` | letterforms; D10 forbids it |

Kept because it is still true and reusable: the **paper/ink/brass** palette works on both surfaces
(ink on paper reads on the cream site; a cream tile reads on Discord's dark), and the **size ladder**
below is mechanical. Discarded: the subject matter.

## 5. Round 3 — six directions that pass the meaning test

Source: `.impeccable/logo/v3/marks3.py` (drafted 2026-12-02; **not yet rendered, measured or
refined**). Each line is the sentence the owner should be able to say.

| Id | Shape | Meaning chain |
| --- | --- | --- |
| `clock` | gold coin, milled rim, clock hands | gold + idle cadence — "the market, on a timer"; the coin is the currency, the hand is the 2-minute snapshot and the game's offline loop |
| `book` | two standing ink bars with a gap and a brass arrow | the Player Market itself — buy offers and sell offers with the spread between them; the only mark that depicts the mechanism the bot reads |
| `ore` | faceted ore chunk + brass arrow | Coal ore (the most traded item) with a price move — game commodity plus market |
| `pick` | pickaxe crossed with a `g` coin | Mining (the volume leader) paying out — game skill plus gold |
| `hourglass` | hourglass with brass sand | offline progress turning into gold — the "idle" half of the name |
| `banner` | clan pennant with a `g` coin | the clan vault plus the market — the social surface the bot also serves |

Drafted is not decided: measure with §3's corrected metric, then take the best three through the
size ladder.

## 6. The size ladder (mechanical, keep it)

| Size | What is drawn |
| --- | --- |
| 512 / 256 / 128 / 96 | full artwork, ink + one brass accent, no gradients, no raster |
| 40 | full artwork on a paper tile; drop the thinnest strokes |
| 20 | micro variant: the referent must survive in ≤ 3 shapes |
| 16 | micro variant proven at 10× zoom, no subpixel colour, no text |

Lessons already proven in round 2:

- **`cairosvg` renders text with subpixel colour fringing** at small sizes (cyan/orange edges on the
  `g` and the `D`). Draw glyphs as paths, or drop the glyph at ≤ 20 px.
- Fontconfig names the bundled Public Sans family **"Public Sans Thin"**; Libre Bodoni resolves
  normally. Fonts are copied into `~/.local/share/fonts`; the render venv is `/tmp/logoenv`
  (`cairosvg`, `pillow`), and ImageMagick is available for contact sheets.
- A single detached element (the loupe's handle with an air gap) is what makes a small mark read as
  an object rather than a dot.

## 7. Working files

- `.impeccable/logo/build.py` — round 1: 12 concepts plus the measurement functions.
- `.impeccable/logo/artifacts.py` — round 2: SVG→PNG ladder and the micro variants.
- `.impeccable/logo/sheet_final.py`, `compare.py`, `compare.html`, `choice.png` — review surfaces.
- `.impeccable/logo/artifacts/` — round 2 assets (subject matter superseded; keep for the palette).
- `.impeccable/logo/v3/marks3.py` — round 3, six directions, unreviewed.
- Retired placeholder: `site/assets/dih-icon.png`, removed 2026-12-04 when the official icon shipped.
- Official app icon (2026-12-04): `docs/brand/app-icon-512.png`, master `docs/brand/app-icon-master-2048.png`.
  The site ships `site/assets/dim-icon.png` (512), `dim-icon-32.png` (favicon) and `dim-icon-180.png`
  (apple touch).
- The same artwork is the application emoji `:dim:` (`1578436112312041493`). Application emoji render
  in every guild the bot posts to, so it is the mark used next to user-facing links
  (`ICONS.dim` in `src/ui/theme.ts`). The Discord app avatar is still the old placeholder.
- App Directory banner (2026-12-04): `docs/brand/banner-app-directory-680x240.png` (680x240, 17:6,
  no icon per Discord), source `docs/brand/banner-source.html`.

## 8. Not settled

- Whether the mark should be pixel art (game native) or engraving (site native). Round 3 is
  engraving; a pixel direction has not been drawn.
- The wordmark. The name is three words and no surface needs a logotype; icon only.
- The banner's role. **Settled:** the App Directory banner is 680×240 (17:6) and carries no icon;
  see `docs/brand/`. The site OG card (1200×630) is a separate surface.
- Upload is not authorised: changing the Discord app icon changes the avatar of every server using
  the bot at once.
