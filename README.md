<p align="center">
  <img src="docs/brand/app-icon-512.png" width="100" height="100" alt="Dee IdleClans Market icon">
</p>

<h1 align="center">Dee IdleClans Market</h1>

<p align="center"><strong>Unofficial</strong> · not affiliated with Isam Games, Idle Clans, or Discord.</p>

<p align="center">
  Sell prices, buy orders, charts and price alerts for Idle Clans, inside Discord.
</p>

<p align="center">
  <a href="https://discord.com/oauth2/authorize?client_id=1569644838012325968&permissions=2147535872&scope=bot%20applications.commands"><img src="https://img.shields.io/badge/Add_to_Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Add the bot to a server"></a>
  <a href="https://letiendat1002.github.io/dee-idleclans-market/"><img src="https://img.shields.io/badge/Website-0B1622?style=for-the-badge" alt="Website"></a>
  <a href="https://top.gg/bot/1569644838012325968/vote"><img src="https://img.shields.io/badge/Vote_on_Top.gg-ff3366?style=for-the-badge" alt="Vote on Top.gg"></a>
</p>

<p align="center">
  <a href="https://github.com/letiendat1002/dee-idleclans-market/actions/workflows/tests.yml"><img src="https://github.com/letiendat1002/dee-idleclans-market/actions/workflows/tests.yml/badge.svg" alt="Tests"></a>
  <a href="https://github.com/letiendat1002/dee-idleclans-market/releases"><img src="https://img.shields.io/github/v/release/letiendat1002/dee-idleclans-market?label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22-339933?logo=nodedotjs&logoColor=white" alt="Node 22 or newer">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/letiendat1002/dee-idleclans-market" alt="MIT license"></a>
</p>

Ask about an item and the bot answers with the numbers the game shows: the **sell price** a buyer
pays, the **buy order** a seller receives, the units sitting on each side of the book, and the
24-hour trend.

Live prices and alerts come from the same 2-minute snapshot. Trade history and the trade summary are
the game's own published
facts. Nothing is a forecast: every number is a market fact, or arithmetic over market facts.

| Command | The question it answers |
| --- | --- |
| `/price` | what does this item cost right now, with listed depth and trade averages? |
| `/graph` | what did it trade at over the last 24 hours, 7 days, 30 days or 1 year? |
| `/trades` | what is most traded, and what are the highest-priced single trades, over 24 hours, 7 days, 30 days or 1 year? |
| `/watch`, `/unwatch`, `/watchlist` | DM me when the sell price crosses my threshold |
| `/digest` | post the market summary to a channel on a cadence |
| `/insight` | post an item whose sell side has been empty for a day or more |
| `/vault` | post clan vault activity to a channel |
| `/privacy` | what the bot stores about me, and how to delete it |
| `/help` | the summary, in one message |

The `/price`, `/graph` and `/trades` cards carry a `Post to channel` button; `/graph` and
`/trades` also carry a range menu, so a chart can change window or a trade view can change its
range or be shared without retyping a command.

## Installing

Click **Add to Discord** above. Keep **View Channel**, **Send Messages**, **Embed Links**,
**Attach Files** and **Use Application Commands** checked on the authorize screen; Attach Files is
what lets `/graph` upload its chart.

Afterwards, `Server Settings > Integrations > Manage` decides which roles and channels may use which
command, and `Server Settings > Roles` (or a channel overwrite) decides where the bot may post. The
bot does not build its own permission screen: when Discord refuses a post, the reply names the
missing permission.

Server owners: [docs/GUIDE.md](docs/GUIDE.md) walks from the invite to every command, with the
permission set, per-server limits and troubleshooting in one page.

## Self-hosting

- Setup: [docs/SETUP.md](docs/SETUP.md)
- What the bot is and how it is built: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Two stacks on one machine: [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md)

Deploy, backup and release procedures are operator-only and kept outside this repository;
`deploy/*.service` are the units they install.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) explains the branch, test and review rules. Security reports go
through a private advisory as described in [SECURITY.md](SECURITY.md), never an issue. Release notes
are in [CHANGELOG.md](CHANGELOG.md).

## Support

The bot is free and has no paid tier: a donation unlocks nothing. If it saves you time,
[support it on Ko-fi](https://ko-fi.com/letiendat1002) or
[through GitHub Sponsors](https://github.com/sponsors/letiendat1002). Questions and bug reports:
the [support server](https://discord.gg/cx4qgupseq).

## License

MIT, see [LICENSE](LICENSE). The game's OpenAPI description is not redistributed here;
[docs/DATA-PROVENANCE.md](docs/DATA-PROVENANCE.md) names every endpoint the code uses and what each
field means. [Privacy Policy](https://letiendat1002.github.io/dee-idleclans-market/privacy.html) ·
[Terms of Service](https://letiendat1002.github.io/dee-idleclans-market/terms.html)

[Third-party notices](THIRD-PARTY-NOTICES.md) lists the fonts, emojis and dependency licences.
