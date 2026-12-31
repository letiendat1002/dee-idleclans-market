/**
 * The SQL of the `watchlists` table.
 *
 * One owner per table: every statement that reads or writes a watch row lives
 * here. The service shapes the rows and the alert dispatcher decides when a
 * row fires; neither of them writes SQL.
 */
import { query } from '../db/pool.js';
import { PRIVACY_POLICY_VERSION } from '../utils/legal.js';
import { withPrivacyLock } from '../db/privacyLock.js';

/** The columns every read of the table needs. */
const COLUMNS =
  'id, discord_user_id, guild_id, item_id, direction, threshold, armed, delivered, last_fired_at, created_at';

/** A row as Postgres returns it: the bigint columns come back as strings. */
export interface WatchlistDbRow {
  id: number;
  discord_user_id: string | number;
  guild_id: string | number | null;
  item_id: number;
  direction: string;
  threshold: string | number;
  armed: boolean;
  delivered: boolean;
  last_fired_at: Date | null;
  created_at: Date;
}

export class WatchlistRepository {
  /**
   * Insert a watch row, or update the one that already carries the same
   * (user, item, direction) key.
   */
  static async insert(
    userId: string,
    guildId: string | null,
    itemId: number,
    direction: string,
    threshold: number,
  ): Promise<WatchlistDbRow | null> {
    return withPrivacyLock(userId, async (client) => {
      const res = await client.query<WatchlistDbRow>(
        `INSERT INTO watchlists (discord_user_id, guild_id, item_id, direction, threshold)
         SELECT $1::bigint, $2::bigint, $3::int, $4::text, $5::bigint
         WHERE EXISTS (
           SELECT 1 FROM privacy_consents
           WHERE discord_user_id = $1::bigint
             AND purpose = 'alerts'
             AND policy_version = $6
         )
         ON CONFLICT (discord_user_id, item_id, direction)
         DO UPDATE SET threshold = EXCLUDED.threshold,
                       guild_id = EXCLUDED.guild_id,
                       armed = TRUE,
                       delivered = TRUE
         RETURNING ${COLUMNS}`,
        [userId, guildId, itemId, direction, threshold, PRIVACY_POLICY_VERSION],
      );

      return res.rows[0] ?? null;
    });
  }

  /** Return the rows of one user, armed or not. */
  static async listByUser(userId: string): Promise<WatchlistDbRow[]> {
    const res = await query<WatchlistDbRow>(
      `SELECT ${COLUMNS} FROM watchlists WHERE discord_user_id = $1 ORDER BY created_at, id`,
      [userId],
    );

    return res.rows;
  }

  /** Remove every alert of the user for an item and return how many rows went. */
  static async deleteByUserAndItem(userId: string, itemId: number): Promise<number> {
    const res = await query('DELETE FROM watchlists WHERE discord_user_id = $1 AND item_id = $2', [
      userId,
      itemId,
    ]);

    return res.rowCount ?? 0;
  }

  /** Remove one row by its id and return how many rows went. */
  static async deleteById(id: number, userId: string): Promise<number> {
    const res = await query('DELETE FROM watchlists WHERE id = $1 AND discord_user_id = $2', [
      id,
      userId,
    ]);

    return res.rowCount ?? 0;
  }

  /** Return every row of the table, armed or not. */
  static async listAll(): Promise<WatchlistDbRow[]> {
    const res = await query<WatchlistDbRow>(`SELECT ${COLUMNS} FROM watchlists ORDER BY id`);

    return res.rows;
  }

  /** Arm several rows again in one statement. */
  static async rearm(ids: number[]): Promise<number> {
    const res = await query('UPDATE watchlists SET armed = TRUE WHERE id = ANY($1::int[])', [ids]);

    return res.rowCount ?? 0;
  }

  /** Record a fire: disarm the row, stamp the time, and note whether the DM arrived. */
  static async markFired(id: number, at: Date, delivered: boolean): Promise<void> {
    await query(
      'UPDATE watchlists SET armed = FALSE, last_fired_at = $2, delivered = $3 WHERE id = $1',
      [id, at, delivered],
    );
  }
}
