import { redis } from '../cache/CacheService.js';
import { recordCount } from '../utils/metrics.js';

const KEY_PREFIX = 'dee:alert:delivery:';
const CLAIM_TTL_S = 24 * 60 * 60;
const SENT_TTL_S = 7 * 24 * 60 * 60;

/**
 * Cross-process delivery state for one alert row.
 *
 * A claim stops two bot processes from sending the same crossing at once; a
 * sent receipt lets a later tick finish the database update if the process
 * died between the DM and the row update. Both are best-effort: Redis being
 * down must not stop alerts, so every operation fails open.
 */
export class AlertDeliveryStore {
  static async claim(id: number): Promise<boolean> {
    try {
      const result = await redis.set(`${KEY_PREFIX}${id}:claim`, '1', 'EX', CLAIM_TTL_S, 'NX');
      return result === 'OK';
    } catch {
      recordCount('discord.dm_state_fail_open');
      return true;
    }
  }

  static async wasSent(id: number): Promise<boolean> {
    try {
      return (await redis.exists(`${KEY_PREFIX}${id}:sent`)) === 1;
    } catch {
      recordCount('discord.dm_state_fail_open');
      return false;
    }
  }

  static async markSent(id: number): Promise<void> {
    try {
      await redis.setex(`${KEY_PREFIX}${id}:sent`, SENT_TTL_S, '1');
      await redis.del(`${KEY_PREFIX}${id}:claim`);
    } catch {
      recordCount('discord.dm_state_fail_open');
      return;
    }
  }

  static async releaseClaim(id: number): Promise<void> {
    try {
      await redis.del(`${KEY_PREFIX}${id}:claim`);
    } catch {
      recordCount('discord.dm_state_fail_open');
      return;
    }
  }

  static async clearMany(ids: number[]): Promise<void> {
    if (ids.length === 0) return;

    const keys = ids.flatMap((id) => [`${KEY_PREFIX}${id}:claim`, `${KEY_PREFIX}${id}:sent`]);
    try {
      await redis.del(...keys);
    } catch {
      recordCount('discord.dm_state_fail_open');
      return;
    }
  }
}
