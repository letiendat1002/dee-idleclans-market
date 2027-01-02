---
layout: default
title: Privacy Policy — Dee IdleClans Market
description: What Dee IdleClans Market stores, why, and for how long.
---

# Privacy Policy

Dee IdleClans Market ("the bot", "we", "us") is an **unofficial**, free Discord bot that reports
Idle Clans market data. It is run by **Lê Tiến Đạt**, an individual based in Vietnam, as the data
controller. The bot is not affiliated with Isam Games, Idle Clans, or Discord. Those names and
trademarks belong to their owners.

Last updated: 2027-01-02.

## Controller and contact

- Controller: **Lê Tiến Đạt**, individual, Vietnam.
- Email: **letiendat1002@gmail.com**.
- Support server: <https://discord.gg/cx4qgupseq>.
- Issues: <https://github.com/letiendat1002/dee-idleclans-market/issues>.

The controller decides why and how the bot processes personal data. The bot has no account
system: you interact with it through your Discord account, and the data described below is linked
to your Discord user ID.

## What the bot stores

<table class="store">
  <thead>
    <tr><th scope="col">What</th><th scope="col">Why</th><th scope="col">How long</th></tr>
  </thead>
  <tbody>
    <tr>
      <td data-label="What">Your Discord user ID, the item you watch, the direction, your threshold, the arm and delivery state, the last time an alert fired, and the server the alert was created in (if any)</td>
      <td data-label="Why">send you the price alert you asked for and keep it from firing twice</td>
      <td data-label="How long">until you remove it with <code>/unwatch</code>, <code>/watchlist</code> or <code>/privacy delete</code></td>
    </tr>
    <tr>
      <td data-label="What">Consent records: your Discord user ID, the purpose, the policy version, the event that asked for consent, the exact notice text shown, and the time you agreed</td>
      <td data-label="Why">prove that you gave permission, and ask again when the policy changes</td>
      <td data-label="How long">until the consent is withdrawn or you use <code>/privacy delete</code></td>
    </tr>
    <tr>
      <td data-label="What">Server digest subscriptions: guild ID, channel ID, digest cadence, and the last time a digest was sent</td>
      <td data-label="Why">post the market summary to the channel the server asked for</td>
      <td data-label="How long">until a server admin removes it with <code>/digest</code></td>
    </tr>
    <tr>
      <td data-label="What">Server insight subscriptions: guild ID, channel ID, insight cadence, daily card cap, and the last time a card was sent</td>
      <td data-label="Why">post market insight cards to the channel the server asked for</td>
      <td data-label="How long">until a server admin removes it with <code>/insight</code></td>
    </tr>
    <tr>
      <td data-label="What">Server vault subscriptions: guild ID, channel ID, and the public clan name being followed</td>
      <td data-label="Why">post clan vault activity to the channel the server asked for</td>
      <td data-label="How long">until a server admin removes it with <code>/vault</code></td>
    </tr>
    <tr>
      <td data-label="What">Vault de-duplication rows: the public clan name, event key, event kind, item name, quantity, tier numbers and event time; for each channel that received the post, its channel ID and the delivery time. Member names and raw clan-log messages are not stored.</td>
      <td data-label="Why">avoid posting the same event twice and build the public roll-up</td>
      <td data-label="How long">14 days; delivery rows are removed when their event is pruned</td>
    </tr>
    <tr>
      <td data-label="What">Insight delivery rows: channel ID, insight ID and delivery time</td>
      <td data-label="Why">avoid repeating a card and enforce the daily cap</td>
      <td data-label="How long">72 hours</td>
    </tr>
    <tr>
      <td data-label="What">Digest cooldown rows: guild ID, item ID, direction and the time the signal was last posted</td>
      <td data-label="Why">avoid repeating the same market move in a server</td>
      <td data-label="How long">until that server's digest is removed</td>
    </tr>
    <tr>
      <td data-label="What">Redis cache: your Discord user ID with a cached DM channel ID; rate-limit counters keyed by your Discord user ID; temporary alert-delivery markers keyed by the alert row</td>
      <td data-label="Why">deliver DMs, stop abuse, and avoid sending the same alert twice</td>
      <td data-label="How long">DM channel cache 30 days; rate-limit counters 60 seconds; alert-delivery markers 24 hours or 7 days</td>
    </tr>
    <tr>
      <td data-label="What">Market data: prices, trade history, the item catalogue, and public clan logs</td>
      <td data-label="Why">price, chart, digest, insight and alert answers</td>
      <td data-label="How long">raw price samples 30 days; daily roll-ups kept; public market data contains no Discord ID</td>
    </tr>
  </tbody>
</table>

No new server subscription row records who added it. The bot no longer stores the creator of a
digest, insight or vault subscription, and the vault table no longer stores in-game member names or
raw message text. If you use `/privacy delete`, the server subscriptions stay so a server's
configuration is not lost; they are no longer attributed to you.

The bot does **not** store the content of your Discord messages or your full DM history. Alert DMs
are sent to the channel Discord gives the bot, and the cached channel ID is a delivery address, not
a message archive. The bot does not request Discord's Message Content or Server Members intents.

If you choose <code>Post to channel</code>, the bot posts the card in the current channel with a
public mention of your Discord account as the requester. Discord holds that message; the bot does
not archive it.
The database does not store email addresses or payment card details. Support emails and donation
records are handled separately, as described below.

## Support, donations and public pages

- **Support email or GitHub issue.** If you email the controller or open an issue, the controller
  receives your email address or GitHub account and whatever you write. That is used to answer the
  request, handle a privacy complaint, or fix a bug, and is kept for as long as that purpose needs
  it and as long as the law requires.
- **Donations.** Donations are voluntary and are processed by the chosen third-party service (for
  example Ko-fi, PayPal or GitHub Sponsors). The controller may receive a name or handle, an email
  address, the amount, a transaction reference and any message you include. That is used to
  acknowledge and account for the donation, not to grant features or priority. The controller does
  not receive full card details; the payment service handles them. Donation records are kept as
  long as accounting, tax and fraud-prevention law requires, and are not used for marketing.
- **GitHub Pages.** The public website is served by GitHub. GitHub receives ordinary technical
  request data such as your IP address and browser information when you visit. The controller does
  not receive that data from GitHub.
- **Support server.** The community server is hosted on Discord. Messages you post there are
  governed by Discord's terms and the server's rules.

## Where the data lives and who else sees it

The bot runs on the controller's server. A PostgreSQL database and a Redis cache hold the rows
described above. Neither the database volume nor the persisted Redis volume is encrypted at rest;
access to the host is restricted to the controller, except for any infrastructure provider that
necessarily has access to the server or storage it operates. Backups are encrypted with GPG
before they leave the database process, and the private key is held by the controller.

The controller uses these third-party services. They are based in the United States or the
country where the service operates and may process data in other countries:

- **Discord**, to receive and answer commands and to deliver DMs. Discord receives the content of
  your command, your user ID, and the server and channel where you use the bot.
- **Backblaze B2**, for encrypted off-site backups. Backblaze is based in the United States and
  may process data in other countries.
- **GitHub**, for the public source repository and the public website.
- **Ko-fi, PayPal or GitHub Sponsors**, if you choose to donate.
- **The public Idle Clans API**, to read market prices and clan logs. Only item IDs and public clan
  names are sent; no Discord user data is sent to that API.

The controller does not run per-user analytics, advertising or tracking, and keeps no aggregate
usage counters. The controller does not sell personal data, does not share it for cross-context
behavioural advertising, and does not use it for automated decision-making or profiling. If you are
in California, the same statement is our CCPA/CPRA
"do not sell or share" disclosure.

## Legal bases

Where Vietnamese personal data protection law applies, the controller processes the data to provide
the service you request, on the basis of your consent, to meet legal obligations, and to protect
the service from abuse. Where the EU or UK GDPR applies, the bases are: consent (price alerts and
explicit consent records); performance of the requested server feature and the controller's
legitimate interest in operating the bot (server configuration, security and backups); legal
obligation (accounting, tax, and responding to lawful requests); and legitimate interest in
answering support messages and preventing abuse. Backups copy data that was collected for the
purposes above, for the limited purpose of restoring the service.

Providing the data is voluntary, but an alert or server subscription cannot work without it. You can
withdraw consent at any time by using `/privacy delete`; this removes your alert data, consent
records and cached DM channel. Server subscriptions remain but are no longer attributed to you. You
can ask a server admin to remove a subscription with `/digest`, `/insight` or `/vault` if you want
the server configuration itself removed.

## International transfers

The controller is based in Vietnam and uses services outside Vietnam: Discord (United States),
Backblaze (United States), GitHub (United States), and the payment services you choose. Those
services process the data needed for their part of the service. The controller has not appointed
an EU or UK representative. At the date of this policy, the controller has not identified an EU or
UK establishment, a directed offer to EU or UK users, or behavioural monitoring of EU or UK users;
a global English listing alone does not establish targeting. The controller will reassess that
position before any regional promotion or monitoring, and will appoint a representative if the law
requires one.

## Security and retention

Access to the database, Redis cache, backups and host is restricted to the controller, except for
any infrastructure provider that necessarily has access to the server or storage it operates.
Backups are
encrypted with GPG, temporary files are restricted, and a backup that fails encryption is not
published. Diagnostic logs redact Discord IDs, email addresses, URLs and mentions, drop raw
message and payload fields, and keep event names and error names from a fixed allowlist; error
messages and free-form error text are dropped. The Docker logging
driver rotates them at three files
of 10 MB each. The controller keeps the database and Redis volumes until they are replaced or the
service ends, then deletes them under the backup schedule.

Full database backups are kept in the local backup directory for up to 7 days and copied to a
private Backblaze B2 bucket for up to 3 days. Each successful hourly backup run prunes local
dumps older than 7 days and off-site daily copies older than 3 days; if the backup job fails,
older copies may remain until it succeeds again. A monthly table-only dump of the `price_daily`
archive (item prices and daily aggregates only) is kept for long-term restore and contains no
personal data; it is not part of the deletion or backup-expiry window. Data that was deleted
from the live database may remain in a daily backup until that backup is deleted; this is why
the deletion card above says backups may keep a copy for up to 7 days locally and 3 days off-site.

Deletion through `/privacy delete` removes data from the live database and cache immediately. It
may remain in encrypted backups until they expire (up to 7 days locally and 3 days off-site).
Support emails and donation records are not part of the bot database and are kept as described
above; they are deleted or anonymized when their purpose and legal retention end.

## Your rights

You can inspect what is stored about you with `/privacy show` and delete your local data with
`/privacy delete`. For anything else, contact the controller by email or use the support links
above. Subject to the law where you live, you may:

- ask whether the controller processes your personal data and receive a copy;
- correct inaccurate data;
- delete your data;
- withdraw consent for the future;
- restrict or object to processing;
- receive your data in a portable format;
- complain to a data protection authority.

The controller aims to answer within 30 days, and in any event within the period required by
applicable law. The controller may need to confirm your Discord user ID before acting. If you are in
Vietnam, you may complain to the competent data protection authority. If you are in the EU or UK,
you may complain to your local supervisory authority.

## Children

The bot is not directed at children under 13, or under the minimum age for a Discord account in
their country. Do not use it if you are below that age. If you believe a child used the bot and
personal data was stored, contact the controller so it can be deleted.

## Changes

This policy is versioned in the public repository, and the history shows every change and its date.
When the policy changes, the version changes too. A material change may ask you for consent again
the next time you use a feature that stores new data. Continuing to use the bot after a change
does not replace consent where consent is required.

## Contact

- Email: <letiendat1002@gmail.com>
- Repository issues: <https://github.com/letiendat1002/dee-idleclans-market/issues>
- Support server: <https://discord.gg/cx4qgupseq>
- Source: <https://github.com/letiendat1002/dee-idleclans-market>
