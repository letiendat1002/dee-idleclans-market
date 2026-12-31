/**
 * `/price` — the market of one item right now.
 *
 * Two sides, both from the newest snapshot: the sell price with the units
 * available at it, and the buy order with the units wanted at it. Then the
 * game's own trade averages, labelled as a different unit. `/graph item` shows
 * how the sell price got here; this command shows where it stands.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { ItemCatalogue, type ItemRow } from '../services/ItemCatalogue.js';
import { respondWithItemChoices } from './itemChoices.js';
import { requirePrivacyConsent } from './privacyGate.js';
import { SnapshotStore } from '../services/SnapshotStore.js';
import type { OfferBook, OfferLevel } from '../domain/market.js';
import { getOfferBookCached, getPriceAveragesCached } from '../services/IdleClansApi.js';
import { rateLimiter } from '../utils/RateLimiter.js';
import {
  errorMessage,
  ErrCodes,
  DeeError,
  formatUnexpectedError,
  userError,
} from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { answerRefusal } from '../ui/guard.js';
import { safeReply } from '../ui/reply.js';
import {
  COLORS,
  ICONS,
  brandAuthor,
  formatMoney,
  formatNumber,
  formatUtcClock,
  priceFooter,
  quoteSide,
  selfAvatar,
  tradeAverageText,
} from '../ui/theme.js';
import { postToChannel, shareButton, watchButtons, type ChannelCard } from '../ui/share.js';
import { DATA_FIELD_NAME, priceDataField } from '../ui/dataField.js';
import { buildModal, isDirection } from './watch.js';

const logger = createLogger('PRICE');

export const builder = new SlashCommandBuilder()
  .setName('price')
  .setDescription('An item’s sell price and buy order right now')
  .addStringOption((opt) =>
    opt.setName('item').setDescription('Item name').setRequired(true).setAutocomplete(true),
  );

/** A card and whether it stands behind a quote: a muted card cannot be posted. */
interface PriceCard {
  card: ChannelCard;
  onMarket: boolean;
}

async function renderPriceCard(item: ItemRow, avatarUrl: string | null): Promise<PriceCard> {
  const [quote, averages, snapshotAt, quoteAt, seen] = await Promise.all([
    SnapshotStore.latestQuote(item.itemId),
    getPriceAveragesCached(item.itemId),
    SnapshotStore.latestSnapshotAt(),
    SnapshotStore.latestQuoteAt(item.itemId),
    SnapshotStore.recentlySeenItemIds(),
  ]);

  const live = seen.has(item.itemId) ? quote : null;
  const sell = quoteSide(live?.ask, live?.askVolume);
  const buy = quoteSide(live?.bid, live?.bidVolume);

  const embed = new EmbedBuilder()
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle(item.name)
    .setThumbnail(avatarUrl);

  if (!seen.has(item.itemId)) {
    return {
      onMarket: false,
      card: {
        embeds: [
          embed
            .setColor(COLORS.muted)
            .setDescription('This item is not on the market in the last two snapshots.')
            .setFooter({ text: priceFooter(snapshotAt) }),
        ],
      },
    };
  }

  if (sell === null && buy === null) {
    return {
      onMarket: false,
      card: {
        embeds: [
          embed
            .setColor(COLORS.muted)
            .setDescription('No sell order and no buy order right now.')
            .setFooter({ text: priceFooter(snapshotAt) }),
        ],
      },
    };
  }

  const lines: string[] = [];
  lines.push(sell === null ? 'No sell order right now.' : `Sell price ${sell}`);
  lines.push(buy === null ? 'No buy order right now.' : `Buy order ${buy}`);

  const average = tradeAverageText(averages);
  if (average !== null) lines.push(`-# trade avg ${average}`);

  return {
    onMarket: true,
    card: {
      embeds: [
        embed
          .setColor(COLORS.brand)
          .setDescription(lines.join('\n'))
          .addFields({
            name: DATA_FIELD_NAME,
            value: priceDataField({
              snapshotAt: quoteAt ?? snapshotAt,
              hasTradeAverages: average !== null,
            }),
          }),
      ],
    },
  };
}

/**
 * One side of the offer book as a fenced table: price, units at that level, total units.
 *
 * The total column adds this level and every better-priced level above it.
 */
function renderOfferTable(levels: OfferLevel[]): string {
  let cumulative = 0;
  const rows = levels.map((level) => {
    cumulative += level.units;
    return [formatMoney(level.price), formatNumber(level.units), formatNumber(cumulative)];
  });
  const header = ['price', 'units', 'total units'];
  const widths = header.map((label, index) =>
    Math.max(label.length, ...rows.map((row) => (row[index] ?? '').length)),
  );
  const formatRow = (cells: string[]): string =>
    cells
      .map((cell, index) => cell.padStart(widths[index] ?? 0))
      .join('  ')
      .trimEnd();
  return ['```', formatRow(header), ...rows.map(formatRow), '```'].join('\n');
}

/**
 * Render the on-demand offer-book card.
 *
 * Both sides use the UI's sell-order and buy-order names; current orders are not
 * completed trades, and the card never shows a trade average.
 */
function renderOfferBookCard(
  item: ItemRow,
  book: OfferBook,
  fetchedAt: number,
  avatarUrl: string | null,
): EmbedBuilder {
  const limit = book.asks.length > 0 || book.bids.length > 0 ? ' · up to 10 prices per table' : '';
  const footer = `Sell & buy orders${limit} · fetched ${formatUtcClock(new Date(fetchedAt))} UTC`;
  const embed = new EmbedBuilder()
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle(`${item.name} — sell & buy orders`)
    .setFooter({ text: footer });

  if (book.asks.length === 0 && book.bids.length === 0) {
    return embed.setColor(COLORS.muted).setDescription('No sell order and no buy order right now.');
  }

  const lines: string[] = [];
  if (book.asks.length === 0) {
    lines.push('No sell order right now.');
  } else {
    lines.push('**Sell orders**', renderOfferTable(book.asks));
  }
  if (book.bids.length === 0) {
    lines.push('No buy order right now.');
  } else {
    lines.push('**Buy orders**', renderOfferTable(book.bids));
  }
  return embed.setColor(COLORS.brand).setDescription(lines.join('\n'));
}

export async function handle(interaction: ChatInputCommandInteraction): Promise<void> {
  const userId = interaction.user.id;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    await rateLimiter.check(userId, 'price');
  } catch (err) {
    if (await answerRefusal(interaction, err)) return;
    throw err;
  }

  try {
    const item = await ItemCatalogue.resolve(interaction.options.getString('item', true));

    if (!item) {
      await interaction.editReply({ content: 'Pick an item from the list.' });
      return;
    }

    const { card, onMarket } = await renderPriceCard(item, selfAvatar(interaction));
    await interaction.editReply({
      ...card,
      // A muted card says the snapshot holds nothing to quote: there is nothing to post
      // and nothing to alert on either.
      components: onMarket
        ? [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
              ...watchButtons(item.itemId),
              new ButtonBuilder()
                .setCustomId(`price:depth:${item.itemId}`)
                .setLabel('Sell & buy orders')
                .setStyle(ButtonStyle.Secondary),
              ...shareButton(`price:share:${item.itemId}`).components,
            ),
          ]
        : [],
    });
  } catch (err) {
    logger.error('/price failed', { userId, error: err });
    await interaction.editReply({ content: formatUnexpectedError('/price', err) });
  }
}

/**
 * Parse the complete decimal item id from a `price:depth:<id>` button.
 *
 * An empty, non-decimal, unsafe or trailing token rejects instead of turning
 * into item 0 or another real item.
 */
function depthItemId(customId: string): number | null {
  const parts = customId.split(':');
  if (parts.length !== 3 || parts[0] !== 'price' || parts[1] !== 'depth') return null;
  const raw = parts[2];
  if (raw === undefined || !/^(0|[1-9]\d*)$/.test(raw)) return null;
  const itemId = Number(raw);
  return Number.isSafeInteger(itemId) ? itemId : null;
}

/**
 * The Offer Book button: fetch the top ten levels of both sides and reply with the card.
 */
export async function handleDepthButton(interaction: ButtonInteraction): Promise<void> {
  const startedAt = performance.now();
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  } catch (err) {
    logger.warn('offer book could not open', {
      interactionId: interaction.id,
      customId: interaction.customId,
      userId: interaction.user.id,
      ageMs:
        typeof interaction.createdTimestamp === 'number'
          ? Date.now() - interaction.createdTimestamp
          : null,
      elapsedMs: Math.round(performance.now() - startedAt),
      error: errorMessage(err),
    });
    return;
  }

  const userId = interaction.user.id;
  try {
    await rateLimiter.check(userId, 'price');
  } catch (err) {
    if (await answerRefusal(interaction, err)) return;
    logger.error('/price offer book rate limit failed', { userId, error: err });
    await safeReply(interaction, { content: formatUnexpectedError('/price', err) });
    return;
  }

  try {
    const itemId = depthItemId(interaction.customId);
    if (itemId === null) {
      await safeReply(interaction, { content: 'That item is gone from the catalogue.' });
      return;
    }
    const item = await ItemCatalogue.resolve(itemId);
    if (!item) {
      await safeReply(interaction, { content: 'That item is gone from the catalogue.' });
      return;
    }

    const snapshot = await getOfferBookCached(item.itemId);
    if (snapshot === null || snapshot.book === null) {
      await safeReply(interaction, {
        content: `${ICONS.warning} Sell & buy orders are unavailable right now. Try again shortly.`,
      });
      return;
    }

    await safeReply(interaction, {
      embeds: [
        renderOfferBookCard(item, snapshot.book, snapshot.fetchedAt, selfAvatar(interaction)),
      ],
    });
  } catch (err) {
    logger.error('/price offer book failed', { userId, error: err });
    await safeReply(interaction, { content: formatUnexpectedError('/price', err) });
  }
}

/** The watch button: open the `/watch` modal already pointed at this item. */
export async function handleWatchButton(interaction: ButtonInteraction): Promise<void> {
  const [, , rawItem, chosen] = interaction.customId.split(':');
  // Old cards carry no direction and keep the modal's typed row; new cards name it.
  const direction = chosen !== undefined && isDirection(chosen) ? chosen : undefined;

  try {
    await rateLimiter.check(interaction.user.id, 'watch');
  } catch (err) {
    if (err instanceof DeeError) {
      await interaction.reply({ content: err.message, flags: MessageFlags.Ephemeral });
      return;
    }
    throw err;
  }
  if (!(await requirePrivacyConsent(interaction, 'alerts', 'price_watch'))) return;

  const item = await ItemCatalogue.resolve(rawItem);
  if (!item) {
    await interaction.reply({
      content: 'That item is gone from the catalogue.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // the modal has to open inside Discord's 3 s budget and cannot be deferred, so
  // this reads one item: `latestQuotes()` scans every item and measured 2.9 s on a
  // 2.8 M-row dev table, which is exactly the timeout this handler must avoid.
  const quote = await SnapshotStore.latestQuote(item.itemId);

  try {
    await interaction.showModal(buildModal(item.itemId, item.name, quote?.ask ?? null, direction));
  } catch (err) {
    // A card outlives the 3 s interaction token: a click on an old card, or a
    // second one, fails here with 10062. discord.js raises that rejection as an
    // unhandled Client 'error', which killed the process on the dev stack, so
    // the miss is logged and dropped instead of propagating.
    logger.warn('watch modal could not open', {
      itemId: item.itemId,
      error: errorMessage(err),
    });
  }
}

/** The share button: post the same card to the channel, then say where it went. */
export async function handleShareButton(interaction: ButtonInteraction): Promise<void> {
  const itemId = Number(interaction.customId.split(':')[2]);

  await postToChannel(
    interaction,
    { command: '/price', bucket: 'price' },
    `price:${itemId}`,
    async () => {
      const item = await ItemCatalogue.resolve(itemId);
      if (!item) throw userError('That item is gone from the catalogue.', ErrCodes.INVALID_INPUT);

      const { card, onMarket } = await renderPriceCard(item, selfAvatar(interaction));
      if (!onMarket) {
        throw userError('That item is not on the market right now.', ErrCodes.INVALID_INPUT);
      }

      return card;
    },
  );
}

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  await respondWithItemChoices(interaction);
}
