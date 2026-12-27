/**
 * `/trades` — the market-wide trade pulse over 24 hours, 7 days, 30 days or 1 year.
 *
 * The card reads only the vendor trade summary's trade-only fields: most
 * traded items, highest-priced single trades, units traded and the latest
 * reported trade window. It never quotes listed depth or asks, and never calls
 * the highest-priced trade a largest trade (the API carries no quantity there).
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { Period } from '../domain/market.js';
import { TRADE_PULSE_TOP, type TradePulseItem } from '../domain/tradePulse.js';
import { getTradePulseCached } from '../services/IdleClansApi.js';
import { ItemCatalogue } from '../services/ItemCatalogue.js';
import { rateLimiter } from '../utils/RateLimiter.js';
import { DeeError, ErrCodes, errorMessage, formatUnexpectedError } from '../utils/errors.js';
import { safeReply } from '../ui/reply.js';
import { createLogger } from '../utils/logger.js';
import { answerRefusal } from '../ui/guard.js';
import { postToChannel, shareButton, type ChannelCard } from '../ui/share.js';
import { DATA_FIELD_NAME, tradesDataField } from '../ui/dataField.js';
import {
  COLORS,
  ICONS,
  brandAuthor,
  formatMoney,
  formatNumber,
  formatUnits,
  formatUtcDateTime,
  selfAvatar,
} from '../ui/theme.js';

const logger = createLogger('TRADES');

const RANGES = ['24h', '7d', '30d', '1y'] as const;
export type TradesRange = (typeof RANGES)[number];

/** The vendor period each display range asks for. */
const PERIOD: Record<TradesRange, Period> = {
  '24h': '1d',
  '7d': '7d',
  '30d': '30d',
  '1y': '1y',
};

const RANGE_LABEL: Record<TradesRange, string> = {
  '24h': '24 hours',
  '7d': '7 days',
  '30d': '30 days',
  '1y': '1 year',
};

const UNAVAILABLE_TEXT = `${ICONS.warning} The game did not answer the trade summary request. Try again in a minute.`;

function parseRange(value: string | null | undefined): TradesRange {
  return value === '7d' || value === '30d' || value === '1y' ? value : '24h';
}

type CardState =
  | { kind: 'ok'; card: ChannelCard }
  | { kind: 'empty'; card: ChannelCard }
  | { kind: 'unavailable' };

function baseEmbed(range: TradesRange, avatarUrl: string | null): EmbedBuilder {
  return new EmbedBuilder()
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle(`Market trades — last ${RANGE_LABEL[range]}`);
}

function nameOf(itemId: number, items: Map<number, { name: string }>): string {
  return items.get(itemId)?.name ?? 'Unknown item';
}

function plainItemLines(
  entries: TradePulseItem[],
  items: Map<number, { name: string }>,
  format: (item: TradePulseItem) => string,
): string[] {
  return entries.map((entry) => `${nameOf(entry.itemId, items)} — ${format(entry)}`);
}

async function renderCard(range: TradesRange, avatarUrl: string | null): Promise<CardState> {
  const base = baseEmbed(range, avatarUrl);
  const snapshot = await getTradePulseCached(PERIOD[range]);
  if (snapshot === null) return { kind: 'unavailable' };

  if (snapshot.mostTraded.length === 0 && snapshot.highestPriced.length === 0) {
    return {
      kind: 'empty',
      card: {
        embeds: [
          base
            .setColor(COLORS.muted)
            .setDescription(
              `No trades recorded in the last ${RANGE_LABEL[range]}. Try another range.`,
            )
            .setFooter({ text: 'Traded units · no trades' }),
        ],
      },
    };
  }

  const itemIds = [
    ...new Set([...snapshot.mostTraded, ...snapshot.highestPriced].map((entry) => entry.itemId)),
  ];
  const items = await ItemCatalogue.getByIds(itemIds);

  const lines = [
    `**${formatNumber(snapshot.itemsTraded)}** items traded · **${formatUnits(snapshot.totalUnits)}** units traded`,
  ];
  if (snapshot.latestTradeAt !== null) {
    lines.push(`-# Latest trade window ${formatUtcDateTime(new Date(snapshot.latestTradeAt))}`);
  }
  if (snapshot.mostTraded.length > 0) {
    lines.push('', '**Most traded**');
    lines.push(
      ...plainItemLines(
        snapshot.mostTraded,
        items,
        (entry) => `${formatUnits(entry.tradeVolume)} units`,
      ),
    );
  }
  if (snapshot.highestPriced.length > 0) {
    lines.push('', '**Highest-priced single trades**');
    lines.push(
      ...plainItemLines(snapshot.highestPriced, items, (entry) => formatMoney(entry.maxTradePrice)),
    );
  }

  return {
    kind: 'ok',
    card: {
      embeds: [
        base
          .setColor(COLORS.brand)
          .setDescription(lines.join('\n'))
          .addFields({
            name: DATA_FIELD_NAME,
            value: tradesDataField({
              rangeLabel: RANGE_LABEL[range],
              fetchedAt: new Date(snapshot.fetchedAt),
              itemsTraded: snapshot.itemsTraded,
              topCount: TRADE_PULSE_TOP,
            }),
          }),
      ],
    },
  };
}

/** The range menu, and the Post to channel button when the card holds facts. */
export function rangeControls(
  range: TradesRange,
  canShare = true,
): ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`trades:range:${range}`)
    .setPlaceholder(`Range: ${RANGE_LABEL[range]}`)
    .addOptions(
      RANGES.map((value) => ({
        label: RANGE_LABEL[value],
        value,
        default: value === range,
      })),
    );
  const rows: ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] = [
    new ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>().addComponents(menu),
  ];
  if (canShare) rows.push(shareButton(`trades:share:${range}`));
  return rows;
}

export const builder = new SlashCommandBuilder()
  .setName('trades')
  .setDescription('Most traded items and highest-priced trades')
  .addStringOption((opt) =>
    opt
      .setName('range')
      .setDescription('How far back to look')
      .addChoices(
        { name: '24h', value: '24h' },
        { name: '7d', value: '7d' },
        { name: '30d', value: '30d' },
        { name: '1y', value: '1y' },
      ),
  );

export async function handle(interaction: ChatInputCommandInteraction): Promise<void> {
  const userId = interaction.user.id;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    await rateLimiter.check(userId, 'trades');
  } catch (err) {
    if (await answerRefusal(interaction, err)) return;
    throw err;
  }

  try {
    const range = parseRange(interaction.options.getString('range'));
    const state = await renderCard(range, selfAvatar(interaction));
    if (state.kind === 'unavailable') {
      await interaction.editReply({ content: UNAVAILABLE_TEXT });
      return;
    }
    await interaction.editReply({
      ...state.card,
      components: rangeControls(range, state.kind === 'ok'),
    });
  } catch (err) {
    logger.error('/trades failed', { userId, error: err });
    await interaction.editReply({ content: formatUnexpectedError('/trades', err) });
  }
}

export async function handleRangeMenu(interaction: StringSelectMenuInteraction): Promise<void> {
  const userId = interaction.user.id;
  const range = parseRange(interaction.values[0]);

  try {
    await interaction.deferUpdate();
  } catch (err) {
    logger.warn('/trades range menu could not be acknowledged', {
      userId,
      error: errorMessage(err),
    });
    return;
  }

  try {
    await rateLimiter.check(userId, 'trades');
    const state = await renderCard(range, selfAvatar(interaction));
    if (state.kind === 'unavailable') {
      await safeReply(interaction, { content: UNAVAILABLE_TEXT, embeds: [], components: [] });
      return;
    }
    await interaction.editReply({
      ...state.card,
      components: rangeControls(range, state.kind === 'ok'),
      attachments: [],
    });
  } catch (err) {
    if (err instanceof DeeError) {
      await safeReply(interaction, { content: err.message, embeds: [], components: [] });
      return;
    }
    logger.error('/trades range failed', { userId, error: err });
    await safeReply(interaction, {
      content: formatUnexpectedError('/trades', err),
      embeds: [],
      components: [],
    });
  }
}

export async function handleShareButton(interaction: ButtonInteraction): Promise<void> {
  const range = parseRange(interaction.customId.split(':')[2]);

  await postToChannel(
    interaction,
    { command: '/trades', bucket: 'trades' },
    `trades:${range}`,
    async () => {
      const state = await renderCard(range, selfAvatar(interaction));
      if (state.kind === 'unavailable') {
        throw new DeeError(UNAVAILABLE_TEXT, 'E2', ErrCodes.API_REQUEST_FAILED, true);
      }
      if (state.kind === 'empty') {
        throw new DeeError(
          `${ICONS.warning} No trades recorded in the last ${RANGE_LABEL[range]}. Try another range.`,
          'E1',
          ErrCodes.INVALID_INPUT,
          true,
        );
      }
      return state.card;
    },
  );
}
