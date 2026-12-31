/**
 * `/vault` — follow the vault of a clan in a channel.
 *
 * The bot reads the public clan log of the game and posts the ins and outs of
 * the vault: what a member added, what a member withdrew and what moved
 * between the tiers. The bot has no Manage Channels permission, so it cannot
 * create the channel — the owner creates it first and points the command at
 * it.
 *
 * The command is a set of subcommands: `add`, `remove`, `list` and `recent`.
 *
 * Who may point the bot at a clan is a server decision, and Discord owns that
 * decision: the command is registered with `ManageGuild` as its default, and a
 * server admin narrows or widens it in Server Settings > Integrations. The
 * handler does not re-check the permission -- that check cannot see the
 * Integrations overrides, so it would be a second and wrong source of truth.
 * The permission of the bot is only ever asked about posting.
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
import { errorMessage, DeeError, formatUnexpectedError } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { answerRefusal } from '../ui/guard.js';
import { canPost } from '../ui/channel.js';
import { selfAvatar, COLORS, ICONS, brandAuthor, formatUtcDateTime } from '../ui/theme.js';
import { VaultLog, MAX_VAULT_CHANNELS_PER_GUILD } from '../services/VaultLog.js';
import { getClanLogs } from '../services/IdleClansApi.js';
import { vaultBody, vaultFooter, vaultRollupLines, vaultWindow } from '../jobs/VaultNotifier.js';
import { requirePrivacyConsent } from './privacyGate.js';

const logger = createLogger('VAULT');

/** The most channels one guild may follow with the clan vault. */
const MAX_CHANNELS = MAX_VAULT_CHANNELS_PER_GUILD;

/** The most entries one card prints, the same cap the feed uses. */
const MAX_ENTRIES = 30;

/** The upstream clan-log cap: `/vault recent` fetches the window and picks the newest entries. */
const CLAN_LOG_FETCH_LIMIT = 500;

export const builder = new SlashCommandBuilder()
  .setName('vault')
  .setDescription('Follow the clan vault of a clan in a channel')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) =>
    sub
      .setName('add')
      .setDescription('Subscribe a channel to the vault of a clan')
      .addStringOption((opt) =>
        opt
          .setName('clan')
          .setDescription('Name of the clan, exactly as written in game')
          .setRequired(true),
      )
      .addChannelOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Channel for the clan vault')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('remove')
      .setDescription('Unsubscribe a channel from the vault of a clan')
      .addStringOption((opt) =>
        opt
          .setName('clan')
          .setDescription('Name of the clan')
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((opt) =>
        opt
          .setName('channel')
          .setDescription('Channel to unsubscribe')
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sub) =>
    sub.setName('list').setDescription('Show the clan vault channels of this server'),
  )
  .addSubcommand((sub) =>
    sub
      .setName('recent')
      .setDescription('Show the newest entries of a clan vault')
      .addStringOption((opt) =>
        opt
          .setName('clan')
          .setDescription('Name of the clan')
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addIntegerOption((opt) =>
        opt
          .setName('limit')
          .setDescription('How many entries to show (1-30, default 20)')
          .setMinValue(1)
          .setMaxValue(MAX_ENTRIES),
      ),
  );

/**
 * Subscribe a channel to the vault of a clan.
 */
async function handleAdd(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
  const clan = interaction.options.getString('clan', true).trim();
  const option = interaction.options.getChannel('channel', true);
  const cached = guild.channels.cache.get(option.id);
  const me = guild.members.me;

  if (clan.length === 0) {
    await interaction.editReply({ content: 'Name the clan the channel follows.' });
    return;
  }

  if (!cached || !me) {
    await interaction.editReply({
      content: 'I cannot see that channel. Pick another one and run the command again.',
    });
    return;
  }

  if (cached.type !== ChannelType.GuildText && cached.type !== ChannelType.GuildAnnouncement) {
    await interaction.editReply({ content: 'The clan vault needs a text channel.' });
    return;
  }

  if (!canPost(cached, me)) {
    await interaction.editReply({
      content: 'I cannot post in that channel. Grant me View Channel and Send Messages there.',
    });
    return;
  }

  // The game is the only source of truth for a clan name: the log endpoint 404s
  // for a name it does not know and matches capital letters exactly. Without this
  // check a typo becomes a subscription that 404s on every poll and never posts.
  let known: Awaited<ReturnType<typeof getClanLogs>> | null = null;
  try {
    known = await getClanLogs(clan, 1);
  } catch (err) {
    // The game being unreachable is not a reason to refuse: the poll can still
    // pick the clan up later. A wrong name is the only thing worth refusing.
    logger.warn('clan check failed, subscribing anyway', {
      clanName: clan,
      error: errorMessage(err),
    });
  }

  if (known !== null && known.length === 0) {
    await interaction.editReply({
      content: `The game has no vault log for a clan named **${clan}**. The name must match the capital letters exactly. Nothing was subscribed.`,
    });
    return;
  }

  await VaultLog.subscribe(guild.id, option.id, clan);

  const avatarUrl = selfAvatar(interaction);
  const embed = new EmbedBuilder()
    .setColor(COLORS.success)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle(`Clan vault on — #${cached.name}`)
    .setDescription(
      [
        `${ICONS.vault} The vault of ${clan} posts in #${cached.name}. Posts arrive without a ping.`,
        'It starts with the next entry; the history before it is not backfilled.',
        '',
        `A server can follow at most ${MAX_CHANNELS} channels.`,
        'The game can deliver an entry about 30 minutes late.',
        ...(known === null
          ? ['The game could not be checked just now. A name that is not exact will post nothing.']
          : []),
      ].join('\n'),
    );

  await interaction.editReply({ embeds: [embed] });
}

/**
 * Unsubscribe a channel from the vault of a clan.
 *
 * The channel option is a string, not a channel picker: Discord offers
 * autocomplete on string options only, and the choice carries the id of the
 * channel.
 */
async function handleRemove(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
  const clan = interaction.options.getString('clan', true).trim();
  const channelId = interaction.options.getString('channel', true);
  const removed = await VaultLog.unsubscribe(guild.id, channelId, clan);

  if (removed === 0) {
    await interaction.editReply({
      content: `That channel does not follow the vault of ${clan}.`,
    });
    return;
  }

  const name = guild.channels.cache.get(channelId)?.name ?? channelId;
  const avatarUrl = selfAvatar(interaction);
  const embed = new EmbedBuilder()
    .setColor(COLORS.success)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle(`Clan vault off — #${name}`)
    .setDescription(`${ICONS.vault} #${name} no longer follows the vault of ${clan}.`);

  await interaction.editReply({ embeds: [embed] });
}

/**
 * Show the channels of the guild that follow a clan vault.
 */
async function handleList(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
  const subscriptions = await VaultLog.listSubscriptions(guild.id);
  const clans = new Set(subscriptions.map((row) => row.clanName));
  const channels = new Set(subscriptions.map((row) => row.channelId));

  const lines = subscriptions.map((row) => {
    const name = guild.channels.cache.get(row.channelId)?.name ?? row.channelId;
    const stamp =
      row.lastPostedAt === null
        ? 'nothing posted yet'
        : `last post ${formatUtcDateTime(row.lastPostedAt)}`;
    return `#${name} · ${row.clanName} — ${stamp}`;
  });

  const avatarUrl = selfAvatar(interaction);
  const embed = new EmbedBuilder()
    .setColor(subscriptions.length === 0 ? COLORS.muted : COLORS.brand)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle('Clan vault channels')
    .setDescription(
      [
        `${ICONS.vault} ${channels.size} of ${MAX_CHANNELS} channels subscribed · ${clans.size} ${
          clans.size === 1 ? 'clan' : 'clans'
        }.`,
        '',
        ...(lines.length === 0
          ? ['No channel follows a clan vault yet. Follow one with `/vault add`.']
          : lines),
      ].join('\n'),
    );

  await interaction.editReply({ embeds: [embed] });
}

/**
 * Show the newest entries of a clan, exactly as they appear in the posts.
 *
 * The roll-up sums the entries the bot stored; it is a recorded change, never
 * a vault balance, because the game publishes deltas only.
 */
async function handleRecent(interaction: ChatInputCommandInteraction): Promise<void> {
  const clan = interaction.options.getString('clan', true).trim();
  const limit = interaction.options.getInteger('limit') ?? 20;

  if (clan.length === 0) {
    await interaction.editReply({ content: 'Name the clan to read.' });
    return;
  }

  const entries = await getClanLogs(clan, CLAN_LOG_FETCH_LIMIT);
  const events = VaultLog.recentFromLog(clan, entries, limit);
  const rollup = await VaultLog.rollup(clan);
  const rollupLines = vaultRollupLines(rollup);
  const avatarUrl = selfAvatar(interaction);
  const embed = new EmbedBuilder()
    .setColor(events.length === 0 ? COLORS.muted : COLORS.brand)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle(`Clan vault — ${clan}`)
    .setDescription(
      events.length === 0
        ? `${ICONS.vault} No entries recorded for ${clan} in the last 14 days.`
        : [
            `${ICONS.vault} **${events.length}** new ${events.length === 1 ? 'entry' : 'entries'} · ${vaultWindow(events)}`,
            '',
            ...(rollupLines.length > 0 ? [...rollupLines, ''] : []),
            ...vaultBody(events),
          ].join('\n'),
    )
    .setFooter({ text: vaultFooter() });

  await interaction.editReply({ embeds: [embed] });
}

export async function handle(interaction: ChatInputCommandInteraction): Promise<void> {
  const userId = interaction.user.id;

  // Outside a cached server there is nothing to configure: the command
  // answers nothing.
  if (!interaction.inCachedGuild()) return;

  const guild = interaction.guild;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    await rateLimiter.check(userId, 'vault');
  } catch (err) {
    if (await answerRefusal(interaction, err)) return;
    throw err;
  }
  if (interaction.options.getSubcommand() === 'add') {
    if (!(await requirePrivacyConsent(interaction, 'vault', 'vault'))) return;
  }

  try {
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'add') {
      await handleAdd(interaction, guild);
    } else if (subcommand === 'remove') {
      await handleRemove(interaction, guild);
    } else if (subcommand === 'list') {
      await handleList(interaction, guild);
    } else if (subcommand === 'recent') {
      await handleRecent(interaction);
    }
  } catch (err) {
    if (err instanceof DeeError) {
      logger.warn('/vault refused', { userId, error: err });
      await interaction.editReply({ content: err.message });
      return;
    }

    logger.error('/vault failed', { userId, error: err });
    const msg = formatUnexpectedError('/vault', err);
    await interaction.editReply({ content: msg });
  }
}

/**
 * Offer the clans and the channels of the guild as choices.
 */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const guild = interaction.guild;
  if (!guild) {
    await interaction.respond([]);
    return;
  }

  const focused = interaction.options.getFocused(true);
  const term = focused.value.toLowerCase();
  const subscriptions = await VaultLog.listSubscriptions(guild.id);

  if (focused.name === 'clan') {
    const clans = [...new Set(subscriptions.map((row) => row.clanName))].filter((clan) =>
      clan.toLowerCase().includes(term),
    );
    await interaction.respond(
      clans.slice(0, 25).map((clan) => ({ name: clan.slice(0, 100), value: clan })),
    );
    return;
  }

  const clan = interaction.options.getString('clan', false);
  const rows = clan ? subscriptions.filter((row) => row.clanName === clan) : subscriptions;

  const choices: Array<{ name: string; value: string }> = [];
  const seen = new Set<string>();

  for (const row of rows) {
    if (seen.has(row.channelId)) continue;
    seen.add(row.channelId);

    const name = guild.channels.cache.get(row.channelId)?.name ?? row.channelId;
    if (term.length > 0 && !name.toLowerCase().includes(term)) continue;

    choices.push({ name: name.slice(0, 100), value: row.channelId });
    if (choices.length >= 25) break;
  }

  await interaction.respond(choices);
}
