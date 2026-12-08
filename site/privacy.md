---
layout: default
title: Privacy Policy — Dee IdleClans Market
description: What Dee IdleClans Market stores, why, and for how long.
---
# Privacy Policy

Dee IdleClans Market ("the bot") is a free Discord bot that reports Idle Clans market data. It is
run by an individual developer ("we"). It is not affiliated with Idle Clans or with Discord.

Last updated: 2026-12-01.

## What the bot stores

<table class="store">
  <thead>
    <tr><th scope="col">What</th><th scope="col">Why</th><th scope="col">How long</th></tr>
  </thead>
  <tbody>
    <tr>
      <td data-label="What">Your Discord user ID, the item you watch, <code>below</code>/<code>above</code>, your threshold, the arm state and the last time an alert fired</td>
      <td data-label="Why">send you a DM when the price crosses your threshold</td>
      <td data-label="How long">until you remove it with <code>/unwatch</code></td>
    </tr>
    <tr>
      <td data-label="What">Guild ID, channel ID, the ID of the member who added it, the digest cadence</td>
      <td data-label="Why">post the market digest to a channel on your cadence</td>
      <td data-label="How long">until it is removed with <code>/digest</code></td>
    </tr>
    <tr>
      <td data-label="What">Guild ID, channel ID, clan name, the ID of the member who added it</td>
      <td data-label="Why">post a clan vault log to a channel</td>
      <td data-label="How long">until it is removed with <code>/vault</code></td>
    </tr>
    <tr>
      <td data-label="What">Guild ID, channel ID, the ID of the member who added it, the insight interval and the cards-per-day cap</td>
      <td data-label="Why">post market insight cards to a channel</td>
      <td data-label="How long">until it is removed with <code>/insight</code></td>
    </tr>
    <tr>
      <td data-label="What">Channel ID, the insight each channel received and when</td>
      <td data-label="Why">avoid repeating a card and enforce the daily cap</td>
      <td data-label="How long">72 hours</td>
    </tr>
    <tr>
      <td data-label="What">Guild ID, item and direction of the last digest signal</td>
      <td data-label="Why">avoid repeating the same move in the digest</td>
      <td data-label="How long">until the digest is removed with <code>/digest</code></td>
    </tr>
    <tr>
      <td data-label="What">Clan log lines: in-game member names, item names, quantities, timestamps</td>
      <td data-label="Why">de-duplicate vault posts</td>
      <td data-label="How long">14 days</td>
    </tr>
    <tr>
      <td data-label="What">Market prices and the item catalogue</td>
      <td data-label="Why">price, chart, digest and alert answers</td>
      <td data-label="How long">price samples 30 days; daily rollups kept</td>
    </tr>
    <tr>
      <td data-label="What">Per UTC day: how many guilds the bot is in, and how many slash commands ran</td>
      <td data-label="Why">tell whether the bot is being used and growing, without identifying anyone</td>
      <td data-label="How long">kept</td>
    </tr>
  </tbody>
</table>

The bot does **not** store message content, DM history, email addresses or payment details. It does
not request Discord’s Message Content or Server Members intents.

## Where the data lives

A PostgreSQL database and a Redis cache on the operator’s own server. Database dumps are taken
hourly into one file per UTC day, compressed with gzip and kept in the backup directory on that
server; the newest is also uploaded to a private Backblaze B2 bucket. Local daily copies are
deleted after 7 days and remote ones after 30; one table-only dump per month is kept as a
long-term restore point.

## Who else sees it

- Discord, to receive and answer your commands and to deliver DMs.
- The public Idle Clans API, to read market prices and clan logs. Only item ids and clan names are
  sent; no Discord user data.
- Backblaze, as the backup storage above.

No per-user analytics — only the aggregate daily counters above — no advertising, no selling or sharing of data with anyone else.

## Your choices

`/unwatch`, `/watchlist`, `/vault remove`, `/digest remove` and `/insight remove` delete what
they name, immediately.
For anything else — including a full deletion of every row tied to your Discord ID — open an issue
on the repository or ask in the support server. We answer within 30 days.

## Children

The bot is not directed at anyone under 13, the minimum age for a Discord account.

## Changes

This policy is versioned in the public repository; the history shows every change and its date.

## Contact

- Repository issues: <https://github.com/letiendat1002/dee-idleclans-market/issues>
- Support server: <https://discord.gg/cx4qgupseq>
