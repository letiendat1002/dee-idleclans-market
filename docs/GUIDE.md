# Dee IdleClans Market — server guide

Who reads this: a server owner or player installing and using the bot — when: from the invite to a command that misbehaves.
Neighbours: [SETUP.md](SETUP.md) · [ENVIRONMENTS.md](ENVIRONMENTS.md) · [DISCORD-TESTING.md](DISCORD-TESTING.md) · [ARCHITECTURE.md](ARCHITECTURE.md).

Everything a server owner or player needs, from the invite to every command.
Written against the current bot (**11 commands**); every output below was observed on a real server,
not copied from the code.

---

## 1. What the bot is

It answers from the game's own market API:

- **Prices** — an item's sell price and buy orders right now, with the average
  traded price over 24 h, 7 d and 30 d.
- **Trends** — a price chart built from the game's trade history.
- **Trades** — the most traded items and highest-priced single trades over 24 h, 7 d, 30 d or 1 y.
- **Alerts** — a DM when an item crosses a price you set.
- **Digest** — one channel per server gets the notable market moves, on a
  schedule you choose. It never pushes a notification.
- **Clan vault** — follows a clan's public vault log in a channel you choose.

It does **not** trade, read inventories, create channels, or forecast. Every number is a market
fact, or arithmetic over market facts. Live prices and alerts come from the same snapshot; history and the trade summary are
the game's own published data.

---

## 2. Invite and first run

**Invite the bot.** Use the link on `/help` or:

```
https://discord.com/oauth2/authorize?client_id=<APP_ID>&scope=bot+applications.commands&permissions=2147535872
```

That permission set is View Channel, Send Messages, Embed Links, Attach Files and
Use Application Commands — nothing else. Attach Files is what lets `/graph`
upload its chart. The bot cannot create channels, read message history, delete
messages or manage roles.

**Create the channels first.** The bot will not create them for you:

| Channel | Needed for |
|---|---|
| `#market-digest` (or any text channel) | `/digest add` |
| `#clan-vault` (or any text channel) | `/vault add` |
| `#market-insight` (or any text channel) | `/insight add` |

The bot must be able to **View Channel** and **Send Messages** in that channel —
a per-channel overwrite later can take that away without any integration
setting changing, and the bot will say so when it cannot post.

**First run.**

```
/digest add channel:#market-digest
/digest interval hours:1 minutes:0
/vault add clan:<your clan> channel:#clan-vault
```

**Commands appear within an hour.** They are registered globally; a client that
cached the old list may need a reload.

**One bot per server.** The digest, vault and alert tables are keyed by server,
not by bot. Two copies of the bot (for example production plus a dev build) in
the same server share the same subscriptions and both post.

---

## 3. Commands

All commands are slash commands with autocomplete on item and clan names.
A rate limit of **5 invocations per minute per user per command** protects the
upstream API; a normal session never meets it.

### `/price` — right now

```
/price item:Teak log
```

Shows the sell price with the units at it, the best buy order, and the 1 d / 7 d / 30 d trade
average. Four buttons sit under the card: `Watch below` / `Watch above` open `/watch` already
filled in with this item, its direction and its sell price; `Sell & buy orders` shows up to 10
prices for sell orders and 10 for buy orders, with units at each price and total units;
`Post to channel` posts it.

- Type part of an item name and pick the entry from autocomplete; the command reads the
  catalogue id behind it, so a typed name on its own is not matched.
- No sell order and no buy order prints a plain sentence instead of a card, and
  that muted card carries no buttons — there is nothing to post and no price to
  alert on.

### `/graph` — trend

```
/graph item:Abyssal Maul range:7d
```

Draws the average traded price from the game's trade history, with the change
over the range and the traded price band. `range` is `24h`, `7d`, `30d` or `1y`;
the chart has buttons to switch range in place.

### `/trades` — market-wide trade pulse

```
/trades range:7d
```

Shows the top five **Most traded** items by units traded and the top five
**Highest-priced single trades**, with totals, the latest trade window and fetch time,
for `range` `24h` (default), `7d`, `30d` or `1y`. `Post to channel` posts the card; the
range menu switches window in place. These are completed trades, not current sell prices
or buy orders; units traded are not listed depth. A window with no trades is a muted card
(`No trades recorded in the last 24 hours. Try another range.`).

### `/watch` — a DM at your price

```
/watch item:Abyssal Maul direction:below
```

Pick `direction` from the two choices the command offers, then type the
threshold in the form (pre-filled with the current sell price). The alert fires
**once** when the price crosses, then re-arms after the price moves back across
your threshold.

- Alerts are per user, not per channel, and arrive as a DM. DMs from this server must be on; if
  one is blocked, `/watchlist` says so on that row.
- `/watchlist` lists your armed alerts; `/unwatch item:<name>` removes one. A fired alert re-arms
  when the price moves back across your threshold.

### `/digest` — scheduled market moves

| Subcommand | Does |
|---|---|
| `add channel:<#channel>` | subscribe a channel (max **1 per server**) |
| `remove channel:<#channel>` | unsubscribe |
| `list` | show the subscription and interval |
| `interval hours:<n> minutes:<n>` | `hours` 0–24 required, `minutes` 15/30/45 optional — any quarter hour from 15 min to 24 h |

Posts only when there are notable moves, always in one message, never as a
notification. Who can change it is set in **Server Settings > Integrations** (default: Manage
Server); anyone can read `list`.

### `/vault` — clan vault log

| Subcommand | Does |
|---|---|
| `add clan:<name> channel:<#channel>` | follow a clan (max **5 channels per server**) |
| `remove clan:<name> channel:<#channel>` | stop following |
| `list` | show what this server follows |

The bot reads the game's public clan log: a **14-day window**, and an entry can
arrive up to about **30 minutes late**. Who can change it is set in
**Server Settings > Integrations** (default: Manage Server).

### `/insight` — a market where nobody is selling

| Subcommand | Does |
|---|---|
| `add channel:<#channel>` | subscribe a channel (max **1 per server**) |
| `remove channel:<#channel>` | unsubscribe |
| `list` | show the subscription and interval |
| `interval hours:<n>` | how often a post may happen: 1, 2, 4, 6, 12 or 24 (default 4) |
| `preview [item:<name>]` | show the cards the latest built day would post, without posting or queuing anything |

Posts when an item's **sell side has been empty for a day or more**: the last
sell price and the day the offers stopped. It is a rate cap, not a schedule — no
finding, no post — and it never pushes a notification. Who can change it is set
in **Server Settings > Integrations** (default: Manage Server); anyone can read
`list`.

### `/privacy` — your data

`/privacy show` lists the price alerts and consent records stored for your Discord
user ID, the policy version, and the contact address. `/privacy delete` opens a
confirmation; confirming removes your alerts, consent records and cached DM channel.
Server digest, insight and vault subscriptions stay, no longer attributed to you.
The command works without having consented to anything, because you must be able
to inspect and erase data before agreeing.

A feature that stores new data asks for consent the first time you use it under the
current policy version. Agreeing records the purpose, policy version, source and
time; declining stores nothing. After a policy change, the feature asks again.

### `/help`

Lists the commands and the links: invite, website, community server, source, `Vote on Top.gg`,
and Ko-fi. An `@mention` in a server gets the public showcase (what the bot answers, the invite,
the community server, the source, and a `Vote on Top.gg` button), not the command list.

---

## 4. Limits, in one place

| Thing | Limit |
|---|---|
| Commands per user per minute | 5, per command |
| Digest channels per server | 1 |
| Vault channels per server | 5 |
| Insight channels per server | 1 |
| Digest cadence | any quarter hour, 15 min – 24 h |
| Insight cadence | 1, 2, 4, 6, 12 or 24 h (default 4) |
| Snapshot freshness | ~2 minutes |
| Alert check | every 2 minutes |
| Vault log window | 14 days, entries up to ~30 min late |

---

## 5. Data and privacy

Stored: server id, channel id, user id, item ids, your alert thresholds, the
digest, vault and insight subscriptions, and the in-game member names, items and
quantities copied from the clan log (kept 14 days). Not stored: Discord message
content, Discord usernames, inventories or game login details. Price data is public
market data. Removing a subscription deletes its row; alerts are deleted by `/unwatch`.

---

## 6. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| A command is missing | global commands propagate up to an hour | reload Discord; re-invite if the app was added after the cache |
| "I cannot post in that channel" | channel overwrite denies the bot | grant View Channel + Send Messages to the bot in that channel |
| "The bot cannot create channels" | by design | create the channel yourself, then run the command again |
| Digest never posts | not subscribed, or no notable moves in the interval | `/digest list`; lower the interval |
| No DM for an alert | DMs from server members are off, or the price never crossed | enable DMs for the server; `/watchlist` to confirm it is armed |
| Vault post is late | the game's clan log lags up to ~30 minutes | wait; the window is 14 days |
| "Slow down. Try again in Ns." | 5/minute rate limit | wait N seconds |

---

## 7. FAQ

**Does it forecast prices?** No. It reports the snapshot and the trade history;
the assumptions behind every derived number are printed on the card.

**Can it post to more than one digest channel?** One per server. Use the vault
channels or a second server for more.

**Can I self-host it?** Yes — see [SETUP.md](SETUP.md) and
[ENVIRONMENTS.md](ENVIRONMENTS.md).

**What changed recently?** [CHANGELOG.md](../CHANGELOG.md).

---

Maintainer notes for this document live in [DISCORD-TESTING.md](DISCORD-TESTING.md)
(how each behaviour was verified) and [ARCHITECTURE.md](ARCHITECTURE.md) (how the
bot is built).
