import type { AutocompleteInteraction } from 'discord.js';
import { rateLimiter } from '../utils/RateLimiter.js';
import { createLogger } from '../utils/logger.js';
import { errorMessage } from '../utils/errors.js';

const logger = createLogger('AUTOCOMPLETE');

export type AutocompleteHandler = (interaction: AutocompleteInteraction) => Promise<void>;

/**
 * Run one autocomplete handler within Discord's reply contract.
 *
 * Autocomplete accepts only one choice-list callback and has a ~3 second
 * deadline. Track whether a callback was attempted ourselves: discord.js leaves
 * `responded` false when a callback rejects, so checking only `responded` would
 * risk a second response after a late/unknown interaction. On a pre-callback
 * failure answer with an empty list instead.
 */
export async function runAutocomplete(
  interaction: AutocompleteInteraction,
  handler: AutocompleteHandler,
): Promise<void> {
  const command = interaction.commandName;
  const userId = interaction.user.id;
  const interactionId = interaction.id;
  const startedAt = performance.now();
  if (interaction.responded) return;
  let callbackAttempted = false;

  const originalRespond = interaction.respond.bind(interaction);
  interaction.respond = async (options) => {
    if (callbackAttempted) throw new Error('autocomplete callback already attempted');
    callbackAttempted = true;
    return originalRespond(options);
  };

  const context = (err?: unknown): Record<string, unknown> => ({
    command,
    userId,
    interactionId,
    elapsedMs: Math.round(performance.now() - startedAt),
    ...(err === undefined ? {} : { error: errorMessage(err) }),
  });

  try {
    if (!(await rateLimiter.allow(userId, 'autocomplete'))) {
      await interaction.respond([]);
      return;
    }
    await handler(interaction);
    if (!callbackAttempted) {
      logger.warn('autocomplete handler returned without a response', context());
      try {
        await interaction.respond([]);
      } catch (err) {
        logger.warn('autocomplete fallback failed', context(err));
      }
    }
  } catch (err) {
    logger.warn('autocomplete failed', context(err));
    if (callbackAttempted) return;
    try {
      await interaction.respond([]);
    } catch (fallbackErr) {
      logger.warn('autocomplete fallback failed', context(fallbackErr));
    }
  }
}
