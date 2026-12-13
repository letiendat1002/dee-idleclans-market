/**
 * The insight subscriptions of a guild.
 *
 * One row per (guild, channel). `interval_min` is a rate cap: the scheduler
 * posts the top findings when it elapses, and posts nothing when the queue is
 * empty. The state survives a restart for the same reason the digest stamp
 * does -- a bot that comes back must not repost the same finding.
 *
 * Every statement of the table lives in the insight settings repository; this
 * service only shapes the rows.
 */
import {
  InsightSettingsRepository,
  type InsightChannelDbRow,
} from '../repositories/insightSettings.repository.js';
import { toNullableDate } from '../domain/mappers.js';
import { DeeError, ErrCodes } from '../utils/errors.js';

/** The most channels one guild may subscribe: one, like the digest. */
export const MAX_CHANNELS_PER_GUILD = 1;

/** The shortest gap between two insight posts, in minutes. */
export const MIN_INTERVAL_MIN = 60;

/** The longest gap, in minutes: one day. */
export const MAX_INTERVAL_MIN = 1440;

/** The gap a channel gets when it never chose one: four hours. */
export const DEFAULT_INTERVAL_MIN = 240;

/** The cards a channel gets a day when it never chose a cap: two. */
export const DEFAULT_MAX_CARDS_PER_DAY = 2;

/**
 * The hot tier's anti-flood backstop: at most twelve hot cards a day to one
 * channel. The detector's own bar and the per-item cooldown are the real
 * controls (the backtest fires about four a day); this only bounds a burst.
 */
export const HOT_MAX_CARDS_PER_DAY = 12;

/** One subscribed channel. */
export interface InsightChannel {
  guildId: string;
  channelId: string;
  createdBy: string;
  intervalMin: number;
  maxCardsPerDay: number;
  createdAt: Date | null;
  lastSentAt: Date | null;
}

/** Turn a stored row into the row the callers use. */
function toChannel(row: InsightChannelDbRow): InsightChannel {
  return {
    guildId: String(row.guild_id),
    channelId: String(row.channel_id),
    createdBy: String(row.created_by),
    intervalMin: Number(row.interval_min),
    maxCardsPerDay: Number(row.max_cards_per_day),
    createdAt: toNullableDate(row.created_at),
    lastSentAt: toNullableDate(row.last_sent_at),
  };
}

export class InsightSettings {
  /** Subscribe a channel, refusing a second channel of the same guild. */
  static async addChannel(
    guildId: string,
    channelId: string,
    userId: string,
  ): Promise<InsightChannel> {
    const existing = await InsightSettings.listChannels(guildId);
    const known = existing.find((channel) => channel.channelId === channelId);
    if (known) return known;

    if (existing.length >= MAX_CHANNELS_PER_GUILD) {
      throw new DeeError(
        `A server can subscribe at most ${MAX_CHANNELS_PER_GUILD} channel${MAX_CHANNELS_PER_GUILD === 1 ? '' : 's'} to insights. Remove one first.`,
        'E1',
        ErrCodes.INVALID_INPUT,
      );
    }

    await InsightSettingsRepository.addChannel(guildId, channelId, userId);

    const rows = (await InsightSettingsRepository.readChannel(guildId, channelId)).map(toChannel);
    return (
      rows[0] ?? {
        guildId,
        channelId,
        createdBy: userId,
        intervalMin: DEFAULT_INTERVAL_MIN,
        maxCardsPerDay: DEFAULT_MAX_CARDS_PER_DAY,
        createdAt: null,
        lastSentAt: null,
      }
    );
  }

  /** Unsubscribe one channel of a guild; the guild is part of the condition. */
  static async removeChannel(guildId: string, channelId: string): Promise<number> {
    return InsightSettingsRepository.removeChannel(guildId, channelId);
  }

  /** Return the subscribed channels of a guild. */
  static async listChannels(guildId: string): Promise<InsightChannel[]> {
    const rows = await InsightSettingsRepository.listChannels(guildId);

    return rows.map(toChannel);
  }

  /** Return every subscription, for the scheduler's tick. */
  static async listSubscriptions(): Promise<InsightChannel[]> {
    const rows = await InsightSettingsRepository.listSubscriptions();

    return rows.map(toChannel);
  }

  /** Set the rate cap of a channel and return the minutes stored. */
  static async setIntervalMinutes(
    guildId: string,
    channelId: string,
    minutes: number,
  ): Promise<number> {
    if (!Number.isInteger(minutes) || minutes < MIN_INTERVAL_MIN || minutes > MAX_INTERVAL_MIN) {
      throw new DeeError(
        `The interval must be between ${MIN_INTERVAL_MIN} minutes and 24 hours.`,
        'E1',
        ErrCodes.INVALID_INPUT,
      );
    }

    const changed = await InsightSettingsRepository.setIntervalMinutes(guildId, channelId, minutes);

    if (changed === 0) {
      throw new DeeError('That channel does not receive insights.', 'E1', ErrCodes.INVALID_INPUT);
    }

    return minutes;
  }

  /** Stamp the moment a post was accepted by Discord. */
  static async markSent(guildId: string, channelId: string): Promise<void> {
    await InsightSettingsRepository.markSent(guildId, channelId);
  }

  /** Drop every row of a deleted channel, whatever guild it belonged to. */
  static async removeChannelById(channelId: string): Promise<number> {
    return InsightSettingsRepository.removeChannelById(channelId);
  }
}
