/**
 * The Postgres adapter of the job lock port.
 *
 * A session lock lives on the connection that took it, so the adapter keeps
 * that connection open for as long as the lock should hold and gives it back
 * only after the unlock. A failed unlock destroys the session instead: the
 * session still holds the lock, and a lock that goes back into the pool is a
 * lock that never comes free.
 */
import {
  advisoryUnlock,
  tryAdvisoryLock,
  ALERT_LOCK_KEY,
  DIGEST_LOCK_KEY,
  INSIGHT_LOCK_KEY,
  VAULT_LOCK_KEY,
  type LockConn,
} from './advisory.js';
import type { JobLock, JobLockProvider } from '../ports/jobLock.js';

/** The lock key of every job the runner knows. */
const JOB_LOCK_KEYS: Record<string, number> = {
  alert: ALERT_LOCK_KEY,
  digest: DIGEST_LOCK_KEY,
  insight: INSIGHT_LOCK_KEY,
  vault: VAULT_LOCK_KEY,
};

/** The slice of a pooled connection the adapter needs. */
export interface LockClient extends LockConn {
  release(err?: Error | boolean): void;
}

/** The slice of a pool the adapter needs. */
export interface PoolLike {
  connect(): Promise<LockClient>;
}

export class PostgresJobLockProvider implements JobLockProvider {
  constructor(private readonly pool: PoolLike) {}

  /**
   * Take the lock of one job.
   *
   * A job without a key is a programming error, not a runtime condition: the
   * caller asked for a lock nobody can grant.
   */
  async acquire(jobName: string): Promise<JobLock | null> {
    const key = JOB_LOCK_KEYS[jobName];
    if (key === undefined) {
      throw new Error(`no lock key for job "${jobName}"`);
    }

    const client = await this.pool.connect();
    const locked = await tryAdvisoryLock(client, key);
    if (!locked) {
      client.release();
      return null;
    }

    return {
      release: async () => {
        try {
          await advisoryUnlock(client, key);
          client.release();
        } catch (err) {
          // The session still holds the lock, so the session has to go with it.
          client.release(true);
          throw err;
        }
      },
    };
  }
}
