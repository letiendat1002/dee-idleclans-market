/**
 * The SQL of the `insight_channels` table.
 *
 * One owner per table: every statement that reads or writes an insight
 * subscription lives here. The service shapes the rows and refuses a second
 * channel of the same guild; it never writes SQL.
 */
import { query } from '../db/pool.js';

/** The columns every insight subscription read selects, kept in one place. */
const SUBSCRIPTION_COLUMNS =
  'guild_id, channel_id, created_by, interval_min, max_cards_per_day, created_at, last_sent_at';

/** A row as Postgres returns it: the bigint columns come back as strings. */
export interface InsightChannelDbRow {
  guild_id: string | number;
  channel_id: string | number;
  created_by: string | number;
  interval_min: string | number;
  max_cards_per_day: string | number;
  created_at: Date | string | null;
  last_sent_at: Date | string | null;
}

export class InsightSettingsRepository {
  /** Subscribe a channel to the insights of its guild. */
  static async addChannel(guildId: string, channelId: string, userId: string): Promise<void> {
    await query(
      `INSERT INTO insight_channels (guild_id, channel_id, created_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (guild_id, channel_id) DO NOTHING`,
      [guildId, channelId, userId],
    );
  }

  /** Remove one channel of a guild and return how many rows went. */
  static async removeChannel(guildId: string, channelId: string): Promise<number> {
    const res = await query(
      'DELETE FROM insight_channels WHERE guild_id = $1 AND channel_id = $2',
      [guildId, channelId],
    );

    return res.rowCount ?? 0;
  }

  /** Return the subscribed channels of a guild. */
  static async listChannels(guildId: string): Promise<InsightChannelDbRow[]> {
    const res = await query<InsightChannelDbRow>(
      `SELECT ${SUBSCRIPTION_COLUMNS}
       FROM insight_channels WHERE guild_id = $1
       ORDER BY created_at, channel_id`,
      [guildId],
    );

    return res.rows ?? [];
  }

  /** Return every subscription, for the scheduler's tick. */
  static async listSubscriptions(): Promise<InsightChannelDbRow[]> {
    const res = await query<InsightChannelDbRow>(
      `SELECT ${SUBSCRIPTION_COLUMNS}
       FROM insight_channels ORDER BY channel_id`,
    );

    return res.rows ?? [];
  }

  /** Set the rate cap of a channel and return how many rows it changed. */
  static async setIntervalMinutes(
    guildId: string,
    channelId: string,
    minutes: number,
  ): Promise<number> {
    const res = await query(
      'UPDATE insight_channels SET interval_min = $3 WHERE guild_id = $1 AND channel_id = $2',
      [guildId, channelId, minutes],
    );

    return res.rowCount ?? 0;
  }

  /** Stamp the moment a post was accepted by Discord. */
  static async markSent(guildId: string, channelId: string): Promise<void> {
    await query(
      'UPDATE insight_channels SET last_sent_at = NOW() WHERE guild_id = $1 AND channel_id = $2',
      [guildId, channelId],
    );
  }

  /** Drop every row of a deleted channel, whatever guild it belonged to. */
  static async removeChannelById(channelId: string): Promise<number> {
    const res = await query('DELETE FROM insight_channels WHERE channel_id = $1', [channelId]);

    return res.rowCount ?? 0;
  }

  /** Read one row, or an empty list when it is gone. */
  static async readChannel(guildId: string, channelId: string): Promise<InsightChannelDbRow[]> {
    const res = await query<InsightChannelDbRow>(
      `SELECT ${SUBSCRIPTION_COLUMNS}
       FROM insight_channels WHERE guild_id = $1 AND channel_id = $2`,
      [guildId, channelId],
    );

    return res.rows ?? [];
  }
}
