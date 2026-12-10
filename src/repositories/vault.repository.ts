/**
 * The SQL of the `vault_channels`, `vault_events` and `vault_deliveries` tables.
 *
 * Three tables, one owner: every statement that reads or writes a row of the
 * clan vault lives here. The service parses the clan log, shapes the rows and
 * decides which events a channel gets; it never writes SQL.
 */
import { query } from '../db/pool.js';

/** The columns every vault subscription read selects, kept in one place. */
const SUBSCRIPTION_COLUMNS =
  'guild_id, channel_id, clan_name, created_by, created_at, last_post_at';

/** A row of `vault_channels` as Postgres returns it: the bigint columns are strings. */
export interface VaultChannelDbRow {
  guild_id: string | number;
  channel_id: string | number;
  clan_name: string;
  created_by: string | number;
  created_at: Date | string | null;
  last_post_at?: Date | string | null;
}

/** A row of `vault_events` as Postgres returns it. */
export interface VaultEventDbRow {
  clan_name: string;
  event_key: string;
  member_username: string;
  message: string;
  kind: string;
  item_name: string | null;
  quantity: number | null;
  happened_at: Date | string;
}

/** The row the rollup reads: the columns that carry the delta of an entry. */
export interface VaultRollupDbRow {
  message: string | null;
  kind: string;
  item_name: string | null;
  quantity: number | null;
  happened_at: Date | string;
}

/** A row of the clan list as Postgres returns it. */
export interface VaultClanDbRow {
  clan_name: string;
}

/** The values of one `vault_events` row, as the insert lists them. */
export interface VaultEventValues {
  eventKey: string;
  memberUsername: string;
  message: string;
  kind: string;
  itemName: string;
  quantity: number;
  happenedAt: Date;
}

export class VaultRepository {
  /** Subscribe a channel to the vault of a clan. */
  static async addChannel(
    guildId: string,
    channelId: string,
    clanName: string,
    userId: string,
  ): Promise<void> {
    await query(
      `INSERT INTO vault_channels (guild_id, channel_id, clan_name, created_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (guild_id, channel_id, clan_name) DO NOTHING`,
      [guildId, channelId, clanName, userId],
    );
  }

  /** Unsubscribe one channel from the vault of a clan and return how many rows went. */
  static async removeChannel(
    guildId: string,
    channelId: string,
    clanName: string,
  ): Promise<number> {
    const res = await query(
      'DELETE FROM vault_channels WHERE guild_id = $1 AND channel_id = $2 AND clan_name = $3',
      [guildId, channelId, clanName],
    );

    return res.rowCount ?? 0;
  }

  /** Remove every row of one channel in one guild and return how many rows went. */
  static async removeChannelOfGuild(guildId: string, channelId: string): Promise<number> {
    const res = await query('DELETE FROM vault_channels WHERE guild_id = $1 AND channel_id = $2', [
      guildId,
      channelId,
    ]);

    return res.rowCount ?? 0;
  }

  /** Remove every row of a channel, whatever guild or clan it belonged to. */
  static async removeChannelById(channelId: string): Promise<number> {
    const res = await query('DELETE FROM vault_channels WHERE channel_id = $1', [channelId]);

    return res.rowCount ?? 0;
  }

  /** Return the channels of a guild that follow a clan vault. */
  static async listSubscriptions(guildId: string): Promise<VaultChannelDbRow[]> {
    const res = await query<VaultChannelDbRow>(
      `SELECT ${SUBSCRIPTION_COLUMNS}
       FROM vault_channels WHERE guild_id = $1
       ORDER BY clan_name, created_at, channel_id`,
      [guildId],
    );

    return res.rows;
  }

  /** Return the names of every clan a guild or a channel follows. */
  static async listClans(): Promise<VaultClanDbRow[]> {
    const res = await query<VaultClanDbRow>(
      'SELECT DISTINCT clan_name FROM vault_channels ORDER BY clan_name',
    );

    return res.rows;
  }

  /** Return every channel that follows the vault of one clan. */
  static async listTargetsForClan(clanName: string): Promise<VaultChannelDbRow[]> {
    const res = await query<VaultChannelDbRow>(
      `SELECT ${SUBSCRIPTION_COLUMNS}
       FROM vault_channels WHERE clan_name = $1
       ORDER BY guild_id, channel_id`,
      [clanName],
    );

    return res.rows;
  }

  /** Read one row of the table, or an empty list when it is gone. */
  static async readSubscription(
    guildId: string,
    channelId: string,
    clanName: string,
  ): Promise<VaultChannelDbRow[]> {
    const res = await query<VaultChannelDbRow>(
      `SELECT ${SUBSCRIPTION_COLUMNS}
       FROM vault_channels
       WHERE guild_id = $1 AND channel_id = $2 AND clan_name = $3`,
      [guildId, channelId, clanName],
    );

    return res.rows;
  }

  /**
   * Record the entries of a clan log and return the rows that were new.
   *
   * The rows that are already in the table are left out, so only the entries
   * that are genuinely new come back.
   */
  static async insertEvents(
    clanName: string,
    events: VaultEventValues[],
  ): Promise<VaultEventDbRow[]> {
    const res = await query<VaultEventDbRow>(
      `INSERT INTO vault_events (clan_name, event_key, member_username, message, kind, item_name, quantity, happened_at)
       SELECT $1, t.event_key, t.member_username, t.message, t.kind, t.item_name, t.quantity, t.happened_at
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[], $8::timestamptz[])
         AS t(event_key, member_username, message, kind, item_name, quantity, happened_at)
       ON CONFLICT (clan_name, event_key) DO NOTHING
       RETURNING clan_name, event_key, member_username, message, kind, item_name, quantity, happened_at`,
      [
        clanName,
        events.map((event) => event.eventKey),
        events.map((event) => event.memberUsername),
        events.map((event) => event.message),
        events.map((event) => event.kind),
        events.map((event) => event.itemName),
        events.map((event) => event.quantity),
        events.map((event) => event.happenedAt),
      ],
    );

    return res.rows;
  }

  /** The newest entries of one clan, newest first, at most `limit`. */
  static async recentEvents(clanName: string, limit: number): Promise<VaultEventDbRow[]> {
    const res = await query<VaultEventDbRow>(
      `SELECT clan_name, event_key, member_username, message, kind, item_name, quantity, happened_at
       FROM vault_events
       WHERE clan_name = $1
       ORDER BY happened_at DESC, event_key DESC
       LIMIT $2`,
      [clanName, limit],
    );

    return res.rows;
  }

  /** The stored entries of one clan, oldest first. */
  static async rollupRows(clanName: string): Promise<VaultRollupDbRow[]> {
    const res = await query<VaultRollupDbRow>(
      `SELECT message, kind, item_name, quantity, happened_at
       FROM vault_events WHERE clan_name = $1 ORDER BY happened_at ASC`,
      [clanName],
    );

    return res.rows;
  }

  /** The events of one clan that a channel has not been given yet, oldest first. */
  static async undeliveredFor(
    clanName: string,
    since: Date,
    channelId: string,
  ): Promise<VaultEventDbRow[]> {
    const res = await query<VaultEventDbRow>(
      `SELECT e.clan_name, e.event_key, e.member_username, e.message, e.kind, e.item_name, e.quantity, e.happened_at
       FROM vault_events e
       WHERE e.clan_name = $1
         AND e.happened_at >= $2
         AND NOT EXISTS (
           SELECT 1 FROM vault_deliveries d
           WHERE d.clan_name = e.clan_name AND d.event_key = e.event_key AND d.channel_id = $3
         )
       ORDER BY e.happened_at, e.event_key`,
      [clanName, since, channelId],
    );

    return res.rows;
  }

  /** Record that a channel accepted these events, so the next tick skips them. */
  static async markDelivered(
    clanName: string,
    eventKeys: string[],
    channelId: string,
  ): Promise<void> {
    await query(
      `INSERT INTO vault_deliveries (clan_name, event_key, channel_id)
       SELECT $1, t, $3 FROM unnest($2::text[]) AS t
       ON CONFLICT DO NOTHING`,
      [clanName, eventKeys, channelId],
    );
  }

  /** Record that a channel accepted a post, so `/vault list` can show it. */
  static async markPosted(guildId: string, channelId: string, clanName: string): Promise<void> {
    await query(
      `UPDATE vault_channels SET last_post_at = NOW()
       WHERE guild_id = $1 AND channel_id = $2 AND clan_name = $3`,
      [guildId, channelId, clanName],
    );
  }

  /** Delete the events older than the given number of days and return how many went. */
  static async pruneEvents(days: number): Promise<number> {
    const res = await query(
      "DELETE FROM vault_events WHERE happened_at < NOW() - ($1::int * INTERVAL '1 day')",
      [days],
    );

    return res.rowCount ?? 0;
  }

  /** Delete the deliveries whose event is gone. */
  static async pruneDeliveries(): Promise<void> {
    await query(
      `DELETE FROM vault_deliveries d
       WHERE NOT EXISTS (
         SELECT 1 FROM vault_events e
         WHERE e.clan_name = d.clan_name AND e.event_key = d.event_key
       )`,
    );
  }
}
