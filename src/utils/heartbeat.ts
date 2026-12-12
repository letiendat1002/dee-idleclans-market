import { writeFileSync } from 'node:fs';
import { createLogger } from './logger.js';

const logger = createLogger('HEARTBEAT');

/**
 * Where the bot records that it is alive.
 *
 * The container healthcheck reads the age of this file. `restart:
 * unless-stopped` restarts a process that exits, but it cannot see a process
 * that is still running and has stopped completing cycles.
 */
export const HEARTBEAT_FILE = process.env.HEARTBEAT_FILE ?? '/tmp/dee-heartbeat';

/** How often the bot pings its external health check, in milliseconds. */
const HEALTHCHECK_PING_MS = 300_000;

let lastPingAtMs = 0;

/**
 * Stamp the heartbeat.
 *
 * Called when a poll cycle finishes, whatever its outcome: an upstream outage
 * must not look like a wedged process. A failed write is itself a health
 * signal, so it is logged instead of thrown.
 */
export function beat(file = HEARTBEAT_FILE, at = new Date()): void {
  try {
    writeFileSync(file, `${at.toISOString()}\n`);
  } catch (err) {
    logger.warn('heartbeat not written', { file, error: (err as Error).message });
  }

  pingHealthcheck(at);
}

/**
 * Ping the external health check at most every five minutes.
 *
 * The ping rides the beat, so a wedged event loop stops both the file stamp
 * and the ping: the check going red then means the bot, not just the network.
 * Fire-and-forget — a failed ping is logged, never thrown, so the beat that
 * carries it cannot fail because the checker is unreachable. The URL is a
 * capability, so it is never logged.
 */
function pingHealthcheck(at: Date): void {
  const url = process.env.BOT_HEALTHCHECK_URL;
  if (!url) return;

  const nowMs = at.getTime();
  if (nowMs - lastPingAtMs < HEALTHCHECK_PING_MS) return;
  lastPingAtMs = nowMs;

  void fetch(url)
    .then((res) => {
      if (res.ok) {
        logger.info('healthcheck pinged');
      } else {
        logger.warn('healthcheck ping failed', { status: res.status });
      }
    })
    .catch((err: unknown) => {
      logger.warn('healthcheck ping failed', { error: (err as Error).message });
    });
}
