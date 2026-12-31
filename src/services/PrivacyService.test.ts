import { describe, it, expect, vi, beforeEach } from 'vitest';

const { queryMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
}));

type FakeClient = { query: typeof queryMock };

vi.mock('../db/pool.js', () => ({ query: queryMock }));
vi.mock('../db/privacyLock.js', () => ({
  withPrivacyLock: async (userId: string, work: (client: FakeClient) => Promise<unknown>) => {
    await queryMock(
      "SELECT pg_advisory_xact_lock(hashtextextended('dee:privacy:' || $1::text, 0))",
      [userId],
    );
    return work({ query: queryMock });
  },
}));

import { PrivacyService } from './PrivacyService.js';
import { PRIVACY_POLICY_VERSION, privacyConsentNotice } from '../utils/legal.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PrivacyService', () => {
  it('checks consent for the current policy version only', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ present: true }] });

    await expect(PrivacyService.hasConsent('user-1', 'alerts')).resolves.toBe(true);
    expect(queryMock.mock.calls[0][1]).toEqual(['user-1', 'alerts', PRIVACY_POLICY_VERSION]);
  });

  it('records an explicit consent with its source and version under the user lock', async () => {
    queryMock.mockResolvedValue({ rowCount: 1, rows: [] });

    await PrivacyService.recordConsent('user-1', 'digest', 'digest');

    const lock = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('pg_advisory_xact_lock'),
    );
    const insert = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO privacy_consents'),
    );

    expect(lock).toBeDefined();
    expect(lock?.[1]).toEqual(['user-1']);
    expect(insert?.[0]).toContain(
      'DO UPDATE SET source = EXCLUDED.source, notice_text = EXCLUDED.notice_text',
    );
    expect(insert?.[1]).toEqual([
      'user-1',
      'digest',
      PRIVACY_POLICY_VERSION,
      'digest',
      privacyConsentNotice('digest'),
    ]);
  });

  it('reads the current consents as views', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          purpose: 'alerts',
          policy_version: PRIVACY_POLICY_VERSION,
          source: 'watch_modal',
          consented_at: '2026-12-31T10:00:00.000Z',
        },
      ],
    });

    const consents = await PrivacyService.listConsents('user-1');

    expect(consents).toEqual([
      {
        purpose: 'alerts',
        source: 'watch_modal',
        consentedAt: new Date('2026-12-31T10:00:00.000Z'),
      },
    ]);
    expect(queryMock.mock.calls[0][1]).toEqual(['user-1', PRIVACY_POLICY_VERSION]);
  });

  it('returns the stored alert count as a number', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ count: '3' }] });

    await expect(PrivacyService.watchlistCount('user-1')).resolves.toBe(3);
  });

  it('erases alerts and consent in one transaction after taking the user lock', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          watchlists: 2,
          consents: 1,
          digestCreators: 1,
          insightCreators: 0,
          vaultCreators: 0,
        },
      ],
    });

    const counts = await PrivacyService.deleteUserData('user-1');
    const erasure = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('DELETE FROM watchlists'),
    );
    const sql = String(erasure?.[0]);

    expect(counts).toEqual({
      watchlists: 2,
      consents: 1,
      digestCreators: 1,
      insightCreators: 0,
      vaultCreators: 0,
    });
    expect(queryMock.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
    expect(sql).toContain('DELETE FROM watchlists WHERE discord_user_id = $1');
    expect(sql).toContain('DELETE FROM privacy_consents WHERE discord_user_id = $1');
    expect(sql).toContain('UPDATE digest_channels SET created_by = NULL');
    expect(sql).toContain('UPDATE insight_channels SET created_by = NULL');
    expect(sql).toContain('UPDATE vault_channels SET created_by = NULL');
    expect(sql).not.toContain('USING lock');
    expect(erasure?.[1]).toEqual(['user-1']);
  });

  it('runs an alert delivery while the current consent exists', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    queryMock.mockResolvedValueOnce({ rows: [{ present: true }] });
    const delivery = vi.fn(async () => {});

    await expect(PrivacyService.withAlertConsent('user-1', delivery)).resolves.toBe(true);
    expect(delivery).toHaveBeenCalledTimes(1);
  });

  it('skips an alert delivery after the consent is gone', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    queryMock.mockResolvedValueOnce({ rows: [{ present: false }] });
    const delivery = vi.fn(async () => {});

    await expect(PrivacyService.withAlertConsent('user-1', delivery)).resolves.toBe(false);
    expect(delivery).not.toHaveBeenCalled();
  });
});
