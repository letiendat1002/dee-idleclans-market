/**
 * The SQL of the `bot_daily` table.
 *
 * One row per UTC day: how many guilds the bot served and how many commands it
 * answered. The repository owns both writes; the service decides what day it
 * is and what a failed write means.
 */
import { query } from '../db/pool.js';

export class BotStatsRepository {
  /** Store the guild count of a day, replacing an earlier reading of it. */
  static async recordGuilds(day: string, guilds: number): Promise<void> {
    await query(
      `INSERT INTO bot_daily (day, guilds) VALUES ($1, $2)
     ON CONFLICT (day) DO UPDATE SET guilds = excluded.guilds`,
      [day, guilds],
    );
  }

  /**
   * Add one to the command count of a day.
   *
   * The promise of the write is returned as it is, so the caller decides what a
   * failed statistics write means; the write itself is never awaited.
   */
  static recordCommand(day: string): ReturnType<typeof query> {
    return query(
      `INSERT INTO bot_daily (day, commands) VALUES ($1, 1)
     ON CONFLICT (day) DO UPDATE SET commands = bot_daily.commands + 1`,
      [day],
    );
  }
}
