/**
 * `/insight` — configure the market insights of a server.
 *
 * The insights are a channel post, like the digest, but they answer a different
 * question: the state of the book against its own history, not "what just
 * moved". The bot has no Manage Channels permission, so the owner creates the
 * channel first and points the command at it.
 *
 * Who may run it is a server decision, and Discord owns that decision: the
 * command is registered with `ManageGuild` as its default, and an admin narrows
 * or widens it in Server Settings > Integrations. The handler does not re-check
 * it -- that check cannot see the Integrations overrides.
 */
import {
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits,
  MessageFlags,
  ChannelType,
  InteractionContextType,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type Guild,
} from 'discord.js';
import { rateLimiter } from '../utils/RateLimiter.js';
import { DeeError, formatUnexpectedError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { canPost } from '../ui/channel.js';
import {
  selfAvatar,
  COLORS,
  ICONS,
  brandAuthor,
  countLabel,
  formatInterval,
  formatUtcDateTime,
  formatUtcDayMonth,
} from '../ui/theme.js';
import {
  InsightSettings,
  DEFAULT_MAX_CARDS_PER_DAY,
  MAX_CHANNELS_PER_GUILD,
} from '../services/InsightSettings.js';
import { InsightStore } from '../services/InsightStore.js';
import { ItemCatalogue } from '../services/ItemCatalogue.js';
import { respondWithItemChoices } from './itemChoices.js';
import { requirePrivacyConsent } from './privacyGate.js';
import { choose } from '../domain/insight/select.js';
import { renderHot, renderPublic } from '../ui/insightCard.js';
import { lastCompletedDay, type ScannedFinding } from '../domain/insight/scan.js';

const logger = createLogger('INSIGHT');

/** The most channels one guild may subscribe. */
const MAX_CHANNELS = MAX_CHANNELS_PER_GUILD;

/** The cadences the command offers, in hours: a rate cap, not a schedule. */
const HOUR_CHOICES = [1, 2, 4, 6, 12, 24];

export const builder = new SlashCommandBuilder()
  .setName('insight')
  .setDescription('Configure the market insights of this server')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub
      .setName('add')
      .setDescription('Subscribe a channel to the market insights')
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Channel for the market insights')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('remove')
      .setDescription('Unsubscribe a channel from the market insights')
      .addStringOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Channel to unsubscribe')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sub) =>
    sub.setName('list').setDescription('Show the insight channel of this server'),
  )
  .addSubcommand((sub) =>
    sub
      .setName('interval')
      .setDescription('Set how often daily insights may post')
      .addIntegerOption((opt) =>
        opt
          .setName('hours')
          .setDescription('Hours between posts')
          .setRequired(true)
          .addChoices(
            ...HOUR_CHOICES.map((hours) => ({
              name: `${hours} ${hours === 1 ? 'hour' : 'hours'}`,
              value: hours,
            })),
          ),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('preview')
      .setDescription('Show the insight cards of the latest built day')
      .addStringOption((opt) =>
        opt
          .setName('item')
          .setDescription('Item to preview')
          .setAutocomplete(true)
          .setRequired(false),
      ),
  );

/**
 * Whether the bot can no longer post in a channel: the channel is gone, or the
 * bot may not post in it.
 *
 * A row in that state is kept, not deleted: the job logs it and `/insight list`
 * shows it, so the owner sees why the channel went quiet.
 */
function cannotPost(channelId: string, guild: Guild): boolean {
  const me = guild.members.me;
  const channel = guild.channels.cache.get(channelId);
  if (!channel || !me) return true;
  return !canPost(channel, me);
}

/** Subscribe a channel to the insights. */
async function handleAdd(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
  const option = interaction.options.getChannel('channel', true);
  const cached = guild.channels.cache.get(option.id);
  const me = guild.members.me;

  if (!cached || !me) {
    await interaction.editReply({
      content: 'I cannot see that channel. Pick another one and run the command again.',
    });
    return;
  }

  if (cached.type !== ChannelType.GuildText && cached.type !== ChannelType.GuildAnnouncement) {
    await interaction.editReply({ content: 'The insights need a text channel.' });
    return;
  }

  if (!canPost(cached, me)) {
    await interaction.editReply({
      content: 'I cannot post in that channel. Grant me View Channel and Send Messages there.',
    });
    return;
  }

  // A row the bot can no longer post to is replaced: it is kept so the failure
  // stays visible, and a new channel is how the owner answers it.
  const existing = await InsightSettings.listChannels(guild.id);
  const off = existing.find((row) => cannotPost(row.channelId, guild));
  if (off) await InsightSettings.removeChannel(guild.id, off.channelId);

  const channel = await InsightSettings.addChannel(guild.id, option.id);

  const avatarUrl = selfAvatar(interaction);
  const embed = new EmbedBuilder()
    .setColor(COLORS.success)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle(`Insights on — #${cached.name}`)
    .setDescription(
      [
        `${ICONS.digest} Daily insights post in #${cached.name}, at most every ${formatInterval(channel.intervalMin)}. Hot moves post as they happen. They never push a notification.`,
        'Quiet days mean no claim was strong enough to post, or the cap or cooldown held them.',
        'A hot move rests at least 4 hours before the same item can post hot again.',
        '/insight list shows whether I can still post here.',
        '',
        `A server can subscribe at most ${countLabel(MAX_CHANNELS)}.`,
      ].join('\n'),
    );

  await interaction.editReply({ embeds: [embed] });
}

/** Unsubscribe a channel from the insights. */
async function handleRemove(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
  const channelId = interaction.options.getString('channel', true);
  const removed = await InsightSettings.removeChannel(guild.id, channelId);

  if (removed === 0) {
    await interaction.editReply({ content: 'That channel does not receive insights.' });
    return;
  }

  const name = guild.channels.cache.get(channelId)?.name ?? channelId;
  const avatarUrl = selfAvatar(interaction);
  const embed = new EmbedBuilder()
    .setColor(COLORS.success)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle(`Insights off — #${name}`)
    .setDescription(`The insights no longer post in #${name}.`);

  await interaction.editReply({ embeds: [embed] });
}

/** Show the insight channel of the guild and its cadence. */
async function handleList(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
  const channels = await InsightSettings.listChannels(guild.id);
  const avatarUrl = selfAvatar(interaction);

  const lines = await Promise.all(
    channels.map(async (channel) => {
      const name = guild.channels.cache.get(channel.channelId)?.name ?? channel.channelId;
      if (cannotPost(channel.channelId, guild)) {
        return `#${name} — off — I can no longer post there`;
      }
      const last =
        channel.lastSentAt === null
          ? 'no insight sent yet'
          : `last post ${formatUtcDateTime(channel.lastSentAt)}`;
      const waiting = await InsightStore.pendingCount(channel.channelId);
      const pending =
        waiting === 0 ? '' : ` · ${waiting} ${waiting === 1 ? 'finding' : 'findings'} waiting`;
      const hotWaiting = await InsightStore.pendingHotCount(channel.channelId);
      const hotPending =
        hotWaiting === 0
          ? ''
          : ` · ${hotWaiting} hot ${hotWaiting === 1 ? 'finding' : 'findings'} waiting`;
      return `#${name} — every ${formatInterval(channel.intervalMin)} · ${last}${pending}${hotPending}`;
    }),
  );

  const embed = new EmbedBuilder()
    .setColor(channels.length === 0 ? COLORS.muted : COLORS.brand)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle('Insight channels')
    .setDescription(
      channels.length === 0
        ? 'No channel receives insights yet. Run `/insight add #channel` to pick one.'
        : [`${countLabel(channels.length)} subscribed.`, '', ...lines].join('\n'),
    );

  await interaction.editReply({ embeds: [embed] });
}

/** Set the rate cap of the guild's insight channel. */
async function handleInterval(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
): Promise<void> {
  const hours = interaction.options.getInteger('hours', true);
  const channels = await InsightSettings.listChannels(guild.id);
  const channel = channels[0];

  if (!channel) {
    await interaction.editReply({
      content: 'No channel receives insights yet. Run `/insight add #channel` first.',
    });
    return;
  }

  const stored = await InsightSettings.setIntervalMinutes(guild.id, channel.channelId, hours * 60);

  const avatarUrl = selfAvatar(interaction);
  const embed = new EmbedBuilder()
    .setColor(COLORS.brand)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle('Insights cadence')
    .setDescription(`Daily insights post at most every ${formatInterval(stored)} in this server.`);

  await interaction.editReply({ embeds: [embed] });
}

/**
 * Show what the insights would post today.
 *
 * The path is the read-only half of the job: the features of the last completed
 * day, the claims they make, and the cards the channel would receive. Nothing
 * is queued, delivered or stamped, so the preview cannot spend the day of the
 * channel it describes.
 */
async function handlePreview(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
): Promise<void> {
  const now = new Date();
  const asOf = lastCompletedDay(now);

  if (!(await InsightStore.hasFeatureDay(asOf))) {
    await interaction.editReply({
      content: `The features of ${formatUtcDayMonth(asOf)} are not built yet, so there is nothing to show.`,
    });
    return;
  }

  const findings = await InsightStore.scan(asOf);
  const subscription = (await InsightSettings.listChannels(guild.id))[0] ?? null;
  const cap = subscription?.maxCardsPerDay ?? DEFAULT_MAX_CARDS_PER_DAY;
  const state = subscription
    ? await InsightStore.deliveryState(subscription.channelId, now)
    : { lastSentByItem: new Map<number, Date>(), postedToday: 0, hotPostedToday: 0 };

  // `choose` hands back the same objects, so the subject of the card rides along.
  const picked = choose(
    findings,
    cap - state.postedToday,
    state.lastSentByItem,
    now,
  ) as ScannedFinding[];

  // The hot section shares this preview's built-day gate for now: no feature
  // day built yet means no preview at all, hot included.
  const hot = await InsightStore.scanHot(now);

  const raw = interaction.options.getString('item');
  if (raw !== null) {
    const item = await ItemCatalogue.resolve(raw);

    if (!item) {
      await interaction.editReply({
        content: 'I do not know this item. Pick one from the list.',
      });
      return;
    }

    const mine = picked.filter((finding) => finding.itemId === item.itemId);
    const hotMine = hot.filter((finding) => finding.itemId === item.itemId).slice(0, 1);
    if (mine.length === 0 && hotMine.length === 0) {
      await interaction.editReply({
        content: `No card for ${item.name} today: no claim was strong enough, or the cap or cooldown held it.`,
      });
      return;
    }

    await interaction.editReply({
      embeds: [
        ...mine.map((finding) => renderPublic(finding, finding.subject).embeds[0]),
        ...hotMine.map((finding) => renderHot(finding.subject).embeds[0]),
      ],
    });
    return;
  }

  if (picked.length === 0 && hot.length === 0) {
    await interaction.editReply({
      content: 'No card today: no claim was strong enough, or the cap or cooldown held it.',
    });
    return;
  }

  const eligible = new Set(findings.map((finding) => finding.itemId)).size;
  await interaction.editReply({
    content: `${eligible} ${eligible === 1 ? 'item' : 'items'} eligible · ${picked.length} ${picked.length === 1 ? 'card' : 'cards'} today.`,
    embeds: [
      ...picked.map((finding) => renderPublic(finding, finding.subject).embeds[0]),
      ...(hot[0] ? [renderHot(hot[0].subject).embeds[0]] : []),
    ],
  });
}

export async function handle(interaction: ChatInputCommandInteraction): Promise<void> {
  const userId = interaction.user.id;

  if (!interaction.inCachedGuild()) return;

  // ACK before any I/O: Discord drops an unanswered interaction 3s after the click.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;

  try {
    await rateLimiter.check(userId, 'insight');
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'add') {
      if (!(await requirePrivacyConsent(interaction, 'insight', 'insight'))) return;
    }

    if (subcommand === 'add') {
      await handleAdd(interaction, guild);
    } else if (subcommand === 'remove') {
      await handleRemove(interaction, guild);
    } else if (subcommand === 'list') {
      await handleList(interaction, guild);
    } else if (subcommand === 'interval') {
      await handleInterval(interaction, guild);
    } else if (subcommand === 'preview') {
      await handlePreview(interaction, guild);
    }
  } catch (err) {
    if (err instanceof DeeError) {
      logger.warn('/insight refused', { userId, error: err });
      await interaction.editReply({ content: err.message });
      return;
    }

    logger.error('/insight failed', { userId, error: err });
    const msg = formatUnexpectedError('/insight', err);
    await interaction.editReply({ content: msg });
  }
}

/** Offer the choices of the subcommand that asked for them. */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const guild = interaction.guild;
  if (!guild) {
    await interaction.respond([]);
    return;
  }

  if (interaction.options.getSubcommand() === 'preview') {
    await respondWithItemChoices(interaction);
    return;
  }

  const focused = interaction.options.getFocused(false).toLowerCase();
  const channels = await InsightSettings.listChannels(guild.id);
  const choices: Array<{ name: string; value: string }> = [];
  const used = new Set<string>();

  for (const channel of channels) {
    const name = guild.channels.cache.get(channel.channelId)?.name ?? channel.channelId;
    if (focused.length > 0 && !name.toLowerCase().includes(focused)) continue;

    let label = name;
    while (used.has(label)) label = `${name} (${channel.channelId})`;
    used.add(label);

    choices.push({ name: label.slice(0, 100), value: channel.channelId });
    if (choices.length >= 25) break;
  }

  await interaction.respond(choices);
}
