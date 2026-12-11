/**
 * The `alert_cooldowns` table: the rows that keep a guild from being told about
 * the same move twice.
 *
 * The table is keyed by guild, item and direction, so the cooldown of one guild
 * never touches another guild and the other direction of an item stays free.
 * The repository owns the two statements of the table; what a cooldown means
 * for the digest lives in `src/services/digestCooldown.service.ts`.
 */
import { query } from '../db/pool.js';

/** One row of the `alert_cooldowns` table, as Postgres returns it. */
export interface AlertCooldownRow {
  item_id: number;
  direction: string;
}

/**
 * The rows of a guild whose last signal is at or after `since`.
 *
 * The window is a parameter: the repository reads what it is asked for, the
 * use case decides how long that window is.
 */
export async function findCooldowns(guildId: string, since: Date): Promise<AlertCooldownRow[]> {
  const res = await query<AlertCooldownRow>(
    `SELECT item_id, direction FROM alert_cooldowns
       WHERE guild_id = $1 AND last_signal_at >= $2`,
    [guildId, since],
  );

  return res.rows;
}

/**
 * Forget every cooldown a guild remembers.
 *
 * The digest drops its channels and its cadence together with these rows: once
 * no channel receives the digest, the cooldowns can never be reached again.
 */
export async function deleteByGuild(guildId: string): Promise<void> {
  await query('DELETE FROM alert_cooldowns WHERE guild_id = $1', [guildId]);
}

/**
 * Remember the cooldown of the items a digest posted.
 *
 * The two arrays are the item ids and the directions of the same signals, in
 * the same order: the statement pairs them with `unnest`.
 */
export async function upsertCooldowns(
  guildId: string,
  itemIds: number[],
  directions: string[],
  at: Date,
): Promise<void> {
  await query(
    `INSERT INTO alert_cooldowns (guild_id, item_id, direction, last_signal_at)
       SELECT $1::bigint, t.item_id, t.direction, $4::timestamptz
       FROM unnest($2::int[], $3::text[]) AS t(item_id, direction)
       ON CONFLICT (guild_id, item_id, direction)
       DO UPDATE SET last_signal_at = EXCLUDED.last_signal_at`,
    [guildId, itemIds, directions, at],
  );
}
