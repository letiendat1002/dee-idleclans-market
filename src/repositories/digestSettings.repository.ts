/**
 * The SQL of the `digest_channels` and `guild_settings` tables.
 *
 * Two tables, one owner: every statement that reads or writes a digest
 * subscription lives here. The service shapes the rows and decides when the
 * last channel of a guild goes; neither of them writes SQL.
 */
import { query } from '../db/pool.js';
import { deleteByGuild as deleteCooldownsByGuild } from './alertCooldown.repository.js';

/** The columns every digest subscription read selects, kept in one place. */
const SUBSCRIPTION_COLUMNS = 'guild_id, channel_id, created_by, created_at, last_sent_at';

/** A row as Postgres returns it: the bigint columns come back as strings. */
export interface DigestChannelDbRow {
  guild_id: string | number;
  channel_id: string | number;
  created_by: string | number;
  created_at: Date | string | null;
  last_sent_at: Date | string | null;
}

/** A subscription row as Postgres returns it, with the joined interval. */
export interface DigestSubscriptionDbRow extends DigestChannelDbRow {
  interval_min: string | number | null;
}

export class DigestSettingsRepository {
  /** Subscribe a channel to the digest of its guild. */
  static async addChannel(guildId: string, channelId: string, userId: string): Promise<void> {
    await query(
      `INSERT INTO digest_channels (guild_id, channel_id, created_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (guild_id, channel_id) DO NOTHING`,
      [guildId, channelId, userId],
    );
  }

  /** Remove one channel of a guild and return how many rows went. */
  static async removeChannel(guildId: string, channelId: string): Promise<number> {
    const res = await query('DELETE FROM digest_channels WHERE guild_id = $1 AND channel_id = $2', [
      guildId,
      channelId,
    ]);

    return res.rowCount ?? 0;
  }

  /** Whether the guild still has a channel that receives the digest. */
  static async hasChannel(guildId: string): Promise<boolean> {
    const res = await query('SELECT 1 FROM digest_channels WHERE guild_id = $1 LIMIT 1', [guildId]);

    return (res.rowCount ?? 0) > 0;
  }

  /**
   * Drop the state a guild's digest leaves behind: its per-item cooldowns and
   * its cadence.
   *
   * The cooldown rows belong to the digest of that guild, so they go with it:
   * once no channel receives the digest, neither the cooldowns nor the cadence
   * can be reached again.
   */
  static async removeGuildState(guildId: string): Promise<void> {
    await deleteCooldownsByGuild(guildId);
    await query('DELETE FROM guild_settings WHERE guild_id = $1', [guildId]);
  }

  /** Return the subscribed channels of a guild. */
  static async listChannels(guildId: string): Promise<DigestChannelDbRow[]> {
    const res = await query<DigestChannelDbRow>(
      `SELECT ${SUBSCRIPTION_COLUMNS}
       FROM digest_channels WHERE guild_id = $1
       ORDER BY created_at, channel_id`,
      [guildId],
    );

    return res.rows;
  }

  /**
   * Return every subscription of every guild, with the cadence of its guild.
   *
   * The cadence comes with the row instead of costing a second query per
   * guild; `defaultIntervalMin` is the cadence of a guild that chose none.
   */
  static async listSubscriptions(defaultIntervalMin: number): Promise<DigestSubscriptionDbRow[]> {
    const res = await query<DigestSubscriptionDbRow>(
      `SELECT dc.guild_id, dc.channel_id, dc.created_by, dc.created_at, dc.last_sent_at,
              COALESCE(gs.digest_interval_min, $1) AS interval_min
       FROM digest_channels dc
       LEFT JOIN guild_settings gs ON gs.guild_id = dc.guild_id`,
      [defaultIntervalMin],
    );

    return res.rows;
  }

  /** Store the cadence of a guild. */
  static async setIntervalMinutes(guildId: string, minutes: number): Promise<void> {
    await query(
      `INSERT INTO guild_settings (guild_id, digest_interval_min)
       VALUES ($1, $2)
       ON CONFLICT (guild_id) DO UPDATE SET digest_interval_min = EXCLUDED.digest_interval_min`,
      [guildId, minutes],
    );
  }

  /** The cadence a guild stored, or null when it never chose one. */
  static async readIntervalMinutes(guildId: string): Promise<number | null> {
    const res = await query<{ digest_interval_min: string | number | null }>(
      'SELECT digest_interval_min FROM guild_settings WHERE guild_id = $1',
      [guildId],
    );

    const value = res.rows[0]?.digest_interval_min ?? null;

    return value === null ? null : Number(value);
  }

  /** Stamp the moment a digest was sent to a channel. */
  static async markSent(guildId: string, channelId: string): Promise<void> {
    await query(
      `UPDATE digest_channels SET last_sent_at = NOW()
       WHERE guild_id = $1 AND channel_id = $2`,
      [guildId, channelId],
    );
  }

  /** Remove every row of a deleted channel, whatever guild it belonged to. */
  static async removeChannelById(channelId: string): Promise<number> {
    const res = await query('DELETE FROM digest_channels WHERE channel_id = $1', [channelId]);

    return res.rowCount ?? 0;
  }

  /** Read one row of the table, or an empty list when it is gone. */
  static async readChannel(guildId: string, channelId: string): Promise<DigestChannelDbRow[]> {
    const res = await query<DigestChannelDbRow>(
      `SELECT ${SUBSCRIPTION_COLUMNS}
       FROM digest_channels WHERE guild_id = $1 AND channel_id = $2`,
      [guildId, channelId],
    );

    return res.rows;
  }
}
