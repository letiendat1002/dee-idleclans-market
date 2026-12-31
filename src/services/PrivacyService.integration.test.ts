import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { pool, query } from '../db/pool.js';
import { PrivacyService } from './PrivacyService.js';
import {
  PRIVACY_POLICY_VERSION,
  privacyConsentNotice,
  type PrivacyPurpose,
} from '../utils/legal.js';

/**
 * A user that never exists on Discord. Snowflake-shaped so it fits BIGINT.
 */
const USER_ID = '900000000000000003';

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

async function clearTestRows(): Promise<void> {
  await query('DELETE FROM privacy_consents WHERE discord_user_id = $1', [USER_ID]);
}

describe('PrivacyService against Postgres', () => {
  beforeEach(async () => {
    await clearTestRows();
  });

  afterAll(async () => {
    await clearTestRows();
    await pool.end();
  });

  it('records consent with the exact notice text and reads it back', async () => {
    await PrivacyService.recordConsent(USER_ID, 'alerts', 'watch_modal');

    expect(await PrivacyService.hasConsent(USER_ID, 'alerts')).toBe(true);
    expect(await PrivacyService.hasConsent(USER_ID, 'digest')).toBe(false);

    const stored = await query<{
      purpose: string;
      policy_version: string;
      source: string;
      notice_text: string;
    }>(
      'SELECT purpose, policy_version, source, notice_text FROM privacy_consents WHERE discord_user_id = $1',
      [USER_ID],
    );

    expect(stored.rows).toEqual([
      {
        purpose: 'alerts',
        policy_version: PRIVACY_POLICY_VERSION,
        source: 'watch_modal',
        notice_text: privacyConsentNotice('alerts'),
      },
    ]);
  });

  it('lists only the current-version consents ordered by purpose', async () => {
    await PrivacyService.recordConsent(USER_ID, 'vault', 'vault');
    await PrivacyService.recordConsent(USER_ID, 'alerts', 'watch');

    const views = await PrivacyService.listConsents(USER_ID);

    expect(views.map((view) => view.purpose)).toEqual(['alerts', 'vault']);
    expect(views[0]?.source).toBe('watch');
    expect(views[0]?.consentedAt).toBeInstanceOf(Date);
  });

  it('upserts the same purpose and version instead of adding a row', async () => {
    await PrivacyService.recordConsent(USER_ID, 'alerts', 'watch');
    await PrivacyService.recordConsent(USER_ID, 'alerts', 'price_watch');

    const stored = await query<{ source: string }>(
      'SELECT source FROM privacy_consents WHERE discord_user_id = $1',
      [USER_ID],
    );

    expect(stored.rows).toEqual([{ source: 'price_watch' }]);
  });

  it('does not treat an older policy version as current consent', async () => {
    await query(
      `INSERT INTO privacy_consents (discord_user_id, purpose, policy_version, source, notice_text)
       VALUES ($1, 'alerts', '2026-01-01', 'watch', 'old notice')`,
      [USER_ID],
    );

    expect(await PrivacyService.hasConsent(USER_ID, 'alerts')).toBe(false);
    expect(await PrivacyService.listConsents(USER_ID)).toEqual([]);
  });

  it('keeps the stored notice text tied to the purpose it describes', async () => {
    const purposes: PrivacyPurpose[] = ['alerts', 'digest', 'insight', 'vault'];
    await Promise.all(
      purposes.map((purpose) => PrivacyService.recordConsent(USER_ID, purpose, 'watch_modal')),
    );

    const stored = await query<{ purpose: PrivacyPurpose; notice_text: string }>(
      'SELECT purpose, notice_text FROM privacy_consents WHERE discord_user_id = $1',
      [USER_ID],
    );

    for (const row of stored.rows) {
      expect(row.notice_text).toBe(privacyConsentNotice(row.purpose));
    }
  });

  it('refuses a delivery when an erasure holds the user lock first', async () => {
    await PrivacyService.recordConsent(USER_ID, 'alerts', 'watch_modal');
    const delivery = vi.fn(async () => {});
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      await holder.query(
        `SELECT pg_advisory_xact_lock(hashtextextended('dee:privacy:' || $1::text, 0))`,
        [USER_ID],
      );
      await holder.query('DELETE FROM privacy_consents WHERE discord_user_id = $1', [USER_ID]);
      const attempt = PrivacyService.withAlertConsent(USER_ID, delivery);
      await waitForLockWaiter(USER_ID);
      await holder.query('COMMIT');

      await expect(attempt).resolves.toBe(false);
      expect(delivery).not.toHaveBeenCalled();
    } finally {
      await holder.query('ROLLBACK').catch(() => {});
      holder.release();
    }
  });
});
