# Voice

Who reads this: anyone writing a user-facing string — when: before shipping copy in an embed, a footer, a listing or `/help`.
Neighbours: [UI-DESIGN.md](UI-DESIGN.md) · [PRODUCT.md](../PRODUCT.md) · [CONVENTIONS.md](CONVENTIONS.md). Listing copy lives in `dee-idleclans-private/docs-private/MARKETING-COPY.md`.

How the bot writes. Short on purpose: every rule here exists because the copy broke it.

## Who is talking

The bot is a market tool. It reports what the market shows and stops there. Encouragement,
advice and exclamation marks belong to someone else.

## The brand appears once

The author line already carries `Dee IdleClans Market` and the avatar. A title repeats it and
reads like a form letter. The title names the surface (`Commands`, `Market Watch — 08:26 UTC`,
`Pine log — 24h`) or the subject, never the bot.

## Say the market's words

Players say **sell price** for the ask and **buy order** for the bid. `ask` and `bid` are trader
jargon; they stay in the code and the database, never on screen. "Buy price" is not used: it reads
as the price you pay when buying, which is the sell price. An average of traded prices is a
**trade avg**, labelled so it cannot be mistaken for a sell price.

A book with nothing on sale is **no sell orders**. `Off the board` is the database state name and
"last offer" is also avoided: the screen word is **sell order**. The insight card no longer speaks
this vocabulary: it reads trade averages and its title is the item and the day its numbers describe
(`Iron ore — 29 Nov`); see [MARKET-INSIGHTS.md](MARKET-INSIGHTS.md).

The expanded `/price` card is **sell & buy orders**, never `offer book`, `order book`, `depth`
or `cumulative` on screen. Its rows are current orders, not completed trades; the footer names
the top-10 limit, and nothing on the card explains a column.

## State or event

Two kinds of fact, two shapes, and the item never repeats in the body. A **state** is still true
now: line one is how long it has been true (`**Lowest trade average in 30 days**`), line two the
evidence (`**48g** trade average · in the bottom 4% of its 30-day price range`).
An **event** is a statement about a closed window: past tense, the move's absolute size first, then
its size against the item's own normal in words (`**Trade average fell**` /
`**48g** trade average · fell 5% · larger than its usual daily move`). The day
is the title's, printed once. Never print a ratio: no `×`, no sigma, because `100×` beside a price
reads as the price multiplied a hundredfold, and the reader should never have to divide. Never
dress an event as a state.

**Listed depth is not trade.** `1,000 units for sale` is the depth at the lowest sell price;
`traded` means units that changed hands, a different unit. Never say "trades" or "traded" about a
filter built from listed depth.

**Make the surface explain itself.** Labels and layout carry the meaning: no parenthetical glosses of a standard term, no instructional footnotes, and no prose that repeats a heading or explains a column. If a label is unclear, improve the label first. A footnote is for a fact the reader cannot infer (a data limit or provenance), never for a definition of a market term.

## Banned shapes

These are the tells that made the old copy read as generated:

- Contrast reveal: "Not X. Y." / "The bot reports the prices; you decide."
- Negation list: "No setup, no templates, no waiting."
- Rhetorical question then answer: "The result? Fewer clicks."
- Colon reveal and fragment drumbeats: "One word: fast." / "Simple. Fast. Free."
- Reflexive three-part lists and em dashes in short copy.
- Pitching where information belongs: help lists commands, it does not sell the bot.

## Attribution

`Made by HRDDee` is the only credit, and it lives in the `/help` footer next to the rate limit:
one plain line, because a footer renders as plain text and cannot mangle a markdown link. The
`Links` field above it carries what a reader can act on: the invite, the website, the community
server, the source, `Vote on Top.gg`, `Support on Ko-fi`, and `Privacy · Terms`. It is a fact about
who runs the bot, not a pitch, and it
never moves into a chart, a digest or an alert. A listing page carries the same links in its own
fields; it does not print them in the description. The Discord application
description is the one exception: it has no link fields, so a raw URL is the only way to carry the
server there, and it is written as one short line, not as a pitch.

## Claims

Every quoted price is a **sell price**, **buy order**, **trade price** or **trade average** from a
stated source and window; the surface names which. Units traded are counts, never listed depth. No
profit promises, no "worth it", no "you should". Assumptions are listed on the surface that uses
them, not hidden.

Price is not a claim. The bot is free and takes donations without perks; that is the business
model, not a reason to install, so no user-facing line leads with it. The reason to install is
the shared snapshot for live price and alert answers: `/price` and alerts read the same 2-minute
snapshot, so two players comparing notes in the same minute see the same number. Trade history and
the trade summary are the game's own published facts and their surfaces say so; they never claim
to come from that snapshot.

## Check before shipping copy

Read it as a player who just wants the price. If a line could sit in an ad for a different
product, cut it.

## Skills defer to this file

Background copywriting skills (`copywriting`, `copy-editing` from `coreyhaines31/marketingskills`,
installed globally) describe conversion copy: lead with a benefit, open with a hook, end with a
call to action. **This file wins.** When a skill suggests a promise, a hook or a CTA that the
sections above forbid, keep the voice and drop the suggestion. Skills are a checklist against
sloppy writing, not a licence to sell.
