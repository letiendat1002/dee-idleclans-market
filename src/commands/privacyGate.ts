/**
 * The one consent prompt every data-storing surface uses.
 *
 * The prompt names the controller, the purpose, the stored fields and the
 * rights; it is answered with an explicit Agree or Decline. The caller stops
 * before writing anything; after agreeing, the person re-runs the command.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { PrivacyService } from '../services/PrivacyService.js';
import { safeReply } from '../ui/reply.js';
import { COLORS } from '../ui/theme.js';
import {
  PRIVACY_POLICY_VERSION,
  privacyConsentNotice,
  PRIVACY_URL,
  TERMS_URL,
  type PrivacyPurpose,
  type PrivacySource,
} from '../utils/legal.js';

/** What the consent prompt is allowed to answer. */
export type ConsentInteraction =
  ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;

/**
 * Whether this person already consented to the purpose at the current policy.
 *
 * When they did not, answer with the prompt and return false. The caller must
 * stop before writing anything.
 */
export async function requirePrivacyConsent(
  interaction: ConsentInteraction,
  purpose: PrivacyPurpose,
  source: PrivacySource,
): Promise<boolean> {
  if (await PrivacyService.hasConsent(interaction.user.id, purpose)) return true;

  const embed = new EmbedBuilder()
    .setColor(COLORS.brand)
    .setTitle('Before I store this')
    .setDescription(privacyConsentNotice(purpose))
    .setFooter({ text: 'Unofficial · not affiliated with Isam Games or Discord' });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setLabel('Privacy Policy').setStyle(ButtonStyle.Link).setURL(PRIVACY_URL),
    new ButtonBuilder().setLabel('Terms').setStyle(ButtonStyle.Link).setURL(TERMS_URL),
    new ButtonBuilder()
      .setLabel('Agree')
      .setStyle(ButtonStyle.Success)
      .setCustomId(`privacy:consent:accept:${purpose}:${source}:${PRIVACY_POLICY_VERSION}`),
    new ButtonBuilder()
      .setLabel('Decline')
      .setStyle(ButtonStyle.Secondary)
      .setCustomId('privacy:consent:decline'),
  );

  await safeReply(interaction, {
    embeds: [embed],
    components: [row],
    flags: MessageFlags.Ephemeral,
  });
  return false;
}
