/**
 * The per-item cooldown of the digest.
 *
 * The digest may not tell a guild about the same move twice: an item that
 * already moved the same way for that guild stays out of the digest for six
 * hours, while another guild and the other direction are unaffected. Every
 * channel of a guild carries the same items, so the cooldown is read before the
 * sends and written after them.
 */
import type { PriceSignal } from '../domain/AlertEngine.js';
import { findCooldowns, upsertCooldowns } from '../repositories/alertCooldown.repository.js';

/** A per-item cooldown: the same item may not be posted twice for a guild within this time. */
const COOLDOWN_MS = 6 * 60 * 60 * 1000;

/**
 * Drop the signals the guild has already been told about.
 *
 * The cooldown is keyed by guild, item and direction, so a signal survives when
 * the guild is another one, when the item is another one or when the direction
 * is the other one.
 */
export async function coolingSignals(
  guildId: string,
  signals: PriceSignal[],
  now: Date,
): Promise<PriceSignal[]> {
  const rows = await findCooldowns(guildId, new Date(now.getTime() - COOLDOWN_MS));

  const cooling = new Set(rows.map((row) => `${row.item_id}:${row.direction}`));

  return signals.filter((signal) => !cooling.has(`${signal.itemId}:${signal.direction}`));
}

/** Remember the cooldown of the items the digest posted. */
export async function rememberCooldown(
  guildId: string,
  signals: PriceSignal[],
  at: Date,
): Promise<void> {
  await upsertCooldowns(
    guildId,
    signals.map((signal) => signal.itemId),
    signals.map((signal) => signal.direction),
    at,
  );
}
