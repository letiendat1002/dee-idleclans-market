/**
 * The price alerts a user armed.
 *
 * A row is one (user, item, direction) triple: the user wants a DM when the
 * ask of the item crosses the threshold. The service is a CRUD layer that arms
 * a row when the user declares it; the alert dispatcher owns the `armed` and
 * `delivered` transitions, because only it knows whether the price really crossed.
 *
 * The guild of a row is optional: an alert may be armed from a DM, and a
 * server that never ran `/digest` has no guild settings either.
 *
 * Every statement of the table lives in the watchlist repository; this service
 * only shapes the rows.
 */
import { WatchlistRepository, type WatchlistDbRow } from '../repositories/watchlist.repository.js';
import { DeeError, ErrCodes } from '../utils/errors.js';

/** The side of the threshold that fires the alert. */
export type WatchDirection = 'below' | 'above';

/** One armed alert. */
export interface WatchlistRow {
  id: number;
  discordUserId: string;
  guildId: string | null;
  itemId: number;
  direction: WatchDirection;
  threshold: number;
  armed: boolean;
  delivered: boolean;
  lastFiredAt: Date | null;
  createdAt: Date;
}

/** Turn a stored row into the row the callers use. */
function toRow(row: WatchlistDbRow): WatchlistRow {
  return {
    id: Number(row.id),
    discordUserId: String(row.discord_user_id),
    guildId: row.guild_id === null ? null : String(row.guild_id),
    itemId: Number(row.item_id),
    direction: row.direction === 'above' ? 'above' : 'below',
    threshold: Number(row.threshold),
    armed: row.armed === true,
    delivered: row.delivered === true,
    lastFiredAt: row.last_fired_at,
    createdAt: row.created_at,
  };
}

export class WatchlistService {
  /**
   * Arm an alert, or update the one that is already armed for the same item
   * and direction.
   *
   * The unique key is (user, item, direction), so a second `/watch` for the
   * same item moves the threshold instead of adding a row. The alert is
   * armed again: the user just declared it, so a fired alert waits for a new
   * crossing.
   */
  static async add(
    userId: string,
    guildId: string | null,
    itemId: number,
    direction: WatchDirection,
    threshold: number,
  ): Promise<WatchlistRow> {
    const row = await WatchlistRepository.insert(userId, guildId, itemId, direction, threshold);
    if (row === null) {
      throw new DeeError(
        'Consent is required to store a price alert. Run `/watch` again.',
        'E1',
        ErrCodes.INVALID_INPUT,
        true,
      );
    }

    return toRow(row);
  }

  /**
   * Return the rows of one user, armed or not.
   */
  static async list(userId: string): Promise<WatchlistRow[]> {
    const rows = await WatchlistRepository.listByUser(userId);

    return rows.map(toRow);
  }

  /**
   * Remove every alert of the user for an item and return how many rows went.
   */
  static async remove(userId: string, itemId: number): Promise<number> {
    return WatchlistRepository.deleteByUserAndItem(userId, itemId);
  }

  /**
   * Remove one row by its id and return how many rows went.
   *
   * The user is part of the condition: the id comes from a select menu, and a
   * row of another user is none of the caller's business.
   */
  static async removeById(id: number, userId: string): Promise<number> {
    return WatchlistRepository.deleteById(id, userId);
  }

  /**
   * Return every row of the table, armed or not.
   *
   * The alert dispatcher needs the disarmed rows as well: an alert that fired
   * re-arms when the price comes back to the other side of the threshold.
   */
  static async listAll(): Promise<WatchlistRow[]> {
    const rows = await WatchlistRepository.listAll();

    return rows.map(toRow);
  }

  /**
   * Arm several rows again in one statement.
   *
   * A mass recovery would otherwise cost one round trip per row.
   */
  static async rearmMany(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0;

    return WatchlistRepository.rearm(ids);
  }

  /**
   * Record a fire: disarm the row, stamp the time, and note whether the DM
   * arrived.
   */
  static async markFired(id: number, at: Date, delivered: boolean): Promise<void> {
    await WatchlistRepository.markFired(id, at, delivered);
  }
}
