import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import type { MessageCreateOptions } from 'discord.js';
import { pool, query } from '../db/pool.js';
import { AlertDispatcher, type AlertClient } from './AlertDispatcher.js';
import { PrivacyService } from '../services/PrivacyService.js';
import { DmChannelStore } from '../services/DmChannelStore.js';

/** A user that never exists on Discord. Snowflake-shaped so it fits BIGINT. */
const USER_ID = '900000000000000004';

async function clearTestRows(): Promise<void> {
  await query('DELETE FROM privacy_consents WHERE discord_user_id = $1', [USER_ID]);
  await DmChannelStore.remove(USER_ID);
}

/** Wait until a statement for this user is blocked on the privacy lock. */
async function waitForLockWaiter(userId: string): Promise<void> {
  const deadline = Date.now() + 2_000;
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

describe('AlertDispatcher.sendDm privacy lock', () => {
  beforeEach(async () => {
    await clearTestRows();
  });

  afterAll(async () => {
    await clearTestRows();
    await pool.end();
  });

  it('holds the consent lock across the send so an erasure waits behind it', async () => {
    await PrivacyService.recordConsent(USER_ID, 'alerts', 'watch_modal');

    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const began = new Promise<void>((resolve) => {
      started = resolve;
    });
    const send = async (): Promise<void> => {
      started();
      await gate;
    };
    const createDM = async () => ({ id: 'dm-lock-test', send });
    const client: AlertClient = { users: { createDM } };
    const payload: MessageCreateOptions = { content: 'test' };

    const delivery = AlertDispatcher.sendDm(USER_ID, payload, client);
    await began;

    let erased = false;
    const erasing = PrivacyService.deleteUserData(USER_ID).then((counts) => {
      erased = true;
      return counts;
    });
    await waitForLockWaiter(USER_ID);

    expect(erased).toBe(false);
    expect(await PrivacyService.hasConsent(USER_ID, 'alerts')).toBe(true);
    expect(await DmChannelStore.get(USER_ID)).toBe('dm-lock-test');

    release();
    await expect(delivery).resolves.toBe(true);

    const counts = await erasing;
    expect(counts.consents).toBe(1);
    expect(await PrivacyService.hasConsent(USER_ID, 'alerts')).toBe(false);
  });
});
