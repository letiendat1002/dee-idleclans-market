# Discord live testing — Dee IdleClans Market

Who reads this: an agent verifying a command on the real Discord surface — when: before claiming a live behaviour, and after every rebuild of the image.
Neighbours: [CONVENTIONS.md](CONVENTIONS.md) · [GUIDE.md](GUIDE.md) · [ENVIRONMENTS.md](ENVIRONMENTS.md) · [SETUP.md](SETUP.md).

How to run this bot against a real Discord server and verify each command end to end. Written
from verified sessions (2026-11-13, 2026-11-14) — every expected output below was actually
observed, not imagined.

Test server: guild `<dev-guild-id>` ("DeeLY's test server"), channel `general` =
`<dev-channel-id>`. The curl snippets below take the guild id from a shell variable you export
for the test guild; the bot itself does not read it.

The test guild belongs to the **dev** bot only. The production bot left it on
2026-11-24: the digest, vault and watch tables are keyed by guild with no bot
column, so two bots in one guild share the same subscriptions and both post.

## 1. Build, migrate, run

```bash
npm install            # once
npm run migrate        # idempotent; applies src/db/migrations/*.sql to the local database
npm run build          # tsc → dist/
setsid nohup node dist/index.js > bot.log 2>&1 < /dev/null &   # survives the tool shell
```

A healthy start logs, in order: `Redis connected`, `Logged in as DIH Dev#5813`, the migration
summary (`Skipping …` for every applied file), `Synced guild: DeeLY's test server`, then

```
[REGISTER] Registered 10 commands globally
[REGISTER] Cleared the guild-scoped commands of guild <dev-guild-id>
```

Ten = `/price`, `/graph item`, `/trades`, `/watch`, `/unwatch`, `/watchlist`, `/digest`, `/vault`,
`/insight`, `/help`. Only the global set is written: registering the same names on a guild as
well makes Discord list each command twice in the picker. Global propagation takes up to an
hour, so a new command may show up late on a client that cached the old list.

To test a new command _now_, register it on the guild for the duration of the test and clear it
afterwards (guild scope is instant, global is not):

```bash
curl -X PUT -H "Authorization: Bot $DISCORD_TOKEN" -H "Content-Type: application/json" \
  --data @body.json "https://discord.com/api/v10/applications/$DISCORD_CLIENT_ID/guilds/$DISCORD_GUILD_ID/commands"
curl -X PUT -H "Authorization: Bot $DISCORD_TOKEN" -H "Content-Type: application/json" \
  --data "[]" "https://discord.com/api/v10/applications/$DISCORD_CLIENT_ID/guilds/$DISCORD_GUILD_ID/commands"
```

The `body.json` must carry only `name`, `description`, `type` and `options`: copying a registered
command verbatim fails with `APPLICATION_COMMANDS_INVALID_ID`, because it carries its own id.

`bot.log` is gitignored. Only one instance may run per token: a second `node dist/index.js` with
the same token makes Discord drop the first session. Look for the running pid before starting
another (`pgrep -af "[n]ode dist/index.js"` — the bracket keeps `pkill`/`pgrep` from matching its
own command line).

## 2. Two ways to interact, and what each is for

| Need                                                 | Use                                                                                                   |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Invoke a slash command, open a modal, type a message | the **user** session — a normal Discord client (this repo's sessions use the chrome-devtools browser) |
| Read what the bot posted, read its DMs, server admin | the **bot** session — the Discord MCP, or the REST API with the bot token                             |

A bot cannot invoke a slash command: Discord has no API for it. Only a user can.

## 3. Driving a slash command in the user session

The picker is the only reliable path. Typing the text and pressing Enter without a picker row
selected sends the literal text as a chat message (this produced a stray `/` in `general`).

1. Focus the message box and type `/` then a **prefix** (`pri`, `gra`, `buy`, `hel`).
2. **Click the picker row** of this bot (the row whose label carries `DIH`). Enter on its own
   does not reliably select it.
3. A command with a subcommand (`/graph`) inserts `/graph item` directly, because `item` is the
   only subcommand.
4. Type the option value; autocomplete from the catalogue answers within a second. Click the
   row.
5. `Enter` sends.

**Ephemeral replies are invisible to everything except the invoking user.** They are not in the
channel history and not in the Discord REST API. To read one, query the invoking session's DOM for
the last message node and take its text:

```js
[...document.querySelectorAll('[id^="chat-messages-"]')].slice(-1)[0].innerText;
```

## 4. What each command must produce (observed)

### `/help` — ephemeral

Observed 2026-11-14 20:11 (after the footer fix):

```
Dee IdleClans Market
Commands
 Market
/price <item> — sell price, buy order and trade averages
/graph item <item> — a 24h sell-price trend
/watch <item> — arm a DM price alert
/unwatch <item> — remove a price alert
/watchlist — the items you watch, with their sell price
 Server
/digest #channel — post the market digest in a channel
 Share
Add Dee IdleClans Market to your server
5 uses per minute per command · only the digest posts publicly
Only you can see this
```

The brand appears once, in the author line; the title is `Commands`. The footer must not claim
every reply is private — `/digest` posts in the channel.

### `/price` — ephemeral

Observed for Teak log on 2026-11-14 19:50:

```
Dee IdleClans Market
Teak log
Sell price 115g · 20,367 units
Buy order 56g · 1,302 units

trade avg 1d 60g · 7d 89g · 30d 74g · 413,182 traded (1d)
Sell prices · snapshot 12:49 UTC
Only you can see this
```

The card carries four buttons unless it is muted (nothing to quote): `Watch below` and `Watch above`
open the `/watch` form on that item, already filled with its current sell price and that direction;
`Sell & buy orders` opens the separate ephemeral sell & buy orders card (see §12); `Post to channel`
as on `/graph item`. The watch buttons spend the `/watch` bucket and the other two spend the
`/price` bucket (5 a minute each). A muted card carries none of them, because there is nothing to
post and no price to compare against.

`sell price` is the ask and `buy order` is the bid; the unit count beside each is the depth on
that side. A side with no order prints `No sell order right now.` / `No buy order right now.`,
never `0g`. Both sides empty turns the card muted (`No sell order and no buy order right now.`).
The trade averages are a separate line and are never compared with either side of the book.

### `/graph item` — ephemeral

Observed for Teak log on 2026-11-14 22:58:

```
Dee IdleClans Market
Teak log — 24h
now    108g
low    56g
high   120g
change +92.9%

trade avg 1d 60g · 7d 90g · 30d 74g · 428,819 traded (1d)
Sell prices · snapshot 15:57 UTC · 24h, 324 snapshots
Only you can see this
```

Above the block sits the chart: a 480x110 PNG attached as `price.png`, named by the embed as
`attachment://price.png`, drawn from `price_snapshots` asks over 24h, oldest first. It is encoded
with `zlib` and the PNG chunk format — no chart library, no renderer, no upload service. `0`
prices are dropped before drawing, because `0` means "no sell order". A day that moved under 2%
prints `Nearly flat: … to … in 24 hours.` and attaches no image, because a flat line hides the
fact it is meant to show. One snapshot prints `Only one sell price recorded in the last 24
hours…`; no snapshot turns the card muted. The footer counts the snapshots actually drawn, so a
short history is visible instead of implied.

**Controls, added 2026-11-17.** Under the card sit a range select menu (`Range: 24h`, options
`24 hours` / `7 days` / `30 days`, the current one marked default) and a `Post to channel` button.

- Picking a range edits the same message in place: title and footer follow the range, and the old
  PNG is replaced rather than stacked under the new one.
- `Post to channel` posts the same card to the channel with a muted `-# requested by @you` line,
  and the ephemeral reply becomes `Posted in <#channel>.` (`<#id>` renders as the channel name,
  no `#`). A second click within a minute answers `Posted that one a moment ago.`; without
  `Send Messages` in the channel it names that permission and posts nothing.
- Both controls spend the command's own 5-per-minute bucket, so the sixth interaction in a minute
  answers `Slow down.` (the menu answers it ephemerally; the card is untouched).
- The custom id carries the item id and range, so both keep working after a bot restart. A restart
  also forgets the one-post-a-minute memory, so one duplicate post is possible right after one.

**Verified live 2026-11-17 11:10-11:17 UTC+7** in `DeeLY's test server` `#general`, driven over CDP
(real key events into the composer, DOM clicks for the components):

| Surface                | Action                      | Observed                                                                             |
| ---------------------- | --------------------------- | ------------------------------------------------------------------------------------ |
| `/price Teak log`      | send                        | `Sell price 88g · 94,496 units` / `Buy order 58g · 12,987 units` + `Post to channel` |
| `/price`               | click the button            | public post with `-# requested by @HRD Dee`, ephemeral becomes `Posted in general.`  |
| `/price`               | click again inside a minute | `Posted that one a moment ago.`, nothing posted                                      |
| `/graph item Teak log` | send                        | `Teak log — 24h`, select reading `24 hours`, `Post to channel`                       |
| `/graph item`          | pick `7 days`               | same message re-rendered: `Teak log — 7d`, `(edited)`, one chart, no second message  |
| `/graph item`          | click the button            | `Posted in general.` + public card `requested by @HRD Dee`                           |

> **Historical note:** this 2026-11-28 check predates the split watch buttons and the Offer book;
> the current row reads `Watch below`, `Watch above`, `Sell & buy orders`, `Post to channel` (see §12).

**Watch price button — driven live on the dev guild 2026-11-28.** The card carried both buttons
(`Post to channel`, `Watch price`); the click opened the form titled `Teak log` with `66` in the
threshold field and an empty direction field whose placeholder is `below`; saving it answered
`Alert armed — Teak log`, the item showed up in `/watchlist`, and `/unwatch` removed it. Still
unrun: the six-clicks-in-a-minute limiter ca and the no-quote card.

| Surface                           | Action                                    | Expected                                                                                         |
| --------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `/price Teak log`                 | click `Watch price`                       | the `/watch` form opens titled `Teak log`, sell price filled with the card's ask, nothing posted |
| `/price`                          | save the form with a lower threshold      | ephemeral confirmation for `Teak log`; the same item appears in `/watchlist`                     |
| `/price` on an item with no quote | send                                      | `No sell order and no buy order right now.`, **no** buttons                                      |
| `/price`                          | click `Watch price` six times in a minute | sixth answers `Slow down.` ephemerally, no form                                                  |

One `/graph item` invocation at 11:09 failed with `Unknown interaction` (10062) because the ack
arrived after the 3 s window — the composer was still mid-autocomplete when Enter landed. Re-sent
after the picker settled, it answered normally; treat it as a driver artefact, not a bot defect.

Replaced the same day: the first version drew 48 block characters in a fence. Two problems
surfaced in the client — stacked `█` rows leave a gap at Discord's line height (a multi-row plot
reads as floating bars) and a 48-column line wraps on a phone, which breaks the alignment a
fence exists for.

### `/watch` — ephemeral, modal

Type `/watch`, pick the item. The modal must open **instead of** a deferred reply (a deferred
interaction cannot show a modal). It carries two fields: direction (`below` / `above`) and a
threshold pre-filled with the current ask. Submitting a valid positive integer stores a row in
`watchlists` and answers with a confirmation embed. A threshold equal to the current ask must NOT
fire an alert on the next run — the comparison is strict.

### `/unwatch` — ephemeral

Removes the row(s) for the item; "not found" is also ephemeral.

### `/watchlist` — ephemeral

Lists the user's alerts with the current sell price and a select menu (max 25). Choosing an
entry deletes that watchlist row through the select-menu handler in `src/index.ts`. A blocked DM
shows as `DM blocked — enable DMs to receive alerts`; the bot never posts a public fallback. The
empty state is a muted embed that points at `/watch`.

### `/digest #channel` — ephemeral

Who may run it is decided by Discord: `ManageGuild` is the default and a role override in
Server Settings → Integrations replaces it (Horde allows the `Guildmaster [Idle Clans]` role). The
handler does not re-check the permission, so test both sides: a member the server allowed
succeeds, a member it did not allow never sees the command. It writes one row into `digest_channels` — the single-channel columns of `guild_settings`
were dropped in migration 011. The
digest job then posts on its own schedule and logs
`[DIGEST] market digest posted {"guildId":…,"channelId":…,"items":N}`; the post carries
`flags: 4096` so it does not ping.

### `@DIH` mention — public

Reply with the showcase embed (feature bullets, "Add to server" button, wiki button) and
`flags: 4096` so it does not ping. The message must come from a **user**: the bot ignores
bot-authored messages.

## 5. Known pitfalls

| Symptom                                                                          | Cause                                                                                        |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| A stray `/` or the command name posted as a chat message                         | Enter was pressed without clicking the picker row. Use the prefix, then click the row.       |
| The command is inserted but not sent                                             | a command with options needs the final Enter after the option row is chosen.                 |
| No reply, no error in `bot.log`                                                  | an ephemeral reply exists but is only visible in the invoking user's client.                 |
| A new command is missing from the picker                                         | global propagation takes up to an hour; register it on the guild for an instant test.        |
| A command appears twice in the picker                                            | the same names were written both globally and on the guild. Clear the guild copy.            |
| `Discord login failed: Used disallowed intents` (any client using the bot token) | the bot keeps MessageContent and ServerMembers OFF; the client must not request them either. |
| `SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string`             | `DATABASE_URL` is missing/empty in the process env.                                          |

## 6. Control checks run live (2026-11-17, second pass)

The three branches below were confirmed on the real surface in `DeeLY's test server`, driving the
composer with real key events and the components with DOM clicks (`DeeLY's test server`,
`#general`). Results, not intentions:

| Check                  | How                                                                                                   | Observed                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 5-per-minute bucket    | six `/price` invocations inside one minute as the same user                                           | sixth answers `Slow down. Try again in 37s.`; no reply is delivered for it |
| `Send Messages` denied | deny the `DIH` role **Send Messages** on `#general`, then click `Post to channel` on an existing card | `I need Send Messages in this channel to post there.`, nothing posted      |

Two facts learned that the earlier text had wrong, or did not know:

- **An ephemeral refusal still reaches the invoker while `Send Messages` is denied.** The old note
  guessed the reply itself would fail. It does not: the reply is part of the interaction response
  path, not a channel message, so the copy is visible and the check is testable in place.
- **A component on an old ephemeral expires before the 15-minute token window suggests.** A click
  on the 4:29 card at 4:37 answered `Unknown interaction` (10062) at `deferReply`, logged as
  `[/<command>] Error <id>` and `Failed to reply to interaction`. Re-send the command rather
  than re-clicking a stale card.

Side effect to undo by hand after testing this: adding a role overwrite **unsyncs the channel from
its category**. Automatic `Sync Now` clicks did not take in the headless client -- right-click the
channel -> `Edit Channel` -> `Permissions` -> `Sync Now` restores inheritance. The permission
matrix was **not** restored: `GET /channels/<dev-channel-id>` on 2026-11-18 still returns one
overwrite, role `DIH`, `deny = 2048` (`Send Messages`), so the bot cannot post in `#general` and
the next share check has to run in `#digest` (inherits the category, no overwrites) until someone
clears it. The bot cannot clear it itself: the role carries `Send Messages` + `Attach Files` only,
so `PATCH` answers `Missing Permissions`.

Still not exercised live, kept as a note rather than a promise: six _valid_ invocations (four of
the six above spent the bucket on invalid input, which still counts), and the menu path's
`graph:range` refusal under rate limit.

## 6.1 `/graph` redraw checked live (2026-11-18)

Same test server, same driver. The bot was rebuilt from `develop` and restarted before the pass, so
these are the shipped bytes.

| Check       | How                                                         | Observed                                                                                                                                                                         |
| ----------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 24h card    | `/graph item: Pine log` (400+ snapshots, min 76g, max 254g) | `now 226g / low 76g / high 254g`, `Scale cut at 84g - 97 samples above.`, `No sell price 12:42-13:56 UTC.`, footer `24h, 409 snapshots`, 480x110 PNG attached                    |
| 7d card     | range menu -> `7 days` on that card                         | re-rendered **in place** (same message, one attachment): `Daily range bars, one per UTC day; the line joins the closes.`, `Priced days: 4 of the last 7.`, `last day 2026-11-16` |
| 30d card    | range menu -> `30 days`                                     | same card: `Priced days: 4 of the last 30.`, attachment replaced, no second card                                                                                                 |
| flat card   | `/graph item: Bronze helmet` (218g all day)                 | `Nearly flat: 218g to 218g in 24 hours.`, local range and gap note still printed, **no image**                                                                                   |
| no snapshot | `/graph item: Raw roach` (no priced row in 24h)             | `No sell price in the last 24 hours. The item may have no sell order.`, footer `no snapshot yet`, no image                                                                       |
| share       | `Post to channel` from `#digest`                            | public card with `-# requested by @HRD Dee`, ephemeral becomes `Posted in #digest.`, PNG attached                                                                                |
| log         | `docker compose logs` over the pass                         | 0 `ERROR`, 0 warnings across six interactions                                                                                                                                    |

Defect this pass found and closed: the polyline stepped along x only, so a fall from 84g to 76g
(25 rows in one column) painted its two end points and nothing between them -- the shipped card
read as disconnected dashes. Fixed in `3efb117` (`steps = max(|dx|, |dy|)`); the test walks the rows
between two columns and fails against the old loop. Re-rendered live afterwards: one continuous
line across the plateau, the dip and back, with the four real outages (43/25/74/30 min) as holes.

## 6.2 `/graph` on the renderer checked live (2026-11-18, later pass)

The card posts a PNG drawn in-process from the game's trade history (`ui/chartHistory.ts`), and the
encoder stays as the fallback. The bot was rebuilt from `develop` and restarted before the pass.
Driven in `#digest` (an ephemeral card, so nothing hit the channel): `/graph` autocomplete, click
the command, type `Pine log`, pick the item, Enter.

| Check    | How                                                         | Observed                                                                                                                                                                                                                                                                                                            |
| -------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 24h card | `/graph item: Pine log`                                     | `now 100g / low 76g / high 254g`, `Scale cut at 100g - 108 samples above.`, `No sell price 17:36-01:19 UTC.`, footer `24h, 432 snapshots`, 512x203 PNG (760x300 rendered) whose text reads `Pine log - 24h`, `scale cut at 100g - 108 above`, axes `Price (g)` 76-100 and `On sale` 0-40,000, hour ticks 3 AM-12 AM |
| 7d card  | range menu -> `7 days`                                      | re-rendered in place: day ticks `Nov 12-Nov 17`, `Day range` bars + `Sell price` line, `Priced days: 5 of the last 7.`, `last day 2026-11-17`                                                                                                                                                                       |
| 30d card | range menu -> `30 days`                                     | same card: `Priced days: 5 of the last 30.`, x axis spans the priced days only                                                                                                                                                                                                                                      |
| fallback | in-container probe with the endpoint pointed at a dead port | renderer returned `null` in 179 ms, local encoder still produced `price.png`; `graph.test.ts` asserts the attachment when the renderer mock returns null                                                                                                                                                            |
| log      | `docker compose logs` over the pass                         | 0 `ERROR`, no renderer warning: every render answered                                                                                                                                                                                                                                                               |

Reference image for the shape the user asked for: Idle Clans Tools posts `item-trend.png`, 512x238,
three series on two axes over 30 days (average price, trades, units on sale) plus a summary block.
That is a live Highcharts page on their site, not an image render; the bot output is a PNG of the
same idea. Our equivalent is one price series plus units on sale, with every number already in the
card text.

## 7. Full command pass + data audit (2026-11-21)

Whole surface on the live bot (`docker compose ps`: bot, postgres, redis all `healthy`), driven in
`#digest` of `DeeLY's test server`. Every reply below was ephemeral except the two that are meant
to be public (`Post to channel`, the `@mention` showcase).

### 7.1 Data audit — the database against upstream

| Check                              | How                                                                                                                   | Observed                                                                                                                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Latest poll vs upstream            | newest `price_snapshots` poll compared field by field with `query.idleclans.com/api/PlayerMarket/items/prices/latest` | `db=631 upstream=631`, no missing or extra id, **0** mismatch on `ask`, `bid`, `ask_volume`, `bid_volume`; snapshot 72 s old                                                |
| `0` means "no offer"               | count in the latest poll, then `/price` on a row with `ask=0`                                                         | `ask=0` on 22 rows, `bid=0` on 45, no `NULL`s; the command printed `No sell order right now.` and `Buy order 800,000,000g · 1 unit`                                         |
| Tradeable comes from the catalogue | `items.tradeable` against the quoted set                                                                              | `tradeable=false 333`, `tradeable=true 676`, 631 quoted → **45** tradeable but unquoted                                                                                     |
| `price_daily.samples`              | `sum(samples)` against raw rows with `ask>0`, per day                                                                 | `2026-11-17` 255,875 = 255,875; `2026-11-18` 157,224 = 157,224                                                                                                              |
| Missing days                       | raw rows per day                                                                                                      | no raw rows for 11-19/11-20 (bot off) → no daily rows; nothing to roll up                                                                                                   |
| Poll cadence                       | `distinct captured_at` per hour                                                                                       | 27-31 polls/hour while the host is awake (≈2 min); the 09:01→10:52 UTC hole is host suspend, not the poller (`PM: suspend entry/exit` at 16:01–16:31 and 16:31–17:48 local) |
| Stale guard                        | digest tick inside that hole                                                                                          | `WARN [DIGEST] market digest skipped: the snapshot is stale {"capturedAt":"2026-11-21T09:01:29.956Z"}` — it refused a 2 h old snapshot instead of posting it                |
| Poll failure                       | two failed upstream fetches after resume                                                                              | `ERROR [MARKET] market poll failed: the market API request failed, keeping the previous snapshot` at 10:50:29 and 10:56:29 UTC; no crash, previous snapshot kept            |

### 7.2 Every command, observed

| Command             | How                                            | Observed                                                                                                                                                                                                                                              |
| ------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/price`            | item `Pine log`                                | `Sell price 74g · 10,827 units`, `Buy order 57g · 5,001 units`, `trade avg 1d 68g · 7d 67g · 30d 68g · 153,824 traded (1d)`, `snapshot 11:06 UTC`; DB at 11:08 UTC held `ask=74 ask_volume=10827 bid=57 bid_volume=5001`                              |
| `/price` off-market | item `Otherworldly Leather Trousers` (`ask=0`) | `No sell order right now.`, `Buy order 800,000,000g · 1 unit`                                                                                                                                                                                         |
| `/graph item` 24h   | item `Pine log`, default range                 | `now 74g / low 74g / high 77g / change -1.3%`, `The window holds 6.2 h of quotes, so change is measured over that span.`, `No sell price 09:01–10:52 UTC.`, footer `snapshot 11:18 UTC · 24h, 132 snapshots`, image `Pine log — 24h` rendered 512×203 |
| `/graph item` 7d    | range menu → `7 days`                          | re-rendered in place (`(edited)`): `Pine log — 7d`, `Daily range bars, one per UTC day; the line joins the closes.`, `Priced days: 5 of the last 7.`, `last day 2026-11-18`, image 512×203                                                            |
| `Post to channel`   | button on the 7d card                          | public card `requested by @HRD Dee` with the same body and image                                                                                                                                                                                      |
| `/watch`            | item `Pine log` → modal                        | modal `Watch Pine log`, threshold prefilled `74`; submitted `below` → `Alert armed — Pine log`, `A DM when the sell price  falls below 74g.`, `Sell price now 74g`                                                                                    |
| `/watchlist`        | no options                                     | `Your watchlist is empty` before; after `/watch`: `Pine log — below 74g · sell price 74`                                                                                                                                                              |
| `/unwatch`          | item `Pine log`                                | `Alert removed — Pine log`, `No DM will fire for this item.`; `watchlists` went 1 → 0                                                                                                                                                                 |
| `/digest list`      | no options                                     | `Every 60 minutes · 1 channel subscribed.`, `#digest — last digest 10:53 UTC`                                                                                                                                                                         |
| `/vault list`       | no options                                     | `0 of 5 channels subscribed · 0 clans.`, `No channel follows a clan vault yet.`                                                                                                                                                                       |
| `/help`             | no options                                     | all eight commands grouped Market / Server / Clan vault, `Access is set in Server Settings > Integrations · one channel per server`, `5 uses per minute (except /help) · digest and vault post publicly`                                              |
| `@mention`          | `@DIH pine log`                                | public showcase `Idle Clans market intel`, `Free · every answer comes from the same 2-minute snapshot.`, `Add to server` / `Community server` links — a pitch, not an item answer, which is the designed behaviour                                    |

### 7.3 Findings from this pass

1. **The daily card calls the last close `now`.** `graph.ts:304` takes `closes[closes.length - 1]`
   and line 311 prints it as `now`, so the 7d card read `now 99g` while the live ask was `74g`.
   The footer names the day (`last day 2026-11-18`), but the word `now` is the wrong word for a
   close. **Fixed 2026-11-21** — the row now reads `close`, and the card carries the buy side
   (`buy`, `spread`) off `price_daily.bid_close`; see §7.5.
2. **`trade avg 0g` for an item that never traded.** `theme.ts:105` prints whatever the game
   published; for an item with no trades the game publishes `0`, so the card read
   `trade avg 1d 0g · 7d 0g · 30d 0g · 0 traded (1d)`. A zero average reads like a traded price
   of zero, which is the `0 = no offer` hazard applied to the trade series.
3. **Double space in the `/watch` confirmation** (`watch.ts:166`): `the sell price  falls below`.
4. **`AGENTS.md` lists `/price-list` as one of this bot's commands.** `src/commands/` holds eight
   and `registerCommands.ts` registers those eight; `/price-list` in this guild belongs to the
   `Phoenix` bot. `## 2` of this file already had the right count.

### 7.4 Not exercised in this pass

`/digest add`, `/digest remove`, `/digest interval`, `/vault add`, `/vault remove` — all
state-changing and Manage-Server gated. `digest_channels` held 2 rows and `vault_channels` 0 at
the end of the pass, so nothing was left subscribed by the test.

## 7.5 Chart v2 re-check (2026-11-21)

Driven in `#digest` on the rebuilt image, item `Pine log`, one invocation and then the range
select twice. Nothing was posted to the channel.

| Step                      | How                                                       | Observed                                                                                                                                                                                                                                            |
| ------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 24h card                  | `/graph item: Pine log`                                   | `sell   69g` / `buy    57g` / `spread 12g (17%)` / `low    69g` / `high   77g` / `change -8.0%`; `The window holds 10.3 h of quotes…`; `No sell price 09:01–10:52 UTC.`; footer `24h, 256 snapshots`; image 512×203 with a visible break at the gap |
| 7d card                   | range select → `7 days`                                   | re-rendered in place: `close  99g` / `buy    55g` / `spread 44g (44%)` / `low    51g` / `high   254g`; `Priced days: 5 of the last 7.`; `last day 2026-11-18`                                                                                       |
| 30d card                  | range select twice → `30 days`                            | `Pine log — 30d`, `change -1.0%`, `Priced days: 6 of the last 30.`, same image size                                                                                                                                                                 |
| `price_daily.bid_close`   | `SnapshotStore.dailyHistory(122, 7)` inside the container | three rows carried `bidClose` 42 / 42 / 43 against closes 82 / 43 / 91 — the buy row is real data, not a stub                                                                                                                                       |
| Type at the reader's size | the delivered 512 px WebP, read directly                  | title, legend (`Sell price`, `Day range`, `Units on sale`), `Price (g)`, `On sale` and the x labels all legible; nothing unreadable                                                                                                                 |
| Legend / x-label spacing  | bottom-left crop at 4×                                    | two separate rows with a ~5 px gap at 512 px — tight, **no glyph collision**, so the layout was left alone                                                                                                                                          |
| Renderer timeout          | `[GRAPH] chart image: the renderer gave no image`         | one QuickChart call timed out at 2.5 s and the local encoder produced the PNG; the card still rendered                                                                                                                                              |

Two notes for whoever repeats this. A select driven with synthetic `dispatchEvent` clicks fires
the handler more than once, and the second call hits `10062 Unknown interaction` — that error in
the log is the test driver, not the bot; a single trusted click or `Enter` renders fine. Not
exercised here: an item whose name is long enough to wrap the title, and a 24h card for an item
with no buy order at all.

## 7.6 Wording pass after an owner read (2026-11-21, later)

The owner read the delivered 30d image and asked what the window meant. The card said `30d` while
the axis ran Nov 12 → Nov 18, so the title and the picture disagreed.

| Step                        | How                                               | Observed                                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 24h card                    | `/graph item: Pine log` on the rebuilt image      | `Pine log — sell price, last 24 hours`, image 512×203 with caption `10.8 h of quotes in this 24 h`; the axis now runs the full 24 h, so the suspend gap is a blank half rather than a shorter series                        |
| 30d card                    | range select → `30 days`                          | `Pine log — sell price, last 30 days`, caption `6 of the last 30 days priced`, axis `Oct 22 → Nov 21`, legend `Sell price` / `Day low–high`; the six priced days sit in the right fifth, which is the truth about the table |
| fence                       | same card                                         | `Each bar is that day’s low to high; the line is that day’s close.` replaced `Daily range bars, one per UTC day; the line joins the closes.`                                                                                |
| renderer after the IPv6 fix | `docker compose exec -T bot node -e 'fetch(...)'` | `2606:4700:20::…` gave `ENETUNREACH`; with `NODE_OPTIONS=--dns-result-order=ipv4first` the same POST answered 200 / 13,424 B in 1.4 s, and the next live card came back 512 wide instead of the 480×110 local PNG           |

## 7.7 Dense axis (2026-11-22)

| Step            | How                                      | Observed                                                                                                                                                                                                            |
| --------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 30d card        | `/graph item: Pine log`, range `30 days` | `Pine log — sell price, last 30 days`, caption `7 of the last 30 days priced`, axis `Nov 12 → Nov 21` (nine days, not thirty), seven bars: dense and readable where the pinned-axis build showed a blank panel      |
| 24h card        | default range                            | `19.0 h of quotes`, `No sell price 16:07–23:27 UTC.`, image 512×203 with the step break drawn at the hole                                                                                                           |
| stale-card trap | first read after a rebuild               | the ephemeral card fetched at 23:26Z was rendered by the **pre-rebuild** image (dist mtime 00:07Z) and still showed the old axis. Check the card's snowflake time against the image build before believing a render |

## 7.8 Chart v3 — the game's own series, checked live (2026-11-23)

`/graph` now draws the history endpoint's average traded price per bucket, at 900×260, by the
in-process encoder. The bot was rebuilt from `develop` (`0f9bed4`) and restarted before the pass
(commands re-registered globally, 8 commands). Driven in `#general` of `DeeLY's test server` with
the bot token, page 3 of the CDP session.

| Check       | How                                         | Observed                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 24h card    | `/graph item: Coal ore`, default range      | `Coal ore — average traded price, last 24 hours`, `Average traded price per 30 minutes; the bars are units traded.`, `+0.0% over 24 hours · traded 144g to 150g`, fence `last 145g / low 144g / high 150g / volume 14.42m units`, `49 buckets of 30 minutes · 2026-11-22 00:30 → 2026-11-23 00:30 UTC`, footer `Traded prices · 30 minutes buckets · last 2026-11-23 UTC`, PNG attached (512×148) |
| 1y card     | range select → `1 year`                     | same message re-rendered in place: `last 1 year`, `Average traded price per 1 week`, `+9.0% over 1 year · traded 99g to 190g`, `last 146g / low 99g / high 190g / volume 4.78b units`, `53 buckets of 1 week · 2025-11-20 → 2026-11-19 UTC`, new attachment 512×148                                                                                                                               |
| 7d card     | range select → `7 days`                     | `last 7 days`, `-1.4% over 7 days · traded 143g to 150g`, `last 144g / low 143g / high 150g / volume 93.41m units`, `29 buckets of 6 hours · 2026-11-16 → 2026-11-23 UTC`, attachment replaced                                                                                                                                                                                                    |
| 30d card    | range select → `30 days`                    | `last 30 days`, `-1.4% over 30 days · traded 143g to 153g`, `last 144g / low 143g / high 153g / volume 442.97m units`, `31 buckets of 1 day · 2026-10-24 → 2026-11-23 UTC`                                                                                                                                                                                                                        |
| site parity | `idleclans.com/market/31` against the cards | 1y: site `+9.0% over 1y`, `traded 99 to 190`, `volume 4.78b`, 53 points — identical. 1d: site `0.0% over 24h`, `traded 144 to 150`, 49 points — identical. 30d: traded range `143–153` on both; the percentage differs because the window rolls (the site row is cached 8–14 min behind)                                                                                                          |
| image       | downloaded the attachment                   | 512×148 lossless WebP: amber line 2 px over the panel wash, slate volume bars at 60% of the step, no text, no axis — the vendor page's information design                                                                                                                                                                                                                                         |

Two driver notes. The range select needed a synthetic `pointerdown`/`click` pair (the CDP click tool
timed out on a screenshot mid-pass); the card text reads stale for up to ~3 s after the click until
the fetch lands, so poll for the new title rather than reading once. And the first attempt typed
`1y` into the range option, which Discord's static choice list rejected — the item stayed selected
and the default 24h was sent.

## 7.9 `/vault add` name check (2026-11-28)

The command used to accept any string and subscribe it, so a typo became a subscription that
404'd on every poll and never posted. `vault_channels` on the dev database carried exactly that
row: `HRDDee` — a member name, not a clan — 404ing every five minutes. The `clan` option was
also a picker fed from the guild's own subscriptions, which is empty for the one case `add`
exists for: a clan the server does not follow yet.

| Case                                | Observed                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `add clan:DeeCrop channel:#vault`   | `The game has no vault log for a clan named **DeeCrop**. The name must match the capital letters exactly. Nothing was subscribed.` — `vault_channels` unchanged at 2 rows |
| `add clan:deecorp channel:#vault`   | same refusal naming `deecorp`; the game's log endpoint 404s on the lower-case spelling while `DeeCorp` answers 200                                                        |
| `add clan:DeeCorp channel:#vault`   | `Clan vault on — #vault`, `The vault of DeeCorp posts in #vault.` — the existing subscription returned, no duplicate row                                                  |
| Game unreachable (`/Clan/logs` 503) | covered by unit test only: the add goes through and `WARN clan check failed, subscribing anyway` is logged, because the poll can pick the clan up later                   |
| Typing the clan                     | the option takes free text; Enter confirms `DeeCrop` with no choice list open, which is the point of dropping the picker                                                  |

The check costs one request per add to `/Clan/logs/clan/<name>?limit=1`. The game has no endpoint
that lists clans, so "no vault log" and "no such clan" arrive as the same 404 and the message says
exactly that rather than claiming the clan does not exist.

## 7.10 UX/UI sweep across every command (2026-11-28)

A design pass read all eight commands, the two scheduled posts and the alert DM, and the docs
that describe them. The sweep fixed what the code and the docs disagreed about, and pinned the
copy it introduced.

Driven live on the dev guild after a rebuild (`npm run dev:stack -- --build`), one invocation each:

| Surface              | Observed                                                                                                                                                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/help`              | garage: `/digest remove #channel`, `/insight remove #channel · /insight list`, `/insight interval <hours> — … 1, 2, 4, 6, 12 or 24 hours`, `/vault add <clan> #channel`, `Price alerts arrive by DM: enable DMs from this server.`, footer `5 uses per minute per command (except /help)`, `up to 5 channels per server` for the vault |
| `/watchlist` (empty) | muted card `Your watchlist is empty`, `Use /watch to arm a price alert. It arrives in a DM when the sell price crosses your threshold.`                                                                                                                                                                                                |
| `/digest list`       | `Every 1 hour · 1 channel subscribed.`, `#digest — last digest 28 Nov, 11:45 UTC` (day and clock, not a bare clock)                                                                                                                                                                                                                    |
| `/insight list`      | `1 channel subscribed.`, `#todo — every 4 hours · no insight sent yet` (a `· N findings waiting` segment appears only when something is pending)                                                                                                                                                                                       |
| `/vault list`        | ` 1 of 5 channels subscribed · 2 clans.`, `#vault · DeeCorp — last post 28 Nov, 07:56 UTC`, `#vault · HRDDee — nothing posted yet`                                                                                                                                                                                                     |

Not driven live in this pass, because they need an event rather than a command: the digest post's
row (now `avg 750g → now 812g  (+8.3%)`, so the arrow has two named ends and cannot be read as
the game's `trade avg` line below it), the alert DM, and the watch modal's already-crossed line.
All three are pinned by unit tests (`MarketDigest.test.ts`, `AlertDispatcher`, `watch.test.ts`).

One client-side note: after commands are re-registered, a Discord tab that has been open keeps the
old command ids and answers `This command is outdated, please try again in a few minutes`; a reload
clears it. Not a bot error.

### The watch direction moved out of the form (2026-11-28, same day)

A modal offers text inputs only, so asking for `below`/`above` in one meant a typo could arm an
alert that never fires. The direction is now a command choice, and the price card carries one
button per direction:

| Case                                                       | Observed                                                                                                                         |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `/price Teak log`                                          | three buttons: `Watch below`, `Watch above`, `Post to channel`                                                                   |
| click `Watch above`                                        | form titled `Watch Teak log` with exactly one field, `Alert when the sell price rises above`, prefilled `70`                     |
| submitted `70`                                             | `Alert armed — Teak log`, `A DM when the sell price rises above 70g.`, `Sell price now 70g`                                      |
| `/watch`                                                   | two options, `item` (autocomplete) and `direction`, whose choices read `falls below the threshold` / `rises above the threshold` |
| `/watch item:Teak log direction:falls below the threshold` | same single-field form, label `Alert when the sell price falls below`                                                            |
| `/unwatch item:Teak log`                                   | `Alert removed — Teak log`, `No DM will fire for this item.`                                                                     |

A card drawn before this change keeps working: its button carries no direction, so the form opens
with the old typed `Direction: below or above` row (`price.test.ts` pins both shapes).

## 7.10 Release 1.8.0 driven live on production (2026-11-30)

The deploy at `88954e5` was driven in the HORDE server (`1150269874514440294`) as the owner, so
this pass checks the shipped build rather than a dev rebuild. Chart v4 draws the average line
alone, and `/insight` has its own vocabulary.

| Check                       | How                                               | Observed                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 30d chart                   | `/graph item: Coal ore`, range `30 days`          | `Coal ore — average traded price, last 30 days`, legend line `Line: average traded price · Bars: units traded`, `-0.7% over 30 days · traded 142g to 151g`, fence `last 145g / low 142g / high 151g / volume 428.30m units`, `31 windows with trades · 2026-10-31 → 2026-11-30 UTC`, footer `Traded prices · one point per 1 day · last 2026-11-30 UTC`, PNG 512×148, alt text `Average traded price of Coal ore over the last 30 days; bars are units traded.` |
| price card                  | `/price item: Coal ore`                           | `Sell price 147g · 9,461 units`, `Buy order 144g · 296,610 units`, `trade avg 1d 144g · 7d 145g · 30d 146g · 15,504,136 traded (1d)`, `Sell prices · snapshot 13:52 UTC`, buttons `Watch below` / `Watch above` / `Post to channel`                                                                                                                                                                                                                             |
| help                        | `/help`                                           | `/insight preview [item] — the insight cards of the latest built day, without posting them` is listed                                                                                                                                                                                                                                                                                                                                                           |
| subscribe                   | `/insight add channel:#「💡」idle-market-insight` | `Insights on — #「💡」idle-market-insight`, `Insights post in #「💡」idle-market-insight, at most every 4 hours. They never push a notification.`, `Quiet days mean no claim was strong enough to post, or the cap or cooldown held them.`, `/insight list shows whether I can still post here.`, `A server can subscribe at most 1 channel.`; `insight_channels` gains one row, `interval_min 240`, `max_cards_per_day 2`                                      |
| list                        | `/insight list`                                   | `1 channel subscribed.`, `#「💡」idle-market-insight — every 4 hours · no insight sent yet`                                                                                                                                                                                                                                                                                                                                                                     |
| cadence                     | `/insight interval hours:6`, then `4`             | `Insights post at most every 6 hours in this server.`, then `… at most every 4 hours …`; the choice list is `1, 2, 4, 6, 12, 24`, so 5 is not offered                                                                                                                                                                                                                                                                                                           |
| preview on unbuilt features | `/insight preview`                                | `The features of 29 Nov are not built yet, so there is nothing to show.` — expected: `item_features` and `trade_buckets` were empty at release, since the trade pass runs 22:00–06:00 UTC only and production had been 72 commits behind                                                                                                                                                                                                                        |
| stale gateway               | any command                                       | `The application did not respond` in the client, `WARN [REPLY] … {"error":"Unknown interaction"}` in the container log and `ERR_CONNECTION_CLOSED` in the tab; a page reload cleared it. Not a handler fault                                                                                                                                                                                                                                                    |

Two driver notes. A command with no options needs **two** Enters: the first completes the name into
the composer, the second sends it. And an inline ephemeral reply stays in the transcript, so read
the newest article rather than the first match.

## 8. Smoke pass after the repository/runner refactor (2026-12-10)

The refactor (`9995ead`) moved every statement into `src/repositories/*.repository.ts`, moved the
pure logic into `src/domain/`, and put all four jobs behind `src/jobs/runner.ts`. No statement,
parameter order or row shape changed, so this pass proves the wiring survived; it adds no new copy.
It ran on the dev stack (`npm run dev:stack -- --build`, bot **DIH Dev**) against the 13:27 UTC
snapshot, and every row below was observed live. No source file was changed during the pass.

| #   | Surface                                                  | How                                                                                         | Observed                                                                                                                                                                                                                                                                                                 | Verdict          |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| 1   | `/price`                                                 | `/price item:Teak log`                                                                      | `Sell price 53g · 152,619 units`, `Buy order 50g · 571,286 units`, `trade avg 1d 51g · 7d 56g · 30d 62g · 232,153 traded (1d)`, `Sell prices · snapshot 13:27 UTC`, buttons `Watch below` / `Watch above` / `Post to channel`                                                                            | pass             |
| 2   | `/price` off-market                                      | `Elite Brush` (`ask=0`)                                                                     | `No sell order right now.`, `Buy order 2,000,000g · 1 unit`, and the same three buttons                                                                                                                                                                                                                  | pass, see note 1 |
| 3   | `/graph item`                                            | `Teak log` at 24h, then the range select through 7d / 30d / 1y                              | one message (`1580579926224937132`) re-rendered in place, `(edited)`, one attachment per window: 24h `-1.9%`, 33 windows, 30 minutes; 7d `-13.6%`, 29 windows, 6 hours; 30d `-36.3%`, 31 windows, 1 day; 1y `+142.9%`, 54 windows, 1 week                                                                | pass, see note 2 |
| 4   | `/watch` → `/watchlist` → `/unwatch`                     | `Pine log below 1g`                                                                         | the row appears in `/watchlist`; `/unwatch` answers `Alert removed — Pine log` and `No DM will fire for this item.`; the list is empty again                                                                                                                                                             | pass             |
| 5   | `/digest list`, `/digest interval`                       | `#digest` subscribed                                                                        | `1h` → `2h` (`guild_settings.digest_interval_min` 120) → `15m` → back to `1h`; the `digest_channels` row came through every change                                                                                                                                                                       | pass             |
| 6   | `/insight list`, `/insight interval`, `/insight preview` | `#todo` subscribed                                                                          | `1 channel subscribed.` and `#todo — every 4 hours · last post 10 Dec, 04:05 UTC · 148 findings waiting`; `6h` then `4h` written to `interval_min` 240; preview answers `No card today: no claim was strong enough, or the cap or cooldown held it.`                                                     | pass, see note 3 |
| 7   | `/vault add`, `/vault list`                              | `DeeCorp`, then `GodsArmy` and `KwahrisDynasty`, all on `#todo`                             | stored and listed (`2 of 5 channels subscribed · 1 clan.`); one post after the poll: `Clan vault — GodsArmy`, `1 new entry`, `Vault 1 · +1 Wand of lifesteal`, `12-10 12:53 Cyeress added 1x Wand of lifesteal to vault 1`; the `vault_deliveries` row and `vault_channels.last_post_at` 12:59:39Z match | pass, see note 4 |
| 8   | `@mention`                                               | `@DIH Dev pine log`                                                                         | showcase embed `Idle Clans market intel` with `Add to server` / `Community server` / `Source on GitHub`, no ping                                                                                                                                                                                         | pass             |
| 9   | digest job                                               | one cadence                                                                                 | posted in `#digest`: `Market Watch — 05:54 UTC · 121 liquid items tracked · 5 notable moves since 05:01 UTC`; `digest_channels.last_sent_at` moved 05:01:16 → 05:54:16 (11:59:35Z later); no `job skipped` line                                                                                          | pass, see note 5 |
| 10  | alert job                                                | `Teak log` `below` alert with the threshold at `54`, against an ask of `53`                 | DM `Price Alert — Teak log · 53g … Fired once`; `[ALERT] alert dispatch run {"evaluated":1,"fired":1,"dmBlocked":0}`; `/watchlist` shows `Fired — re-arms when the price comes back` and `watchlists` row 3752 sits at `armed=f`; no `job skipped` line                                                  | pass, see note 6 |
| 11  | catalogue sync                                           | forced `ItemCatalogue.sync(true)` on the dev stack                                          | `[CATALOGUE] catalogue sync started, interval 1800s` once; the sync answered `{"changed":true,"version":"1.6900","items":1059}`; `catalogue_meta.build_version` rewritten inside `BEGIN…COMMIT` (`xmin` 9411 → 12323); `items` stayed 1059                                                               | pass, see note 7 |
| 12  | lock contention                                          | a second `node dist/index.js --lock-replica` against the same database, then a natural race | the second process logged `job skipped, another process holds the lock` for digest, alert, vault and insight at 10:04:04, the primary logged the same for digest at 10:04:49; the natural race added skips at 10:49:49, 10:50:49 and 10:51:49; no job ran twice                                          | pass             |

Notes.

1. Row 2: the checklist expected "no buttons" on an off-market item. That is wrong. `onMarket` is
   true whenever either side is quoted, so a `ask=0` item that still has a bid renders all three
   buttons. Only an item with **both** sides null gets the muted card `No sell order and no buy
order right now.` and an empty component row (`src/commands/price.ts`).
2. Row 3: the checklist said "numbers match §7.8 for the same window". They cannot — §7.8 charted
   Coal ore on 2026-11-23, a different item on a different day, and the series is the upstream
   average traded price per bucket. What holds, and was checked, is the card shape (title, fence
   line, `last` / `low` / `high` / `volume`, the window count and the pacing footer) and the
   in-place re-render. The first 7d attempt answered `The game did not answer the history request.
Try again in a minute.` (`WARN [API] trade history unavailable {"itemId":8,"period":"7d",
"error":"fetch failed"}`) and a retry on the same card carried the numbers, so it was a
   transient upstream failure, not the minute budget (that one logs `trade history skipped: the
minute budget is spent`).
3. Row 6: the checklist allowed the `not built yet` line "when `item_features` is empty". On this
   stack the tables are populated, so the preview answered with the cop-out line
   (`No card today: …`, `src/commands/insight.ts:334`). The `Not built yet` branch (`:287`) was not
   reachable here; that is data, not wiring.
4. Row 7: a new subscription receives only tier events newer than its own `created_at`. `runClan`
   takes `since` from the oldest target, and each target reads `undeliveredFor(clan, channelId,
target.createdAt)`, so there is no backfill and a fresh add waits for the next real vault move.
   The GodsArmy event at 12:53:12Z landed because it came after that subscription's 12:02:57Z
   `created_at`. `#todo` followed three clans during the pass (three extra upstream clan-log
   requests per 300 s tick); those subscriptions were removed after it.
5. Row 9: the checklist named a `[DIGEST] market digest posted …` line. No such line exists;
   `src/jobs/MarketDigest.ts` logs only `market digest skipped: the snapshot is stale` (`:193`),
   `market digest failed for a channel` (`:217`), `market digest scheduler started, interval …s`
   (`:251`) and `digest subscription dropped, the channel is gone`. Proof of a post is the Discord
   message plus a moved `digest_channels.last_sent_at`.
6. Row 10: the crossing rule is `ask < threshold` for `below` (`src/jobs/AlertDispatcher.ts:240`),
   so the threshold has to sit **above** the current ask for the next tick to fire; "just under the
   current ask" never fires. `54` against an ask of `53` fired on the 08:09:50Z tick.
7. Row 11: the write path is proven by the transaction and the `xmin` rewrite, but the stored value
   cannot change while the game still reports `1.6900`; only a build bump exercises a real value
   change.

Two environment notes. Upstream failed transiently at 11:39:34Z and 11:41:34Z (`alert dispatch
skipped: the market snapshot is stale {"capturedAt":"2026-12-10T11:14:11.075Z"}`), at 11:39:39Z
(`[VAULT] clan vault poll failed for a clan {"clanName":"DeeCorp","error":"fetch failed"}`) and once
for the `/graph` 7d window at 13:44:49Z; each recovered on the next tick without intervention, so
they are upstream noise, not wiring. The `clan vault line not understood` warnings for `Arcane
Tower: clearing floor …` recur every ~5 minutes and predate this pass; the parser skips those lines
by design.

Separately, the bot stopped answering at 06:32Z and answered again only after a restart at
07:33:49Z. The 15 s PERF reporter ran without one gap across the window and the jobs kept firing
(`job.alert.ok`, `job.digest.ok`, the `[VAULT]` poll every 300 s), with no `fetch failed` anywhere,
so the process, the database and REST egress were healthy. No interaction reached the client: the
`ack.`/`final.`/`cmd.` labels that `instrumentInteraction` records on the first line of
`interactionCreate` stop at 06:2x and resume after the 07:33:47Z login, and no `Unknown interaction`
was logged. `@discordjs/ws` only destroys a shard whose heartbeat went unacknowledged
(`Zombie connection`), and that never happened, so the socket was up while inbound dispatch stopped.
That rules out the silent drop at `src/index.ts:328` (it needs an interaction to arrive) and a
refactor regression. The host's route table changed at 06:28:09Z (three changes in 30 s; tailscaled
re-checked at 06:30:42Z) — a correlate, not a proven cause. Still missing is the close code: the
shard never closed. `src/index.ts` now logs `gateway closed`/`reconnecting`/`resumed`/`error` and a
per-minute `gateway {status,ping,ready,uptimeSec}` line so the next occurrence names it.

A failure in 1–8 is a wiring bug in this refactor; a failure in 9–12 is a runner/lock bug. Both are
release-blocking, unlike the driver artefacts noted in §7.

## 9. `/graph` median checked live (2026-12-12)

PR #284 (`870e29c`) adds a `median` fence row and a dashed rule at the median of the window
averages. The dev stack was rebuilt from `develop` (`3c0cf25`, after the merge-back #282 and the
ROADMAP record #283) with `npm run dev:stack -- --build` and driven in `#digest` of
`DeeLY's test server` as HRD Dee. The 24h PNG attachment was downloaded from the ephemeral reply
(without the resize params: the original 900×260) and measured byte for byte.

| Check        | How                                            | Observed                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------ | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 24h card     | `/graph item: Teak log`                        | title `Teak log — average traded price, last 24 hours`; legend `Line: average traded price · Bars: units traded · Dashed: median of the 28 window averages`; `-6.2% over 24 hours · traded 47g to 72g`; fence `last 61g / median 50g / low 47g / high 72g / volume 189.3k units`; `28 windows with trades · 2026-12-11 11:00 → 2026-12-12 10:00 UTC`; footer `Traded prices · one point per 30 minutes · last 2026-12-12 UTC` |
| 7d re-render | range select → `7 days`                        | same message edited in place: `last 7 days`, legend `Dashed: median of the 29 window averages`, `-13.3% over 7 days · traded 47g to 73g`, fence `last 52g / median 53g / low 47g / high 73g / volume 2.99m units` — the median recomputes per range                                                                                                                                                                           |
| PNG pixels   | the 900×260 attachment, decoded                | exactly one row of the rule colour `#96A6AF` (row 155), 424 dashed columns spanning 8–889 with gaps; the amber stroke spans rows 11–180, so the rule sits between the lowest and highest drawn price and the amber stays continuous over it                                                                                                                                                                                   |
| log          | `docker compose -p dih-dev logs` over the pass | 0 `ERROR` across both interactions                                                                                                                                                                                                                                                                                                                                                                                            |

## 10. D33 boot notice + bot ping, checked live (2026-12-12)

PR #289. Dev stack rebuilt from `feat/downtime-boot-notice` with temporary env knobs in the local
(untracked) dev env file, then restored. No database row was touched to fake a gap.

| Check              | How                                                                | Observed                                                                                                                             |
| ------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| notice posts       | `UPDATES_CHANNEL_ID=#digest`, `BOOT_NOTICE_MIN_GAP_MIN=0`, rebuild | `#digest` gains `Back online · offline 0 min · snapshot cuối 12:00Z`, posted silent; log `boot gap {"gapMinutes":0,"notified":true}` |
| notice stays quiet | env restored (default threshold 10), bot recreated                 | log `boot gap {"gapMinutes":1,"notified":false}`; no second notice in the channel                                                    |
| ping (b)           | `BOT_HEALTHCHECK_URL` set to a 200 endpoint                        | `[HEARTBEAT] healthcheck pinged` at boot; absent after the env is removed                                                            |
| log                | `docker compose -p dih-dev logs` over the pass                     | 0 `ERROR`                                                                                                                            |

## 11. Hot insight tier checked live (2026-12-13)

PR #297 (`4036e79`) plus live-check fixes #298/#299. Dev stack rebuilt from `develop` with
`npm run dev:stack -- --build`; `/insight preview` driven in `#todo` of `DeeLY's test server`
as HRD Dee (DIH Dev, not the production bot). No database row was touched to fake a move.

| Check           | How                                                                       | Observed                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| migration       | boot log + `information_schema`                                           | 22 migration files found; `tier` column present on `insights`                                                                                                           |
| hot scan runs   | PERF summary + `scanHot` in the bot container                             | first tick executed the tier-aware expire, the `hotMoveStats` aggregate (260 ms) and the hot undelivered read; `scanHot` answered 0 findings at a calm moment, no error |
| detector fires  | production SQL + detector replayed hourly over 28 days in the container   | 52 findings (e.g. item 1046 at 2026-12-13T00:00Z) — the composition that ships, not only the in-memory backtest                                                         |
| preview         | `/insight preview`, twice (before and after the fixes below)              | daily card only (`Spruce log — 12 Dec`, ephemeral, `104 items eligible · 1 card today.`); hot section correctly empty while the detector is quiet                       |
| hot post        | subscribed channel + `insights tier='hot'` rows over ~25 minutes of ticks | not observed live in the window (detector quiet; ~4 firings/day expected): posting itself is covered by unit tests (silent, top-1, backstop, never stamps cadence)      |
| daily untouched | channel history + logs                                                    | daily card posted 07:03 local the same morning; hot rows 0 queued / 0 sent                                                                                              |
| log             | `docker compose -p dih-dev logs` over the pass                            | 0 `ERROR` after boot; one boot burst of ten vendor 429s from TradeIngest catch-up (pre-existing, not insight)                                                           |

Two bugs the live check caught and unit tests could not: node-pg returns NUMERIC columns as
strings, so a flat item's `"0"` return counted as a mover and collapsed the cross-section scale
(#298); and bigint division truncates in Postgres, flattening every SQL return to -1/0 (#299).
Both fixes are verified by the replay row above.

A third bug surfaced right after, from an owner report of `1 hot finding waiting` with zero
posts: the hot subject round-trips through the queue's JSON body, so its `foundAt` came back as
a string and `renderHot` threw (`at.getUTCHours is not a function`) on every tick while a claim
was queued — the claim sat until its 30-minute TTL expired it, silently. Fixed in #301
(deserialize revival at the repository boundary + render isolated in its own try/catch); after
the rebuild the ticks are clean with 0 `ERROR`. The daily `149 findings waiting` beside it is
the expected backlog shape, not a stall: the daily producer queues ~140 claims a day against a
consumer capped at 2 cards a day and one card per due tick, and the rest expire at the 24-hour
news horizon.

## 12. Offer book — live check (2026-12-20, `develop` `bd5239c`)

PR #327 merged the M01 Offer book into `develop`; the `tests` workflow passed all 62 test files
with Postgres and Redis. The dev stack was rebuilt from `develop` and driven as HRD Dee in
`#general` of DeeLY's test server (DIH Dev, not the production bot). No production release/deploy.
The 10-player M01 test remains unrun under the owner waiver; this is a developer live check, not
user-value evidence.

> **Label note (2026-12-21):** the rows below record the labels observed in the 2026-12-20 check.
> The visible copy has since changed: button/title/footer read `Sell & buy orders`, the table header
> is `total units`, and the footnotes use plain player words instead of `listed depth` / `cumulative`.

| Check | How | Observed |
| --- | --- | --- |
| four-button card | `/price Teak log` | `Sell price 51g · 7,758 units`, `Buy order 41g · 55,336 units`; `Watch below`, `Watch above`, `Offer book`, `Post to channel` |
| depth card | click `Offer book` | separate ephemeral `Teak log — offer book`: 10 sell-price rows from `51g 7,758` through `194g 674` (cumulative `1,146,838`), 4 buy-order rows from `41g 55,336` through `16g 177,277` (cumulative `362,527`); no trade-average line, no card buttons; footer `Offer book · fetched 13:47 UTC` |
| live data match | public comprehensive API for item 8 + Redis `dee:comprehensive:8` vs card | every price, units and cumulative cell matched; the cached snapshot is schemaVersion 2 and was fetched at 13:47 UTC |
| cache sharing | PERF logs around the two interactions | `/price` recorded `cache.averages.miss` and one `upstream.requests`; the Offer book click recorded `cache.averages.hit` and no upstream call, so the card reused the same snapshot and footer |
| empty buy side | `/price Gold precision ring`, then `Offer book` | `/price` showed `Sell price 24,000g · 1 unit`, `No buy order right now.`, four buttons; Offer book showed six sell rows (`24,000g 1` to `60,000g 76`, cumulative `105`) and `No buy order right now.` with no Buy orders table; footer `Offer book · fetched 13:52 UTC`; API/Redis for item 619 matched |
| empty buy cache | PERF logs around the second pair | `/price` recorded `cache.averages.miss` and one upstream call; the Offer book click recorded `cache.averages.hit` |

Not live-exercised: unavailable or malformed books, the all-empty card, invalid custom ids, item 0,
and the rate-limit refusal — these remain covered by the unit/CI matrix and were not forced on the dev
stack. No depth history is stored; simultaneous-miss concurrency semantics remain open.

### Final verification — 2026-12-21 (`develop` `4568307`)

Owner approved the M01 Offer book and asked for a dev deploy plus proper verification. The image was rebuilt from `develop`; bot and collector were recreated at 01:56 UTC and both stayed healthy; the bot identified as `DIH Dev#5813` and registered 9 commands. Production stayed `v1.11.0` / `b82ed4d`; no release/deploy. The original 10-player test remains unrun under the owner waiver and is not evidence of user value.

| Check | How | Observed |
| --- | --- | --- |
| both sides | `/price Teak log` → `Sell & buy orders` | price card `Sell price 52g · 32,266 units`, `Buy order 43g · 51,253 units`; orders card `Teak log — sell & buy orders`: headings `Sell orders (price you pay)` / `Buy orders (price you receive)`, 10 sell rows (`52g 32,266` … `194g 674`, total `779,277`), 5 buy rows (`43g 51,253` … `16g 177,277`, total `548,081`); footer `fetched 01:57 UTC`; no card buttons, thumbnail, or trade-average line |
| empty buy side | `/price Gold precision ring` → `Sell & buy orders` | price card `Sell price 24,998g · 2 units`, `No buy order right now.`; orders card 5 sell rows (`24,998g 2` … `60,000g 76`, total `103`), `No buy order right now.`, no Buy orders table; footer `fetched 01:58 UTC` |
| empty sell side | `/price Elite longsword` → `Sell & buy orders` | price card `No sell order right now.`, `Buy order 20,000g · 425 units`; orders card 8 buy rows (`20,000g 425` … `1g 4`, total `435`), `No sell order right now.`, no Sell orders table; footer `fetched 02:01 UTC` |
| `/help` | `/help` | `/price <item>` line ends `Sell & buy orders`; old `Offer book` absent |
| data + cache | public comprehensive API, Redis `dee:comprehensive:<id>`, bot PERF | every card row matched Redis and API for items 8, 619 and 182; `/price` cache miss → upstream → button-click cache hit in each flow |
| local suite | `npm test` + coverage with disposable Postgres 16 (127.0.0.1:55433) and Redis 7 (127.0.0.1:56380) | 62/62 test files, 1090/1090 tests passed; coverage thresholds passed; format/typecheck/lint/build/typecheck:scripts passed; no dev/prod DB writes |
| not forced live | malformed/unavailable book, both-sides-empty card, invalid custom ids, rate-limit refusal | covered by unit/CI tests; real-phone layout still unverified |

Full artifacts: `internal/M01-OFFER-BOOK-LIVE-TEST-2026-12-20/README.md` and `13-verification-20261221.json` in the main checkout (private).

## 13. Trade pulse — live check (2026-12-26, `develop` `ab804e8`)

PR #340 merged M03 `/trades` into `develop` (feature commit `610dd69`); production remains `v1.11.0` / `b82ed4d`. The dev image was rebuilt from `develop`; bot and collector were recreated around 09:02 UTC on the native Docker context `default`. The bot `DIH Dev#5813` logged `Migrations complete`, `Registered 10 commands globally` and gateway Ready; all four dev containers stayed healthy. Codex plan review was `adjust`/high; implementation reviews went `adjust` → `adjust` → `accept`/high. Local full suite with disposable Postgres/Redis: 65/65 files, 1147/1147 tests; static checks and scratch revert proofs passed (`internal/BASELINE-feat-trades.md`).

The dev check ran in `DeeLY's test server` / `#general` with the dev application, not production.

| Check | How | Observed |
| --- | --- | --- |
| command picker and 24h card | `/trades` with no range | picker showed the DIH Dev row and `range`; ephemeral `Market trades — last 24 hours` with `550 items traded · 40.16m units traded`, latest trade window `26 Dec, 09:00 UTC`; Most traded: Coal ore 11.43m units, Onion 4.02m, Titanium ore 2.46m, Steel arrow 2.30m, Cursed flax 2.22m; Highest-priced single trades: Silheniks Lunar Belt 509,999,998g, Otherworldly Bow 337,999,000g, Otherworldly gloves 316,000,000g, Otherworldly Saw 280,000,000g, Otherworldly Leather 210,000,000g; footer fetched 09:28 UTC |
| 7d range | range menu → `7 days` | `637 items traded · 279.09m units traded`; latest 26 Dec, 06:00 UTC; top: Coal ore 93.68m, Titanium ore 18.79m, Steel arrow 11.78m, Cursed flax 10.51m, Raw tuna 7.55m; high: Silheniks Lunar Belt 521,750,000g, Otherworldly gloves 359,999,997g, Otherworldly Battle Axe 339,999,000g, Otherworldly Scimitar 338,000,000g, Otherworldly Bow 337,999,000g; footer fetched 09:28 UTC |
| 30d range | range menu → `30 days` | `662 items traded · 1.27b units traded`; latest 26 Dec, 00:00 UTC; top: Coal ore 450.86m, Titanium ore 90.27m, Steel arrow 40.31m, Titanium bar 38.85m, Cursed flax 38.69m; high: Otherworldly Leather Coat 1,325,000,000g, Otherworldly robe 750,000,000g, Silheniks Lunar Belt 600,000,000g, Holiday hero token (perm) 500,000,000g, Otherworldly gloves 359,999,997g; footer fetched 09:29 UTC |
| 1y range | range menu → `1 year` | `672 items traded · 14.93b units traded`; latest 24 Dec, 00:00 UTC; top: Coal ore 4.92b, Titanium ore 1.01b, Cursed flax 614.73m, Titanium bar 489.95m, Steel arrow 381.68m; high: Normal Brush 1,999,999,999g, Otherworldly Platebody 1,800,000,000g, Otherworldly Platelegs 1,420,000,000g, Otherworldly Leather Coat 1,325,000,000g, Otherworldly Leather Trousers 850,000,000g; footer fetched 09:29 UTC |
| cache + API | Redis `dee:tradepulse:<period>` + public `prices/summary` | all four range cards matched the cached snapshots and the public summary at 09:30 UTC (items traded, units, latest window, top-5/high-5 item values); observed TTLs at 09:29 UTC: 1d 51 s, 7d 546 s, 30d 1,751 s, 1y 7,157 s; PERF logs recorded `cache.trades.miss` on fresh ranges, one `cache.trades.hit` on the repeat/share refresh, and upstream summary requests |
| share | `Post to channel` on the 1y card | public `DIH Dev` post in `#general` with `-# requested by @HRD Dee` and the same 1y embed, no controls; ephemeral reply edited to `Posted in general.`; test message id `1586314994310717521` left in the test channel as evidence |
| not forced live | unavailable/malformed summary, empty trade pulse, invalid range/custom ids, rate limit, cooldown | covered by unit/CI tests; real-phone layout not verified; no production release/deploy |

Full artifacts: `internal/M03-TRADE-PULSE-LIVE-TEST-2026-12-26/README.md` plus screenshots (`40`–`46`), DOM text, Redis/public-summary JSON, bot log excerpt and channel read in that folder (private).

## 14. M01/M03 release audit + Top.gg links — live check (2026-12-26, `feat/topgg-marketing` `650ff2f`)

Branch `feat/topgg-marketing` at `650ff2f` on `develop` `3c0d6fd`; production remains `v1.11.0` /
`b82ed4d`. Final dev image `sha256:34d7e8df6c4adb4b9afa83aaf26afec47a869b6a872fa64c65adf48a6c658c99`;
four dev containers healthy; bot `DIH Dev#5813`; startup `13:19 UTC` with `Migrations complete`,
`Registered 10 commands globally` and gateway Ready. Final branch gates with disposable
Postgres/Redis: 65/65 files, 1151/1151 tests; coverage 91.20 / 84.05 / 91.93 / 92.57; static and
secret checks clean.

| Check | How | Observed |
| --- | --- | --- |
| M01 final copy | `/price Teak log` → click `Sell & buy orders` | price card snapshot 13:21 UTC (`Sell price 119g · 34,060 units`, `Buy order 22g · 1,943,697 units`); orders card `Sell orders` 7 rows / `Buy orders` 5 rows, columns right-aligned, footer `Sell & buy orders · up to 10 prices per table · fetched 13:24 UTC`; no footnotes/thumbnail/buttons; Redis `dee:comprehensive:8` and public item 8 matched every row at 13:24 UTC |
| M03 24h card | `/trades` | `Market trades — last 24 hours`, 551 items / 32.55m units, latest window `26 Dec, 13:00 UTC`, top-5 and high-5 as displayed; range menu + `Post to channel`; Redis `dee:tradepulse:1d` and public `prices/summary?period=1d` matched at 13:22 UTC |
| `/help` vote link | `/help` | Links field shows `Vote on Top.gg` (href `https://top.gg/bot/1569644838012325968/vote`); the invite line renders the official `dim` icon in dev after the app mapping was aligned |
| showcase vote button and copy | `@DIH Dev` in `#general` | public reply id `1586373115947261977` at 13:20:24 UTC; Discord REST components show four link buttons in one row: `Add to server`, `Community server`, `Source on GitHub`, `Vote on Top.gg` → same vote URL; closing line `Live price and alert answers come from the same 2-minute snapshot.` |
| Top.gg listing | browser | listing live; Commands page still lists 9 production commands (no `/trades`); vote page requires login; README badge image 200 SVG. Post-release description/10-command JSON staged in private `MARKETING-COPY.md` §9.3d |
| vendor latency | final pass | `/trades` fetch failed once at 13:21 then succeeded at 13:22; comprehensive timed out at 13:23 and the button ack once exceeded 3 s, retry succeeded at 13:24; no corrupt data; earlier designed `Sell & buy orders are unavailable` message observed at 12:52 |
| not forced live | failure/empty/invalid-id/rate-limit/expired-component paths, real-phone layout | covered by unit/CI tests and earlier M01/M03 proofs; physical phone unverified |

Full artifacts: `internal/M01-M03-RELEASE-AUDIT-2026-12-26/README.md`, final screenshots, Redis/API JSON,
Discord REST showcase JSON, Top.gg snapshots and `UX-UI-AUDIT.md` (18/20 adapted). No production release/deploy.

## 15. Release 1.12.0 production smoke (2026-12-27)

Production `Dee IdleClans Market#7997` (app `1569644838012325968`) on HORDE (guild
`1150269874514440294`), `#「🤖」idle-bots` (`1574695305432010792`), driven as the owner user
session in a copied Chrome profile. Deploy `b869f45c1c6f` / tag `v1.12.0`; 4/4 containers
healthy, restarts 0, error/fatal 0, snapshot age 40 s, image version 1.12.0, `.deployed-sha`
`b869f45c1c6f`, 10 commands including `/trades`.

| Check | How | Observed |
| --- | --- | --- |
| stale first attempt | `/help` in `#idle-bots` | `The application did not respond`; bot log `[REPLY] Failed to reply to interaction … {"error":"Unknown interaction"}` once; gateway Ready. Page reload cleared it; retry succeeded. |
| `/help` | owner user session | Ephemeral `Commands`: `/price <item> — sell price, buy order, trade averages and Sell & buy orders`; `/graph item <item> [range]`; `/trades [range] — most traded items and highest-priced single trades`; 10-command set; Links include `Vote on Top.gg`; `catalogue 06:14 UTC`. |
| `/trades` | owner user session | Ephemeral `Market trades — last 24 hours`; `549 items traded · 34.87m units traded`; latest window `27 Dec, 06:00 UTC`; top-5 `Coal ore 12.07m`, `Titanium ore 3.29m`, `Titanium bar 1.28m`, `Cooked tuna 1.13m`, `Cursed flax 704.7k`; highest-priced top-5 starting `Silheniks Lunar Belt 509,999,998g`; buttons `24 hours`, `Post to channel`; footer `fetched 06:29 UTC`. |
| `/price item: Teak log` | owner user session | Ephemeral `Teak log`; `Sell price 135g · 1,893,213 units`; `Buy order 46g · 9,596 units`; `trade avg 1d 120g · 7d 60g · 30d 55g · 386,141 traded (1d)`; snapshot 06:30 UTC; buttons `Watch below`, `Watch above`, `Sell & buy orders`, `Post to channel`. |
| `Sell & buy orders` | click button on the `/price` card | Ephemeral `Teak log — sell & buy orders`; sell orders 5 rows (`135g 1,893,213`, `139g 188,147`, `190g 249`, `194g 674`, `265g 88,637`), cumulative to `2,170,920`; buy orders 8 rows (`46g 9,596` through `16g 172,932`), cumulative to `1,079,797`; footer `Sell & buy orders · up to 10 prices per table · fetched 06:31 UTC`. |

Screenshots and DOM text: `internal/RELEASE-1.12.0-2026-12-27/` (`rel-1120-*.png`,
`production-smoke-text-20261227.txt`). Physical-phone layout and forced upstream failure paths remain
covered by unit/CI tests, not forced live here. This closes the mandatory real-slash gate for this
release on production.
