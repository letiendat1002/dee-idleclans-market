# Third-party notices

Dee IdleClans Market is an unofficial fan project. It is not affiliated with Isam Games, Idle
Clans, or Discord. This file records the third-party works the project uses and where their
licences live. It is a notice, not a replacement for the licence text that ships with each work.

## Fonts on the public site

The website bundles subset WOFF2 files of two families, both under the SIL Open Font License 1.1:

- **Libre Bodoni** — Copyright 2012 The Libre Bodoni Project Authors
  (<https://github.com/googlefonts/Libre-Bodoni/>). Licence text:
  [`site/assets/fonts/OFL-Libre-Bodoni.txt`](site/assets/fonts/OFL-Libre-Bodoni.txt).
- **Public Sans** — Copyright 2015 The Public Sans Project Authors
  (<https://github.com/uswds/public-sans>). Licence text:
  [`site/assets/fonts/OFL-Public-Sans.txt`](site/assets/fonts/OFL-Public-Sans.txt).

The OFL permits the fonts to be bundled and served with the site. The fonts are not sold by
themselves. Any modified version must stay under the OFL and must not use a reserved font name.

## Application emojis

The bot's application emojis are rasterised from **Microsoft Fluent Emoji** (Flat variant),
Copyright (c) Microsoft Corporation, under the MIT License
(<https://github.com/microsoft/fluentui-emoji>). The emojis are uploaded to the bot's own Discord
application; they are not part of the source checkout.

## Node.js dependencies

The dependency tree declared in `package-lock.json` is made up of packages under the MIT,
Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD and MPL-2.0 licences. There is no GPL, LGPL or
AGPL package in the lockfile. Each package carries its own licence file under `node_modules/`;
`npm ci` installs them with the package. MPL-2.0 packages are build-time tooling and keep their
source available from their upstream repositories.

Runtime direct dependencies are `discord.js`, `dotenv`, `ioredis` and `pg`. Development tooling is
Vitest, TypeScript, oxlint, Prettier, tsx, and their transitive packages. The project's own source
code is MIT-licensed; see [`LICENSE`](LICENSE).

## Game data and marks

Idle Clans, Isam Games, Discord and their logos and trademarks belong to their owners. The
project uses the public Idle Clans API to read market and clan data. The game's OpenAPI
description is not redistributed in this repository; [`docs/DATA-PROVENANCE.md`](docs/DATA-PROVENANCE.md)
names the endpoints and fields the code uses.

## Reporting an omission

If you believe a work is used without the notice or licence it requires, email
<letiendat1002@gmail.com> or open an issue at
<https://github.com/letiendat1002/dee-idleclans-market/issues>.
