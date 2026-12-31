import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { pool, query } from '../db/pool.js';
import { WatchlistService } from './WatchlistService.js';
import { PRIVACY_POLICY_VERSION } from '../utils/legal.js';
import { PrivacyRepository } from '../repositories/privacy.repository.js';

/**
 * The rows of two users that never exist on Discord. The ids are
 * snowflake-shaped so they fit the BIGINT column.
 */
const USER_ID = '900000000000000001';
const OTHER_USER_ID = '900000000000000002';

/** The item the tests watch. Any catalogue item works; it is read from the table. */
let itemId = 0;

async function clearTestRows(): Promise<void> {
  await query('DELETE FROM watchlists WHERE discord_user_id = ANY($1::bigint[])', [
    [USER_ID, OTHER_USER_ID],
  ]);
  await query('DELETE FROM privacy_consents WHERE discord_user_id = ANY($1::bigint[])', [
    [USER_ID, OTHER_USER_ID],
  ]);
}

/** Give both test users the current alert consent the repository requires. */
async function seedConsents(): Promise<void> {
  await query(
    `INSERT INTO privacy_consents (discord_user_id, purpose, policy_version, source, notice_text)
     VALUES ($1, 'alerts', $3, 'watch_modal', 'test notice'),
            ($2, 'alerts', $3, 'watch_modal', 'test notice')
     ON CONFLICT (discord_user_id, purpose, policy_version) DO NOTHING`,
    [USER_ID, OTHER_USER_ID, PRIVACY_POLICY_VERSION],
  );
}

const MAX_WAIT_MS = 2_000;

/** Wait until a statement for this user is blocked on the privacy lock. */
async function waitForLockWaiter(userId: string): Promise<void> {
  const deadline = Date.now() + MAX_WAIT_MS;
  while (Date.now() < deadline) {
    const res = await query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM pg_locks
       WHERE locktype = 'advisory' AND NOT granted
         AND classid = ((hashtextextended('dee:privacy:' || $1::text, 0) >> 32) & 4294967295)::oid
         AND objid = (hashtextextended('dee:privacy:' || $1::text, 0) & 4294967295)::oid`,
      [userId],
    );
    if ((res.rows[0]?.waiting ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out waiting for an advisory lock waiter');
}

describe('WatchlistService', () => {
  beforeAll(async () => {
    const res = (await query('SELECT item_id FROM items ORDER BY item_id LIMIT 1')) as {
      rows: Array<{ item_id: number }>;
    };
    itemId = res.rows[0].item_id;
  });

  beforeEach(async () => {
    await clearTestRows();
    await seedConsents();
  });

  afterAll(async () => {
    await clearTestRows();
    await pool.end();
  });

  it('refuses an alert when the user has no current consent', async () => {
    await query('DELETE FROM privacy_consents WHERE discord_user_id = $1', [USER_ID]);

    await expect(WatchlistService.add(USER_ID, null, itemId, 'below', 3200)).rejects.toThrow(
      'Consent is required',
    );
    expect(await WatchlistService.list(USER_ID)).toEqual([]);
  });

  it('serializes a concurrent erasure and alert creation', async () => {
    await Promise.allSettled([
      WatchlistService.add(USER_ID, null, itemId, 'below', 3200),
      PrivacyRepository.deleteUserData(USER_ID),
    ]);

    const rows = await WatchlistService.list(USER_ID);
    const consent = await query('SELECT 1 FROM privacy_consents WHERE discord_user_id = $1', [
      USER_ID,
    ]);
    if (consent.rows.length === 0) expect(rows).toEqual([]);
  });

  it('an erasure waiting behind an alert creation sees and removes the new row', async () => {
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await holder.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('dee:privacy:' || $1::text, 0))`,
        [USER_ID],
      );
      const erasing = PrivacyRepository.deleteUserData(USER_ID);
      await waitForLockWaiter(USER_ID);

      await holder.query(
        `INSERT INTO watchlists (discord_user_id, guild_id, item_id, direction, threshold)
         VALUES ($1, NULL, $2, 'below', 3200)`,
        [USER_ID, itemId],
      );
      await holder.query('COMMIT');

      const counts = await erasing;
      expect(counts.watchlists).toBe(1);
      expect(counts.consents).toBe(1);
    } finally {
      await holder.query('ROLLBACK').catch(() => {});
      holder.release();
    }
  });

  it('an alert creation waiting behind an erasure sees the deletion', async () => {
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await holder.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('dee:privacy:' || $1::text, 0))`,
        [USER_ID],
      );
      const adding = WatchlistService.add(USER_ID, null, itemId, 'below', 3200);
      await waitForLockWaiter(USER_ID);

      await holder.query('DELETE FROM privacy_consents WHERE discord_user_id = $1', [USER_ID]);
      await holder.query('COMMIT');

      await expect(adding).rejects.toThrow('Consent is required');
      expect(await WatchlistService.list(USER_ID)).toEqual([]);
    } finally {
      await holder.query('ROLLBACK').catch(() => {});
      holder.release();
    }
  });

  it('add stores the alert and returns the stored row', async () => {
    const row = await WatchlistService.add(USER_ID, '111', itemId, 'below', 3200);

    expect(row.discordUserId).toBe(USER_ID);
    expect(row.guildId).toBe('111');
    expect(row.itemId).toBe(itemId);
    expect(row.direction).toBe('below');
    expect(row.threshold).toBe(3200);
    expect(row.armed).toBe(true);
    expect(row.delivered).toBe(true);
    expect(row.lastFiredAt).toBeNull();
  });

  it('add upserts on the (user, item, direction) key instead of duplicating the row', async () => {
    await WatchlistService.add(USER_ID, null, itemId, 'below', 3200);
    await WatchlistService.add(USER_ID, null, itemId, 'below', 2800);

    const rows = await WatchlistService.list(USER_ID);

    expect(rows).toHaveLength(1);
    expect(rows[0].threshold).toBe(2800);
  });

  it('add keeps the two directions of one item apart', async () => {
    await WatchlistService.add(USER_ID, null, itemId, 'below', 3200);
    await WatchlistService.add(USER_ID, null, itemId, 'above', 5000);

    const rows = await WatchlistService.list(USER_ID);

    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.direction).sort()).toEqual(['above', 'below']);
  });

  it('add inserts a row without a guild', async () => {
    const row = await WatchlistService.add(USER_ID, null, itemId, 'above', 5000);

    expect(row.guildId).toBeNull();
    const rows = await WatchlistService.list(USER_ID);
    expect(rows).toHaveLength(1);
    expect(rows[0].guildId).toBeNull();
  });

  it('list returns the rows of the user only', async () => {
    await WatchlistService.add(USER_ID, null, itemId, 'below', 3200);
    await WatchlistService.add(OTHER_USER_ID, null, itemId, 'below', 3200);

    const rows = await WatchlistService.list(USER_ID);

    expect(rows).toHaveLength(1);
    expect(rows[0].discordUserId).toBe(USER_ID);
  });

  it('remove deletes the rows of the user for the item and returns how many it removed', async () => {
    await WatchlistService.add(USER_ID, null, itemId, 'below', 3200);
    await WatchlistService.add(USER_ID, null, itemId, 'above', 5000);
    await WatchlistService.add(OTHER_USER_ID, null, itemId, 'below', 3200);

    const removed = await WatchlistService.remove(USER_ID, itemId);

    expect(removed).toBe(2);
    expect(await WatchlistService.list(USER_ID)).toHaveLength(0);
    expect(await WatchlistService.list(OTHER_USER_ID)).toHaveLength(1);
  });

  it('remove returns zero when the user does not watch the item', async () => {
    const removed = await WatchlistService.remove(USER_ID, itemId);

    expect(removed).toBe(0);
  });

  it('removeById deletes the selected row only', async () => {
    const below = await WatchlistService.add(USER_ID, null, itemId, 'below', 3200);
    await WatchlistService.add(USER_ID, null, itemId, 'above', 5000);

    const removed = await WatchlistService.removeById(below.id, USER_ID);

    expect(removed).toBe(1);
    const rows = await WatchlistService.list(USER_ID);
    expect(rows).toHaveLength(1);
    expect(rows[0].direction).toBe('above');
  });

  it('removeById leaves the rows of another user alone', async () => {
    const other = await WatchlistService.add(OTHER_USER_ID, null, itemId, 'below', 3200);

    const removed = await WatchlistService.removeById(other.id, USER_ID);

    expect(removed).toBe(0);
    expect(await WatchlistService.list(OTHER_USER_ID)).toHaveLength(1);
  });

  it('listAll returns every row, armed or not', async () => {
    await WatchlistService.add(USER_ID, null, itemId, 'below', 3200);
    await WatchlistService.add(OTHER_USER_ID, null, itemId, 'above', 5000);
    await query('UPDATE watchlists SET armed = FALSE, last_fired_at = NOW()');

    const rows = await WatchlistService.listAll();

    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.armed === false)).toBe(true);
    expect(rows.every((row) => row.lastFiredAt !== null)).toBe(true);
  });

  it('rearmMany arms several rows in one statement', async () => {
    const below = await WatchlistService.add(USER_ID, null, itemId, 'below', 3200);
    const above = await WatchlistService.add(USER_ID, null, itemId, 'above', 5000);
    await query('UPDATE watchlists SET armed = FALSE WHERE id = ANY($1::int[])', [
      [below.id, above.id],
    ]);

    const rearmed = await WatchlistService.rearmMany([below.id, above.id]);

    expect(rearmed).toBe(2);
    const rows = await WatchlistService.list(USER_ID);
    expect(rows.every((row) => row.armed)).toBe(true);
  });

  it('listAll returns the rows of every user', async () => {
    await WatchlistService.add(USER_ID, null, itemId, 'below', 3200);
    await WatchlistService.add(OTHER_USER_ID, null, itemId, 'above', 5000);

    const rows = await WatchlistService.listAll();

    expect(rows.map((row) => row.discordUserId).sort()).toEqual([USER_ID, OTHER_USER_ID].sort());
  });
});
