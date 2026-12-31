/**
 * `/watch` — arm a price alert that arrives in a DM.
 *
 * The command is two steps: the command carries the direction as a choice and
 * opens a modal, the modal asks only for the threshold, and only the modal
 * submit writes the alert. The direction lives in the command because a modal
 * offers text inputs only: typing `below` into a field is a mistake waiting to
 * happen, while the two directions are a closed set.
 */
import {
  SlashCommandBuilder,
  EmbedBuilder,
  ModalBuilder,
  ActionRowBuilder,
  TextInputBuilder,
  TextInputStyle,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { ItemCatalogue } from '../services/ItemCatalogue.js';
import { respondWithItemChoices } from './itemChoices.js';
import { SnapshotStore } from '../services/SnapshotStore.js';
import { WatchlistService } from '../services/WatchlistService.js';
import { requirePrivacyConsent } from './privacyGate.js';
import { rateLimiter } from '../utils/RateLimiter.js';
import { createLogger } from '../utils/logger.js';
import { DeeError, formatUnexpectedError } from '../utils/errors.js';
import { safeReply } from '../ui/reply.js';
import { answerRefusal } from '../ui/guard.js';
import { selfAvatar, COLORS, ICONS, brandAuthor, formatMoney, priceFooter } from '../ui/theme.js';

const logger = createLogger('WATCH');

/** The prefix of the modal id: it carries the item the alert is about. */
const MODAL_PREFIX = 'watch:';

export const builder = new SlashCommandBuilder()
  .setName('watch')
  .setDescription('Get a DM when the price of an item crosses your threshold')
  .addStringOption((opt) =>
    opt.setName('item').setDescription('Item name').setAutocomplete(true).setRequired(true),
  )
  .addStringOption((opt) =>
    opt
      .setName('direction')
      .setDescription('Which way the price has to move')
      .setRequired(true)
      .addChoices(
        { name: 'falls below the threshold', value: 'below' },
        { name: 'rises above the threshold', value: 'above' },
      ),
  );

/** The directions an alert may take. */
export type AlertDirection = 'below' | 'above';

/** True when `value` is one of the two directions. */
export function isDirection(value: string): value is AlertDirection {
  return value === 'below' || value === 'above';
}

/**
 * The modal that asks for the threshold.
 *
 * The threshold is pre-filled with the current ask, so the common alert needs one
 * number typed and nothing else. A modal opened without a direction (a card drawn
 * before the direction moved into the command) keeps the typed direction row, so
 * old messages in a channel still work.
 */
export function buildModal(
  itemId: number,
  itemName: string,
  currentAsk: number | null,
  direction?: AlertDirection,
): ModalBuilder {
  const prefill = currentAsk === null || currentAsk <= 0 ? '' : String(Math.round(currentAsk));
  const mode = direction === undefined ? '' : `:${direction}`;
  const modal = new ModalBuilder()
    .setCustomId(`${MODAL_PREFIX}${itemId}${mode}`)
    .setTitle(`Watch ${itemName}`.slice(0, 45));

  if (direction === undefined) {
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('direction')
          .setLabel('Direction: below or above')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('below')
          .setRequired(true),
      ),
    );
  }

  return modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId('threshold')
        .setLabel(
          direction === 'above'
            ? 'Alert when the sell price rises above'
            : 'Alert when the sell price falls below',
        )
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('3200')
        .setRequired(true)
        .setValue(prefill),
    ),
  );
}

export async function handle(interaction: ChatInputCommandInteraction): Promise<void> {
  const userId = interaction.user.id;
  const rawItem = interaction.options.getString('item', true);
  const chosen = interaction.options.getString('direction', true);
  const direction: AlertDirection = isDirection(chosen) ? chosen : 'below';

  try {
    await rateLimiter.check(userId, 'watch');
  } catch (err) {
    if (await answerRefusal(interaction, err)) return;
    throw err;
  }
  if (!(await requirePrivacyConsent(interaction, 'alerts', 'watch'))) return;

  try {
    const item = await ItemCatalogue.resolve(rawItem);

    if (!item) {
      await safeReply(interaction, {
        content: 'I do not know this item. Pick one from the list.',
        flags: 64,
      });
      return;
    }

    // one item, not every item: `latestQuotes()` scans the whole table and measured
    // 2.9 s on a 2.8 M-row dev table, past the 3 s the command has before it answers.
    const quote = await SnapshotStore.latestQuote(item.itemId);
    const ask = quote?.ask ?? null;

    // a deferred interaction cannot open a modal: Discord rejects it as
    // already acknowledged, so the modal answers the command directly
    await interaction.showModal(buildModal(item.itemId, item.name, ask, direction));
  } catch (err) {
    logger.error('/watch failed', { userId, error: err });
    await safeReply(interaction, { content: formatUnexpectedError('/watch', err), flags: 64 });
  }
}

/**
 * Handle the modal of `/watch`: validate the input, arm the alert and answer
 * with the confirmation.
 */
export async function handleWatchModal(interaction: ModalSubmitInteraction): Promise<void> {
  if (!(await requirePrivacyConsent(interaction, 'alerts', 'watch_modal'))) return;
  try {
    const [rawId, chosen] = interaction.customId.slice(MODAL_PREFIX.length).split(':');
    const itemId = Number(rawId);
    // A card drawn before the direction moved into the command still asks for it
    // in the modal; the field is absent when the id already carries the direction.
    let typed = chosen ?? '';
    if (typed === '' && interaction.fields.fields.has('direction')) {
      typed = interaction.fields.getTextInputValue('direction').trim().toLowerCase();
    }
    const direction = isDirection(typed) ? typed : null;
    const thresholdRaw = interaction.fields.getTextInputValue('threshold').trim();

    if (direction === null) {
      await safeReply(interaction, {
        content: 'The direction must be **below** or **above**. Run `/watch` again to retry.',
        flags: 64,
      });
      return;
    }

    const threshold = Number(thresholdRaw);
    if (!/^\d+$/.test(thresholdRaw) || !Number.isSafeInteger(threshold) || threshold <= 0) {
      await safeReply(interaction, {
        content:
          'The threshold must be a positive whole number of gold. Run `/watch` again to retry.',
        flags: 64,
      });
      return;
    }

    const item = await ItemCatalogue.getById(itemId);
    if (!item) {
      await safeReply(interaction, { content: 'I do not know this item.', flags: 64 });
      return;
    }

    await WatchlistService.add(
      interaction.user.id,
      interaction.guildId,
      itemId,
      direction,
      threshold,
    );

    // one item, not every item: the modal submit must answer inside 3 s and the
    // full-table scan measured 2.9 s, so the success reply arrived expired.
    const quote = await SnapshotStore.latestQuote(itemId);
    const ask = quote?.ask ?? null;

    const snapshotAt = await SnapshotStore.latestSnapshotAt();
    const avatarUrl = selfAvatar(interaction);
    const askText = ask === null || ask <= 0 ? 'no sell order' : formatMoney(ask);
    const motion = direction === 'below' ? `${ICONS.down} falls below` : `${ICONS.up} rises above`;
    const alreadyCrossed =
      ask !== null && ask > 0 && (direction === 'below' ? ask < threshold : ask > threshold);
    const crossedLine = alreadyCrossed
      ? `\n-# The sell price is already ${direction} that, so the alert fires on the next check.`
      : '';

    const embed = new EmbedBuilder()
      .setColor(COLORS.success)
      .setAuthor(brandAuthor(avatarUrl))
      .setTitle(`Alert armed — ${item.name}`)
      .setDescription(
        `A DM when the sell price ${motion} **${formatMoney(threshold)}**.${crossedLine}`,
      )
      .addFields(
        { name: 'Sell price now', value: askText, inline: true },
        {
          name: 'What happens next',
          value:
            'It fires once, then re-arms when the price comes back. DMs from this server must be on.',
          inline: true,
        },
      )
      .setFooter({ text: priceFooter(snapshotAt) });

    await safeReply(interaction, { embeds: [embed], flags: 64 });
  } catch (err) {
    if (err instanceof DeeError) {
      logger.warn('/watch modal refused', { userId: interaction.user.id, error: err });
      await safeReply(interaction, { content: err.message, flags: 64 });
      return;
    }
    logger.error('/watch modal failed', { userId: interaction.user.id, error: err });
    await safeReply(interaction, { content: formatUnexpectedError('/watch', err), flags: 64 });
  }
}

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  await respondWithItemChoices(interaction);
}
