import { createLogger } from './logger.js';
import { errorMessage } from './errors.js';

const logger = createLogger('BOT');

/**
 * Log in, retrying a failure a few times before giving up.
 *
 * A reboot starts the bot before the container's DNS answers, and `client.login()`
 * then rejects with `EAI_AGAIN`. Nothing retried that, so the process stayed
 * alive with no gateway session while the healthcheck — an event-loop heartbeat —
 * kept reporting it healthy. Measured 2026-12-01 after a power cut: containers up
 * at 14:54, bot still offline until a manual restart at 15:00.
 */
export async function loginWithRetry(
  login: () => Promise<unknown>,
  attempts = 5,
  sleep: (ms: number) => Promise<unknown> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await login();
      return;
    } catch (err) {
      const error = errorMessage(err);
      if (attempt >= attempts) {
        logger.error('login failed, giving up', { attempts, error });
        throw err;
      }
      logger.warn('login failed, retrying', { attempt, attempts, error });
      await sleep(attempt * 5_000);
    }
  }
}
