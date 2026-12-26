/**
 * The public showcase reply to an @mention.
 *
 * A mention is the only message the bot can read without the MessageContent
 * intent: Discord's documented exception delivers the content of a message
 * that mentions the app. The reply is deliberately public — it is an advert
 * for the server — and rate-limited to one per user per minute so a mention
 * cannot be used to flood a channel.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageCreateOptions,
} from 'discord.js';
import { createLogger } from '../utils/logger.js';
import { COLORS, ICONS, brandAuthor, priceFooter, quoteSide } from '../ui/theme.js';
import { errorMessage } from '../utils/errors.js';
import { SnapshotStore } from '../services/SnapshotStore.js';
import type { MarketQuote } from '../services/MarketService.js';

const logger = createLogger('MENTION');

/** One showcase reply per user per ten seconds; a full minute read as broken (2026-11-25). */
const COOLDOWN_MS = 10_000;

/** The item shown as the public sample; verified in the production catalogue on 2026-12-18. */
const SHOWCASE_ITEM_ID = 275;
const SHOWCASE_ITEM_NAME = 'Cursed flax';

/** The quote and snapshot time behind the public sample. */
export interface ShowcaseSample {
  quote: MarketQuote;
  capturedAt: Date;
}

/** A read of the live sample. Tests may replace it without a database. */
export type ShowcaseSampleLoader = () => Promise<ShowcaseSample | null>;

async function loadShowcaseSample(): Promise<ShowcaseSample | null> {
  const [quote, capturedAt, seen] = await Promise.all([
    SnapshotStore.latestQuote(SHOWCASE_ITEM_ID),
    SnapshotStore.latestQuoteAt(SHOWCASE_ITEM_ID),
    SnapshotStore.recentlySeenItemIds(),
  ]);

  if (!quote || !capturedAt || !seen.has(SHOWCASE_ITEM_ID)) return null;
  return { quote, capturedAt };
}

/** The number of remembered cooldowns before the expired ones are dropped. */
const COOLDOWN_SWEEP_AT = 1_000;

/** The community server. The showcase links to it, not to the game wiki. */
const COMMUNITY_URL = 'https://discord.gg/cx4qgupseq';

/** The source. A stranger can check the code and the licence before inviting the bot. */
const REPO_URL = 'https://github.com/letiendat1002/dee-idleclans-market';

/** The Top.gg vote page: the 12-hour vote supports public discovery. */
const TOPGG_URL = 'https://top.gg/bot/1569644838012325968/vote';

/**
 * ViewChannel | SendMessages | EmbedLinks | AttachFiles | UseApplicationCommands
 * = 1024 + 2048 + 16384 + 32768 + 2147483648.
 */
const INVITE_PERMISSIONS = 2_147_535_872;

/** The slice of the Discord client the handler needs: whose mention to match, and its avatar. */
export interface MentionClient {
  user: { id: string; displayAvatarURL?: (options?: { size?: number }) => string } | null;
}

/** The slice of a Discord message the handler needs. */
export interface MentionSource {
  author: { id: string; bot: boolean };
  guildId: string | null;
  mentions: { users: { has(id: string): boolean } };
  reply(payload: MessageCreateOptions): Promise<unknown>;
}

/** The OAuth invite: bot scope, application commands, and only the three permissions used. */
function inviteUrl(): string {
  const clientId = process.env.DISCORD_CLIENT_ID ?? '';

  return `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot+applications.commands&permissions=${INVITE_PERMISSIONS}`;
}

/** The live market sample shown before the capability list, when one is available. */
function showcaseSampleLines(sample: ShowcaseSample | null): string[] {
  if (!sample) return [];

  const sell = quoteSide(sample.quote.ask, sample.quote.askVolume);
  const buy = quoteSide(sample.quote.bid, sample.quote.bidVolume);
  if (sell === null && buy === null) return [];

  const lines = [`**Sample · ${SHOWCASE_ITEM_NAME}**`];
  if (sell !== null) lines.push(`Sell price ${sell}`);
  if (buy !== null) lines.push(`Buy order ${buy}`);
  return lines;
}

/** The showcase embed of spec §5.6. */
export function buildShowcaseEmbed(
  avatarUrl: string | null = null,
  sample: ShowcaseSample | null = null,
): EmbedBuilder {
  const sampleLines = showcaseSampleLines(sample);
  const description = [
    ...(sampleLines.length > 0 ? [...sampleLines, ''] : []),
    '**What it answers**',
    `${ICONS.margin} \`/price\` — the sell price and buy order of an item, right now`,
    `${ICONS.alert} \`/watch\` and \`/digest\` — a DM when a price crosses your threshold, and the notable moves in your channel`,
    'Server admins can run `/digest add` to choose where the digest posts.',
    '',
    'Live price and alert answers come from the same 2-minute snapshot, so two players quoting a price in the same minute see the same number.',
  ].join('\n');

  const embed = new EmbedBuilder()
    .setColor(COLORS.brand)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle('Idle Clans market intel')
    .setThumbnail(avatarUrl)
    .setDescription(description);

  if (sample && sampleLines.length > 0) {
    embed.setFooter({ text: priceFooter(sample.capturedAt) });
  }

  return embed;
}

/** The invite, community, source and Top.gg vote buttons of the showcase. */
export function buildShowcaseRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setLabel('Add to server').setStyle(ButtonStyle.Link).setURL(inviteUrl()),
    new ButtonBuilder()
      .setLabel('Community server')
      .setStyle(ButtonStyle.Link)
      .setURL(COMMUNITY_URL),
    new ButtonBuilder().setLabel('Source on GitHub').setStyle(ButtonStyle.Link).setURL(REPO_URL),
    new ButtonBuilder().setLabel('Vote on Top.gg').setStyle(ButtonStyle.Link).setURL(TOPGG_URL),
  );
}

export class MessageHandler {
  private readonly client: MentionClient;
  private readonly loadSample: ShowcaseSampleLoader;
  /** The time of the last showcase reply per user id. */
  private readonly lastReplyAt = new Map<string, number>();

  constructor(client: MentionClient, loadSample: ShowcaseSampleLoader = loadShowcaseSample) {
    this.client = client;
    this.loadSample = loadSample;
  }

  /**
   * Reply to a mention with the showcase, at most once per user per minute.
   *
   * Guild channels only: the showcase is an advert for a server, and a DM
   * has no audience for it.
   */
  async handleMessage(message: MentionSource): Promise<void> {
    if (message.guildId === null) return;
    if (message.author.bot) return;

    const me = this.client.user;
    if (!me || !message.mentions.users.has(me.id)) return;

    const now = Date.now();
    this.sweepCooldowns(now);

    const last = this.lastReplyAt.get(message.author.id);
    if (last !== undefined && now - last < COOLDOWN_MS) {
      logger.info('showcase skipped: still cooling down', {
        userId: message.author.id,
        sinceMs: now - last,
      });
      return;
    }

    this.lastReplyAt.set(message.author.id, now);

    let sample: ShowcaseSample | null = null;
    try {
      sample = await this.loadSample();
    } catch (err) {
      logger.warn('showcase sample unavailable', {
        error: errorMessage(err),
      });
    }

    try {
      await message.reply({
        embeds: [buildShowcaseEmbed(me.displayAvatarURL?.({ size: 128 }) ?? null, sample)],
        components: [buildShowcaseRow()],
        allowedMentions: { repliedUser: false },
      });
    } catch (err) {
      // A reply that failed did not consume the user's cooldown.
      this.lastReplyAt.delete(message.author.id);
      logger.warn('showcase reply failed', {
        error: errorMessage(err),
      });
    }
  }

  /** Drop the expired cooldowns once the map has grown, so it cannot grow forever. */
  private sweepCooldowns(now: number): void {
    if (this.lastReplyAt.size < COOLDOWN_SWEEP_AT) return;

    for (const [userId, at] of this.lastReplyAt) {
      if (now - at >= COOLDOWN_MS) this.lastReplyAt.delete(userId);
    }
  }
}
