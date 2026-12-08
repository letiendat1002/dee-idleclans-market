import { describe, it, expect, vi, beforeEach } from 'vitest';

const { cache } = vi.hoisted(() => ({
  cache: { get: vi.fn(), set: vi.fn(), del: vi.fn() },
}));

vi.mock('../cache/CacheService.js', () => ({ cacheService: cache }));

import { DmChannelStore } from './DmChannelStore.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('DmChannelStore', () => {
  it('reads the DM channel of one user', async () => {
    cache.get.mockResolvedValue('dm-123');

    await expect(DmChannelStore.get('42')).resolves.toBe('dm-123');
    expect(cache.get).toHaveBeenCalledWith('dee:dm:42');
  });

  it('stores the channel for thirty days', async () => {
    await DmChannelStore.set('42', 'dm-123');

    expect(cache.set).toHaveBeenCalledWith('dee:dm:42', 'dm-123', 2_592_000);
  });

  it('removes a stale channel', async () => {
    await DmChannelStore.remove('42');

    expect(cache.del).toHaveBeenCalledWith('dee:dm:42');
  });
});
