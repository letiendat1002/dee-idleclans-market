import type { PoolClient } from 'pg';
import { pool } from './pool.js';

/**
 * Serializes every statement that reads or writes one person's privacy state.
 *
 * The lock is transaction-scoped and taken in its own statement before the work
 * runs. A single statement that takes the lock and then reads a table uses the
 * snapshot taken before it waited, so a transaction that committed while it
 * waited would be invisible. Taking the lock first, then reading in a second
 * statement under READ COMMITTED, makes the read see that commit.
 */
export async function withPrivacyLock<T>(
  userId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();

  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('dee:privacy:' || $1::text, 0))`,
      [userId],
    );
    const value = await work(client);
    await client.query('COMMIT');
    return value;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The connection already failed; the original error is the useful one.
    }
    throw err;
  } finally {
    client.release();
  }
}
