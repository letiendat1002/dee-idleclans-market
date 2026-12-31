/**
 * The SQL of consent and local erasure.
 *
 * Consent rows are owned by this repository. Erasure also clears the legacy
 * creator columns, which no new row fills after migration 024; the guild
 * subscriptions themselves stay so one person leaving does not erase a server's
 * configuration.
 */
import { query } from '../db/pool.js';
import type { PoolClient } from 'pg';
import { withPrivacyLock } from '../db/privacyLock.js';

/** One stored consent, in the shape the privacy command reads. */
export interface PrivacyConsentDbRow {
  purpose: string;
  policy_version: string;
  source: string;
  notice_text: string;
  consented_at: Date | string;
}

/** Counts returned by a local erasure, one per table it touched. */
export interface PrivacyDeleteCounts {
  watchlists: number;
  consents: number;
  digestCreators: number;
  insightCreators: number;
  vaultCreators: number;
}

export class PrivacyRepository {
  /** Whether this person has a current consent for one purpose. */
  static async hasConsent(
    userId: string,
    purpose: string,
    policyVersion: string,
  ): Promise<boolean> {
    const res = await query<{ present: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM privacy_consents
         WHERE discord_user_id = $1 AND purpose = $2 AND policy_version = $3
       ) AS present`,
      [userId, purpose, policyVersion],
    );

    return res.rows[0]?.present === true;
  }

  /** Whether this person has a current consent, read inside an open transaction. */
  static async hasConsentOn(
    client: PoolClient,
    userId: string,
    purpose: string,
    policyVersion: string,
  ): Promise<boolean> {
    const res = await client.query<{ present: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM privacy_consents
         WHERE discord_user_id = $1::bigint AND purpose = $2 AND policy_version = $3
       ) AS present`,
      [userId, purpose, policyVersion],
    );

    return res.rows[0]?.present === true;
  }

  /**
   * Run a callback under the user's lock only while the current consent exists.
   *
   * The consent read and the callback share one transaction; a concurrent erasure
   * either wins the lock first (callback is skipped) or waits and then removes the
   * row the callback wrote.
   */
  static async withConsent(
    userId: string,
    purpose: string,
    policyVersion: string,
    work: () => Promise<void>,
  ): Promise<boolean> {
    return withPrivacyLock(userId, async (client) => {
      if (!(await this.hasConsentOn(client, userId, purpose, policyVersion))) return false;
      await work();
      return true;
    });
  }

  /** The current-version consents of one person. */
  static async listConsents(userId: string, policyVersion: string): Promise<PrivacyConsentDbRow[]> {
    const res = await query<PrivacyConsentDbRow>(
      `SELECT purpose, policy_version, source, notice_text, consented_at
       FROM privacy_consents
       WHERE discord_user_id = $1 AND policy_version = $2
       ORDER BY purpose`,
      [userId, policyVersion],
    );

    return res.rows;
  }

  /**
   * Record a consent, or replace the timestamp/source of the same version.
   *
   * The policy version is part of the primary key, so a new policy asks again
   * while the old proof remains available.
   */
  static async recordConsent(
    userId: string,
    purpose: string,
    policyVersion: string,
    source: string,
    noticeText: string,
  ): Promise<void> {
    await withPrivacyLock(userId, async (client) => {
      await client.query(
        `INSERT INTO privacy_consents (discord_user_id, purpose, policy_version, source, notice_text)
         VALUES ($1::bigint, $2::text, $3::text, $4::text, $5::text)
         ON CONFLICT (discord_user_id, purpose, policy_version)
         DO UPDATE SET source = EXCLUDED.source, notice_text = EXCLUDED.notice_text, consented_at = NOW()`,
        [userId, purpose, policyVersion, source, noticeText],
      );
    });
  }

  /** How many price alerts of this person are still stored. */
  static async countWatchlists(userId: string): Promise<number> {
    const res = await query<{ count: string }>(
      'SELECT count(*)::text AS count FROM watchlists WHERE discord_user_id = $1',
      [userId],
    );

    return Number(res.rows[0]?.count ?? 0);
  }

  /**
   * Delete every row that identifies this person and detach legacy creator IDs.
   *
   * The erasure and the creator-column updates run in one transaction after the
   * lock, so a partial erasure cannot leave a consent row behind.
   */
  static async deleteUserData(userId: string): Promise<PrivacyDeleteCounts> {
    return withPrivacyLock(userId, async (client) => {
      const res = await client.query<PrivacyDeleteCounts>(
        `WITH
           watch AS (
             DELETE FROM watchlists WHERE discord_user_id = $1::bigint RETURNING 1
           ),
           consent AS (
             DELETE FROM privacy_consents WHERE discord_user_id = $1::bigint RETURNING 1
           ),
           digest AS (
             UPDATE digest_channels SET created_by = NULL
             WHERE created_by = $1::bigint RETURNING 1
           ),
           insight AS (
             UPDATE insight_channels SET created_by = NULL
             WHERE created_by = $1::bigint RETURNING 1
           ),
           vault AS (
             UPDATE vault_channels SET created_by = NULL
             WHERE created_by = $1::bigint RETURNING 1
           )
         SELECT
           (SELECT count(*)::int FROM watch) AS "watchlists",
           (SELECT count(*)::int FROM consent) AS "consents",
           (SELECT count(*)::int FROM digest) AS "digestCreators",
           (SELECT count(*)::int FROM insight) AS "insightCreators",
           (SELECT count(*)::int FROM vault) AS "vaultCreators"`,
        [userId],
      );

      return (
        res.rows[0] ?? {
          watchlists: 0,
          consents: 0,
          digestCreators: 0,
          insightCreators: 0,
          vaultCreators: 0,
        }
      );
    });
  }
}
