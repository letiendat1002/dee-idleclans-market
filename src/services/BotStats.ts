import { BotStatsRepository } from '../repositories/botStats.repository.js';
import { utcDay } from '../utils/dates.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('STATS');

/**
 * Store today's guild count, replacing an earlier reading of the same day.
 *
 * Called when the bot is ready and whenever it joins or leaves a guild, which is
 * also the value posted to top.gg.
 */
export async function recordGuilds(guilds: number, now: Date = new Date()): Promise<void> {
  await BotStatsRepository.recordGuilds(utcDay(now), guilds);
}

/**
 * Add one to today's command count.
 *
 * Deliberately not awaited: a statistics write must never delay or fail a user's
 * answer, and one lost increment costs nothing at this scale.
 */
export function recordCommand(now: Date = new Date()): void {
  BotStatsRepository.recordCommand(utcDay(now)).catch((err: Error) =>
    logger.warn('Command not counted', { error: err.message }),
  );
}
