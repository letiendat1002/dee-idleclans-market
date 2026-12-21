import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool, query } from '../db/pool.js';
import { HOT_BUCKET_MINUTES } from '../domain/insight/hotPatterns.js';
import { InsightRepository } from './insight.repository.js';
import { SnapshotRepository } from './snapshot.repository.js';
import { pruneFeaturesOlderThan } from './feature.repository.js';

/**
 * The ids this suite owns. They sit far outside the catalogue and every row is
 * deleted again, so no real item or channel is ever touched. Like the other
 * database suites this runs against whatever `DATABASE_URL` names: ephemeral
 * Postgres in CI, the dev stack when pointed at it explicitly.
 */
const CHANNEL_ID = '999999999999999998';
const DAILY_ITEM = 999_101;
const HOT_ITEM = 999_102;
const MIXED_ITEM = 999_103;
const MOVER_ITEM = 999_201;
const FLAT_ITEM = 999_202;
const FEATURE_ITEM = 999_301;

/** The UTC day every delivery assertion is read against. */
const DAY_START = new Date('2026-01-15T00:00:00.000Z');

async function clearRows(): Promise<void> {
  await query('DELETE FROM insight_deliveries WHERE channel_id = $1::bigint', [CHANNEL_ID]);
  await query('DELETE FROM insights WHERE item_id = ANY($1::int[])', [
    [DAILY_ITEM, HOT_ITEM, MIXED_ITEM],
  ]);
  await query('DELETE FROM price_snapshots WHERE item_id = ANY($1::int[])', [
    [MOVER_ITEM, FLAT_ITEM],
  ]);
  await query('DELETE FROM item_features WHERE item_id = ANY($1::int[])', [[FEATURE_ITEM]]);
}

/** One feature row of the test item on the given UTC day. */
async function seedFeature(itemId: number, asOf: string): Promise<void> {
  await query(
    `INSERT INTO item_features (item_id, period, as_of, buckets, trust, events, method_version)
     VALUES ($1, '30d', $2::date, 30, 1, '{}'::jsonb, 'v3')
     ON CONFLICT (item_id, period, as_of) DO NOTHING`,
    [itemId, asOf],
  );
}

/** One sent insight of the given tier, delivered to the test channel at the given moment. */
async function seedDelivery(
  itemId: number,
  tier: 'daily' | 'hot',
  deliveredAt: string,
): Promise<void> {
  const at = new Date(deliveredAt);
  const res = await query<{ id: string }>(
    `INSERT INTO insights (item_id, pattern, tier, score, body, fired_at, window_end, status, sent_at, channel_id)
     VALUES ($1, $2, $3, 0.5, '{}'::jsonb, $4, $4, 'sent', $4, $5::bigint)
     RETURNING id`,
    [itemId, tier === 'hot' ? 'sell_move' : 'history_position', tier, at, CHANNEL_ID],
  );
  await query(
    'INSERT INTO insight_deliveries (insight_id, channel_id, delivered_at) VALUES ($1, $2::bigint, $3)',
    [res.rows[0].id, CHANNEL_ID, at],
  );
}

/** One snapshot per 15-minute bucket, starting at the given moment. */
async function seedSnapshots(itemId: number, asks: number[], startIso: string): Promise<void> {
  const start = new Date(startIso).getTime();
  await query(
    `INSERT INTO price_snapshots (item_id, captured_at, ask, bid, ask_volume, bid_volume)
     SELECT $1, t.captured_at, t.ask, NULL, 5000, NULL
     FROM unnest($2::timestamptz[], $3::bigint[]) AS t(captured_at, ask)`,
    [itemId, asks.map((_, index) => new Date(start + index * 15 * 60_000)), asks],
  );
}

describe('insight repositories against Postgres', () => {
  beforeAll(async () => {
    await clearRows();
    await seedDelivery(DAILY_ITEM, 'daily', '2026-01-14T09:00:00.000Z');
    await seedDelivery(DAILY_ITEM, 'daily', '2026-01-15T10:00:00.000Z');
    await seedDelivery(HOT_ITEM, 'hot', '2026-01-15T11:00:00.000Z');
    await seedDelivery(MIXED_ITEM, 'daily', '2026-01-15T08:00:00.000Z');
    await seedDelivery(MIXED_ITEM, 'hot', '2026-01-15T12:00:00.000Z');
    await seedSnapshots(
      MOVER_ITEM,
      [100, 101, 99, 102, 100, 101, 100, 108],
      '2026-01-15T00:00:00.000Z',
    );
    await seedSnapshots(FLAT_ITEM, [50, 50, 50, 50], '2026-01-15T00:00:00.000Z');
    await seedFeature(FEATURE_ITEM, '1999-12-31');
    await seedFeature(FEATURE_ITEM, '2000-01-02');
    await seedFeature(FEATURE_ITEM, '2000-01-03');
  });

  afterAll(async () => {
    await clearRows();
    await pool.end();
  });

  it('counts only daily deliveries toward the quota and stamps only the daily cooldown', async () => {
    const rows = await InsightRepository.deliveryState(CHANNEL_ID, DAY_START);
    const byItem = new Map(rows.map((row) => [Number(row.item_id), row]));

    const daily = byItem.get(DAILY_ITEM);
    if (!daily) throw new Error('no delivery state for the daily item');
    expect(Number(daily.delivered_today)).toBe(1);
    expect(Number(daily.hot_posted_today)).toBe(0);
    expect(new Date(daily.last_delivered as string)).toEqual(new Date('2026-01-15T10:00:00.000Z'));

    const hot = byItem.get(HOT_ITEM);
    if (!hot) throw new Error('no delivery state for the hot item');
    expect(Number(hot.delivered_today)).toBe(0);
    expect(Number(hot.hot_posted_today)).toBe(1);
    expect(hot.last_delivered).toBeNull();

    const mixed = byItem.get(MIXED_ITEM);
    if (!mixed) throw new Error('no delivery state for the mixed item');
    expect(Number(mixed.delivered_today)).toBe(1);
    expect(Number(mixed.hot_posted_today)).toBe(1);
    // The later hot delivery must not become the daily last-heard time.
    expect(new Date(mixed.last_delivered as string)).toEqual(new Date('2026-01-15T08:00:00.000Z'));
  });

  it('reads the newest 15-minute return as a fraction, not truncated bigint division', async () => {
    const rows = await SnapshotRepository.hotMoveStats(
      new Date('2026-01-14T00:00:00.000Z'),
      new Date('2026-01-15T03:00:00.000Z'),
      HOT_BUCKET_MINUTES,
    );

    const mover = rows.find((row) => Number(row.item_id) === MOVER_ITEM);
    if (!mover) throw new Error('no hot stats for the mover item');
    expect(typeof mover.last_ret).toBe('number');
    expect(mover.last_ret).toBeCloseTo(0.08, 10);

    const flat = rows.find((row) => Number(row.item_id) === FLAT_ITEM);
    if (!flat) throw new Error('no hot stats for the flat item');
    expect(flat.last_ret).toBe(0);
  });

  it('reads buckets that closed before the bound, never the one open at it', async () => {
    const rows = await SnapshotRepository.hotMoveStats(
      new Date('2026-01-14T00:00:00.000Z'),
      new Date('2026-01-15T00:45:00.000Z'),
      HOT_BUCKET_MINUTES,
    );

    const mover = rows.find((row) => Number(row.item_id) === MOVER_ITEM);
    if (!mover) throw new Error('no hot stats for the mover item');
    // The 00:45 capture opens a bucket at the bound and is not read: the
    // newest closed bucket is 00:30, whose ask is 99 after 101.
    expect(mover.last_at).toEqual(new Date('2026-01-15T00:30:00.000Z'));
    expect(mover.last_ret).toBeCloseTo(99 / 101 - 1, 10);
  });

  it('deletes only the feature rows dated before the cutoff day', async () => {
    await pruneFeaturesOlderThan('2000-01-02');

    const rows = await query<{ as_of: string }>(
      'SELECT as_of::text FROM item_features WHERE item_id = $1 ORDER BY as_of',
      [FEATURE_ITEM],
    );
    expect(rows.rows.map((row) => row.as_of)).toEqual(['2000-01-02', '2000-01-03']);
  });
});
