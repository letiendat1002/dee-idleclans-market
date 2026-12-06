import { describe, it, expect, vi, beforeEach } from 'vitest';

const { redis, recordCount } = vi.hoisted(() => ({
  redis: {
    set: vi.fn(),
    exists: vi.fn(),
    setex: vi.fn(),
    del: vi.fn(),
  },
  recordCount: vi.fn(),
}));

vi.mock('../cache/CacheService.js', () => ({ redis }));
vi.mock('../utils/metrics.js', () => ({ recordCount }));

import { AlertDeliveryStore } from './AlertDeliveryStore.js';

beforeEach(() => {
  vi.resetAllMocks();
});

describe('AlertDeliveryStore', () => {
  it('claims one row once', async () => {
    redis.set.mockResolvedValue('OK');

    await expect(AlertDeliveryStore.claim(7)).resolves.toBe(true);

    expect(redis.set).toHaveBeenCalledWith('dee:alert:delivery:7:claim', '1', 'EX', 86_400, 'NX');
  });

  it('reports when another process holds the claim', async () => {
    redis.set.mockResolvedValue(null);

    await expect(AlertDeliveryStore.claim(7)).resolves.toBe(false);
  });

  it('fails open and records it when Redis is down', async () => {
    redis.set.mockRejectedValue(new Error('down'));

    await expect(AlertDeliveryStore.claim(7)).resolves.toBe(true);
    expect(recordCount).toHaveBeenCalledWith('discord.dm_state_fail_open');
  });

  it('treats a failed receipt read as unsent', async () => {
    redis.exists.mockRejectedValue(new Error('down'));

    await expect(AlertDeliveryStore.wasSent(7)).resolves.toBe(false);
    expect(recordCount).toHaveBeenCalledWith('discord.dm_state_fail_open');
  });

  it('does not throw when recording a receipt fails', async () => {
    redis.setex.mockRejectedValue(new Error('down'));

    await expect(AlertDeliveryStore.markSent(7)).resolves.toBeUndefined();
    expect(recordCount).toHaveBeenCalledWith('discord.dm_state_fail_open');
  });

  it('does not throw when releasing a claim fails', async () => {
    redis.del.mockRejectedValue(new Error('down'));

    await expect(AlertDeliveryStore.releaseClaim(7)).resolves.toBeUndefined();
    expect(recordCount).toHaveBeenCalledWith('discord.dm_state_fail_open');
  });

  it('does not throw when clearing rows fails', async () => {
    redis.del.mockRejectedValue(new Error('down'));

    await expect(AlertDeliveryStore.clearMany([7])).resolves.toBeUndefined();
    expect(recordCount).toHaveBeenCalledWith('discord.dm_state_fail_open');
  });

  it('reads the sent receipt', async () => {
    redis.exists.mockResolvedValue(1);

    await expect(AlertDeliveryStore.wasSent(7)).resolves.toBe(true);
    expect(redis.exists).toHaveBeenCalledWith('dee:alert:delivery:7:sent');
  });

  it('treats a missing receipt as unsent', async () => {
    redis.exists.mockResolvedValue(0);

    await expect(AlertDeliveryStore.wasSent(7)).resolves.toBe(false);
  });

  it('records the receipt and releases the claim', async () => {
    await AlertDeliveryStore.markSent(7);

    expect(redis.setex).toHaveBeenCalledWith('dee:alert:delivery:7:sent', 604_800, '1');
    expect(redis.del).toHaveBeenCalledWith('dee:alert:delivery:7:claim');
  });

  it('clears the claim and the receipt of re-armed rows', async () => {
    await AlertDeliveryStore.clearMany([7, 8]);

    expect(redis.del).toHaveBeenCalledWith(
      'dee:alert:delivery:7:claim',
      'dee:alert:delivery:7:sent',
      'dee:alert:delivery:8:claim',
      'dee:alert:delivery:8:sent',
    );
  });

  it('does nothing when there are no rows to clear', async () => {
    await AlertDeliveryStore.clearMany([]);

    expect(redis.del).not.toHaveBeenCalled();
  });
});
