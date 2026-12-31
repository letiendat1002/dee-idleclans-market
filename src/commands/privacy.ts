/**
 * `/privacy` — what the bot stores about the caller, and how to erase it.
 *
 * The command is deliberately private and available without consent: a person
 * must be able to inspect and remove their data even before they agree to
 * anything. The delete subcommand only opens a confirmation; the button does
 * the local transaction and clears the cached DM channel.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { PrivacyService } from '../services/PrivacyService.js';
import { DmChannelStore } from '../services/DmChannelStore.js';
import { safeReply } from '../ui/reply.js';
import { formatUnexpectedError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import {
  CONTACT_EMAIL,
  CONTROLLER_NAME,
  PRIVACY_POLICY_VERSION,
  PRIVACY_PURPOSES,
  PRIVACY_PURPOSE_LABEL,
  PRIVACY_URL,
  TERMS_URL,
  isValidConsentPair,
  isPrivacyPurpose,
  isPrivacySource,
} from '../utils/legal.js';

const logger = createLogger('PRIVACY');

/** The footer every privacy card carries. */
const FOOTER = 'Unofficial · not affiliated with Isam Games or Discord';

export const builder = new SlashCommandBuilder()
  .setName('privacy')
  .setDescription('See what the bot stores about you and delete it')
  .addSubcommand((sub) => sub.setName('show').setDescription('Show the data stored about you'))
  .addSubcommand((sub) =>
    sub.setName('delete').setDescription('Delete your price alerts, consent and cached DM channel'),
  );

/** The confirmation card before a local erasure. */
function deleteCard(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0xdc2626)
    .setTitle('Delete your data?')
    .setDescription(
      [
        'This removes your **price alerts**, **consent records** and **cached DM channel**.',
        'Server digest, insight and vault subscriptions stay in the server; they are no longer attributed to you.',
        'Backups may still contain a copy for up to 7 days locally and 3 days off-site. This cannot be undone.',
      ].join('\n'),
    )
    .setFooter({ text: FOOTER });
}

/** The confirmation buttons. */
function deleteButtons(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel('Delete my data')
      .setStyle(ButtonStyle.Danger)
      .setCustomId('privacy:delete:confirm'),
    new ButtonBuilder()
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Secondary)
      .setCustomId('privacy:delete:cancel'),
  );
}

/** Build the data notice of one person. */
async function showCard(userId: string): Promise<EmbedBuilder> {
  const [alerts, consents] = await Promise.all([
    PrivacyService.watchlistCount(userId),
    PrivacyService.listConsents(userId),
  ]);
  const byPurpose = new Map(consents.map((consent) => [consent.purpose, consent]));

  const consentLines = PRIVACY_PURPOSES.map((purpose) => {
    const consent = byPurpose.get(purpose);
    if (!consent) return `• **${PRIVACY_PURPOSE_LABEL[purpose]}** — not recorded`;
    const date = consent.consentedAt.toISOString().slice(0, 10);
    return `• **${PRIVACY_PURPOSE_LABEL[purpose]}** — agreed ${date} (${consent.source})`;
  });

  return new EmbedBuilder()
    .setColor(0x6366f1)
    .setTitle('Your data')
    .setDescription(
      [
        `Controller: **${CONTROLLER_NAME}** · ${CONTACT_EMAIL}`,
        `Policy version: **${PRIVACY_POLICY_VERSION}**`,
        '',
        `**Price alerts:** ${alerts} stored.`,
        '',
        '**Consent records:**',
        ...consentLines,
        '',
        'Server digest, insight and vault subscriptions are not linked to you.',
        'The bot database does not store message content, email addresses or payment details. Support emails and donation records are handled as described in the policy.',
        `Backups may keep deleted data for up to 7 days locally and 3 days off-site. Diagnostic logs contain no Discord IDs and rotate at 3 × 10 MB.`,
        '',
        `[Privacy Policy](${PRIVACY_URL}) · [Terms](${TERMS_URL}) · Use \`/privacy delete\` to erase your data.`,
      ].join('\n'),
    )
    .setFooter({ text: FOOTER });
}

/**
 * Handle `/privacy show` and `/privacy delete`.
 */
export async function handle(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (interaction.options.getSubcommand() === 'delete') {
      await safeReply(interaction, {
        embeds: [deleteCard()],
        components: [deleteButtons()],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const embed = await showCard(interaction.user.id);
    await interaction.editReply({ embeds: [embed] });
  } catch (err) {
    logger.error('/privacy failed', { error: err });
    await safeReply(interaction, {
      content: formatUnexpectedError('/privacy', err),
      flags: MessageFlags.Ephemeral,
    });
  }
}

/** Answer a consent button, a delete confirmation or a cancel. */
export async function handleButton(interaction: ButtonInteraction): Promise<void> {
  const parts = interaction.customId.split(':');

  try {
    if (interaction.customId === 'privacy:consent:decline') {
      await safeReply(interaction, {
        content: 'Declined. Nothing was stored; read-only commands still work.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.customId.startsWith('privacy:consent:accept:')) {
      const purpose = parts[3] ?? '';
      const source = parts[4] ?? '';
      const version = parts[5] ?? '';
      if (
        !isPrivacyPurpose(purpose) ||
        !isPrivacySource(source) ||
        !isValidConsentPair(purpose, source) ||
        version !== PRIVACY_POLICY_VERSION
      ) {
        await safeReply(interaction, {
          content: 'That consent prompt is no longer valid. Run the command again.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await PrivacyService.recordConsent(interaction.user.id, purpose, source);
      await safeReply(interaction, {
        content: `Consent recorded for ${PRIVACY_PURPOSE_LABEL[purpose]}. Run the command again to continue; \`/privacy\` shows or deletes your data.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.customId === 'privacy:delete:cancel') {
      await safeReply(interaction, {
        content: 'Nothing was deleted.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.customId === 'privacy:delete:confirm') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const counts = await PrivacyService.deleteUserData(interaction.user.id);
      await DmChannelStore.remove(interaction.user.id);
      const embed = new EmbedBuilder()
        .setColor(0x22c55e)
        .setTitle('Your data was deleted')
        .setDescription(
          [
            `Removed **${counts.watchlists}** price alert${counts.watchlists === 1 ? '' : 's'} and **${counts.consents}** consent record${counts.consents === 1 ? '' : 's'}.`,
            'The cached DM channel was cleared. Server subscriptions remain and are no longer attributed to you.',
            'Backups may still contain a copy for up to 7 days locally and 3 days off-site.',
          ].join('\n'),
        )
        .setFooter({ text: FOOTER });
      await interaction.editReply({ embeds: [embed] });
      return;
    }

    await safeReply(interaction, {
      content: 'That privacy button is no longer valid.',
      flags: MessageFlags.Ephemeral,
    });
  } catch (err) {
    logger.error('/privacy button failed', { error: err });
    await safeReply(interaction, {
      content: formatUnexpectedError('/privacy', err),
      flags: MessageFlags.Ephemeral,
    });
  }
}
