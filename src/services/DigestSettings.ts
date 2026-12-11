/**
 * The digest subscriptions of a guild.
 *
 * A row is one (guild, channel) pair that receives the market digest. The
 * service owns the use case: it subscribes a channel, unsubscribes it, reads
 * the cadence of a guild and stamps the moment a digest was sent. The scheduler
 * decides when to send, but the state it decides on lives here.
 *
 * The cadence lives in `guild_settings.digest_interval_min` — it is a property
 * of the guild, not of one channel — while the moment of the last send lives
 * on the row, because two channels of the same guild may be at different
 * points of their cycle.
 *
 * Every statement of the two tables lives in the digest settings repository;
 * this service only shapes the rows.
 */
import {
  DigestSettingsRepository,
  type DigestChannelDbRow,
  type DigestSubscriptionDbRow,
} from '../repositories/digestSettings.repository.js';
import { toNullableDate } from '../domain/mappers.js';
import { DeeError, ErrCodes } from '../utils/errors.js';

/**
 * The most channels one guild may subscribe to the digest: one.
 *
 * Each extra channel multiplies the bot's send volume and the reach of a
 * configuration mistake, and a digest is a summary, not a feed.
 */
export const MAX_CHANNELS_PER_GUILD = 1;

/** The shortest interval a guild may ask for, in minutes. */
export const MIN_INTERVAL_MIN = 15;

/** The longest interval a guild may ask for, in minutes. */
export const MAX_INTERVAL_MIN = 1440;

/** The interval a guild gets when it never chose one. */
export const DEFAULT_INTERVAL_MIN = 60;

/** One subscribed channel. */
export interface DigestChannel {
  guildId: string;
  channelId: string;
  createdBy: string;
  createdAt: Date | null;
  lastSentAt: Date | null;
}

/** One subscribed channel together with the cadence of its guild. */
export interface DigestSubscription extends DigestChannel {
  intervalMin: number;
}

/** Turn a stored row into the row the callers use. */
function toChannel(row: DigestChannelDbRow): DigestChannel {
  return {
    guildId: String(row.guild_id),
    channelId: String(row.channel_id),
    createdBy: String(row.created_by),
    createdAt: toNullableDate(row.created_at),
    lastSentAt: toNullableDate(row.last_sent_at),
  };
}

export class DigestSettings {
  /**
   * Subscribe a channel to the digest.
   *
   * Subscribing the same channel twice changes nothing: the row already
   * exists and is returned as it is. A guild may subscribe at most
   * `MAX_CHANNELS_PER_GUILD` channel; the second is refused with a message
   * the caller can show, never swallowed.
   */
  static async addChannel(
    guildId: string,
    channelId: string,
    userId: string,
  ): Promise<DigestChannel> {
    const existing = await DigestSettings.listChannels(guildId);

    const known = existing.find((channel) => channel.channelId === channelId);
    if (known) return known;

    if (existing.length >= MAX_CHANNELS_PER_GUILD) {
      throw new DeeError(
        `A server can subscribe at most ${MAX_CHANNELS_PER_GUILD} channel${MAX_CHANNELS_PER_GUILD === 1 ? '' : 's'} to the digest. Remove one first.`,
        'E1',
        ErrCodes.INVALID_INPUT,
      );
    }

    await DigestSettingsRepository.addChannel(guildId, channelId, userId);

    const rows = (await DigestSettingsRepository.readChannel(guildId, channelId)).map(toChannel);
    return (
      rows[0] ?? {
        guildId,
        channelId,
        createdBy: userId,
        createdAt: null,
        lastSentAt: null,
      }
    );
  }

  /**
   * Unsubscribe one channel of a guild and return how many rows went.
   *
   * The guild is part of the condition: a channel id of another guild is none
   * of the caller's business.
   */
  static async removeChannel(guildId: string, channelId: string): Promise<number> {
    const removed = await DigestSettingsRepository.removeChannel(guildId, channelId);
    if (removed === 0) return 0;

    // The digest cadence and its per-item cooldown belong to the guild's digest:
    // once no channel receives it, both are state nothing can reach.
    if (!(await DigestSettingsRepository.hasChannel(guildId))) {
      await DigestSettingsRepository.removeGuildState(guildId);
    }

    return removed;
  }

  /**
   * Return the subscribed channels of a guild.
   */
  static async listChannels(guildId: string): Promise<DigestChannel[]> {
    const rows = await DigestSettingsRepository.listChannels(guildId);

    return rows.map(toChannel);
  }

  /**
   * Return every subscription of every guild, with the cadence of its guild.
   *
   * The scheduler reads the whole table on every tick, so the cadence comes
   * with the row instead of costing a second query per guild.
   */
  static async listSubscriptions(): Promise<DigestSubscription[]> {
    const rows = await DigestSettingsRepository.listSubscriptions(DEFAULT_INTERVAL_MIN);

    return rows.map((row: DigestSubscriptionDbRow) => ({
      ...toChannel(row),
      intervalMin: Number(row.interval_min ?? DEFAULT_INTERVAL_MIN),
    }));
  }

  /**
   * Set the cadence of a guild and return the value that was stored.
   *
   * Only 15 to 1440 minutes are accepted: a digest every minute floods a
   * channel, and a digest every day is a subscription nobody reads.
   */
  static async setIntervalMinutes(guildId: string, minutes: number): Promise<number> {
    if (!Number.isInteger(minutes) || minutes < MIN_INTERVAL_MIN || minutes > MAX_INTERVAL_MIN) {
      throw new DeeError(
        `The interval must be between ${MIN_INTERVAL_MIN} minutes and 24 hours.`,
        'E1',
        ErrCodes.INVALID_INPUT,
      );
    }

    await DigestSettingsRepository.setIntervalMinutes(guildId, minutes);

    return minutes;
  }

  /**
   * Return the cadence of a guild, or the default when it never chose one.
   */
  static async readIntervalMinutes(guildId: string): Promise<number> {
    const stored = await DigestSettingsRepository.readIntervalMinutes(guildId);

    return stored ?? DEFAULT_INTERVAL_MIN;
  }

  /**
   * Stamp the moment a digest was sent to a channel.
   *
   * The stamp is the state the scheduler decides on: it survives a restart, so
   * a bot that comes back does not post the same digest twice in a row.
   */
  static async markSent(guildId: string, channelId: string): Promise<void> {
    await DigestSettingsRepository.markSent(guildId, channelId);
  }

  /**
   * Remove every row of a deleted channel, whatever guild it belonged to.
   *
   * A channel id is unique on Discord, so one delete takes every row with it.
   */
  static async removeChannelById(channelId: string): Promise<number> {
    return DigestSettingsRepository.removeChannelById(channelId);
  }
}
