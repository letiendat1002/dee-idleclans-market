import { cacheService } from '../cache/CacheService.js';

const KEY_PREFIX = 'dee:dm:';
const TTL_S = 30 * 24 * 60 * 60;

export class DmChannelStore {
  static async get(userId: string): Promise<string | null> {
    return cacheService.get<string>(`${KEY_PREFIX}${userId}`);
  }

  static async set(userId: string, channelId: string): Promise<void> {
    await cacheService.set(`${KEY_PREFIX}${userId}`, channelId, TTL_S);
  }

  static async remove(userId: string): Promise<void> {
    await cacheService.del(`${KEY_PREFIX}${userId}`);
  }
}
