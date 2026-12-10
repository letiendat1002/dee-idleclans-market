import { describe, it, expect, vi } from 'vitest';
import { PostgresJobLockProvider, type LockClient } from './jobLock.js';
import { ALERT_LOCK_KEY, DIGEST_LOCK_KEY, INSIGHT_LOCK_KEY, VAULT_LOCK_KEY } from './advisory.js';

/** A pooled connection that records what it was asked to do. */
function fakeClient(
  locked: boolean,
  failUnlock = false,
): LockClient & { calls: Array<{ sql: string; values?: unknown[] }>; releases: unknown[] } {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  const releases: unknown[] = [];
  return {
    calls,
    releases,
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values });
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked }] };
      if (sql.includes('pg_advisory_unlock') && failUnlock) {
        throw new Error('connection lost');
      }
      return { rows: [] };
    },
    release(err?: Error | boolean) {
      releases.push(err);
    },
  };
}

describe('the Postgres job lock', () => {
  it('gives every job its own lock key', async () => {
    const keys = {
      alert: ALERT_LOCK_KEY,
      digest: DIGEST_LOCK_KEY,
      insight: INSIGHT_LOCK_KEY,
      vault: VAULT_LOCK_KEY,
    };

    for (const [job, key] of Object.entries(keys)) {
      const client = fakeClient(true);
      const provider = new PostgresJobLockProvider({ connect: vi.fn(async () => client) });

      await provider.acquire(job);

      expect(client.calls[0]?.values).toEqual([key]);
    }
  });

  it('unlocks before it gives the connection back', async () => {
    const client = fakeClient(true);
    const provider = new PostgresJobLockProvider({ connect: vi.fn(async () => client) });

    const lock = await provider.acquire('digest');
    await lock?.release();

    expect(client.calls.map((call) => call.sql)).toEqual([
      'SELECT pg_try_advisory_lock($1) AS locked',
      'SELECT pg_advisory_unlock($1)',
    ]);
    expect(client.releases).toEqual([undefined]);
  });

  it('destroys the session when the unlock fails, so the lock cannot leak back', async () => {
    const client = fakeClient(true, true);
    const provider = new PostgresJobLockProvider({ connect: vi.fn(async () => client) });

    const lock = await provider.acquire('vault');
    await expect(lock?.release()).rejects.toThrow('connection lost');

    expect(client.releases).toEqual([true]);
  });

  it('reports a lock another process holds and gives the connection back', async () => {
    const client = fakeClient(false);
    const provider = new PostgresJobLockProvider({ connect: vi.fn(async () => client) });

    expect(await provider.acquire('vault')).toBeNull();
    expect(client.releases).toEqual([undefined]);
  });

  it('refuses a job it has no lock key for, without touching the pool', async () => {
    const connect = vi.fn(async () => fakeClient(true));
    const provider = new PostgresJobLockProvider({ connect });

    await expect(provider.acquire('nope')).rejects.toThrow('nope');
    expect(connect).not.toHaveBeenCalled();
  });
});
