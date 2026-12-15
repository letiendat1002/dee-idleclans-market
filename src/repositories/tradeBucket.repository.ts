/**
 * The SQL of the `trade_buckets` table.
 *
 * One owner per table: every statement that reads or writes a bucket lives
 * here. The service decides what a bucket means, when one is stale and which
 * windows the ingest keeps fresh.
 */
import { query } from '../db/pool.js';

/** A `trade_buckets` row as Postgres returns it: numeric and bigint columns come back as strings. */
export interface TradeBucketRow {
  item_id: number | string;
  period: string;
  bucket_at: Date | string;
  avg: string | number | null;
  low: string | number | null;
  high: string | number | null;
  units: string | number | null;
  source: string;
}

/** The values of one bucket, as the ingest writes them. */
export interface TradeBucketWrite {
  itemId: number;
  period: string;
  bucketAt: Date;
  avg: number | null;
  low: number | null;
  high: number | null;
  units: number | null;
  source: string;
}

/** A row of the work list, as Postgres hands it back. */
export interface StalePairRow {
  item_id: number | string;
  period: string;
}

/**
 * Store a batch of buckets and report how many rows were written.
 *
 * One statement carries the whole batch. The `IS DISTINCT FROM` guard is what
 * makes the count honest: a bucket that is already stored unchanged is not
 * written again, so a second run over the same window reports zero rows.
 *
 * A batch must not carry the same bucket twice -- Postgres refuses a statement
 * that touches one conflict key twice.
 */
export async function writeBuckets(buckets: TradeBucketWrite[]): Promise<number> {
  if (buckets.length === 0) return 0;

  const res = await query(
    `INSERT INTO trade_buckets (item_id, period, bucket_at, avg, low, high, units, source)
     SELECT * FROM unnest($1::int[], $2::text[], $3::timestamptz[], $4::numeric[],
                          $5::numeric[], $6::numeric[], $7::bigint[], $8::text[])
       AS t(item_id, period, bucket_at, avg, low, high, units, source)
     ON CONFLICT (item_id, period, bucket_at) DO UPDATE SET
       avg = excluded.avg,
       low = excluded.low,
       high = excluded.high,
       units = excluded.units,
       source = excluded.source
     WHERE (trade_buckets.avg, trade_buckets.low, trade_buckets.high, trade_buckets.units, trade_buckets.source)
       IS DISTINCT FROM (excluded.avg, excluded.low, excluded.high, excluded.units, excluded.source)`,
    [
      buckets.map((b) => b.itemId),
      buckets.map((b) => b.period),
      buckets.map((b) => b.bucketAt),
      buckets.map((b) => b.avg),
      buckets.map((b) => b.low),
      buckets.map((b) => b.high),
      buckets.map((b) => b.units),
      buckets.map((b) => b.source),
    ],
  );

  return res.rowCount ?? 0;
}

/**
 * The pairs that need work: the tradeable items whose newest bucket is older
 * than their window allows, and the pairs that have no bucket at all.
 *
 * One statement, read only. The cursor is the data: a pair without a bucket is
 * work too, so the first run on an empty table fills itself and an interrupted
 * run resumes where the buckets stop.
 *
 * The windows come first, the freshest one before the older ones, so a run that
 * is cut short leaves the data that moves fastest already stored.
 */
export async function listStalePairs(
  now: Date,
  periods: string[],
  limit: number,
  thresholdMs: number,
): Promise<StalePairRow[]> {
  const res = await query<StalePairRow>(
    `SELECT i.item_id, w.period
     FROM items i
     CROSS JOIN unnest($2::text[]) AS w(period)
     LEFT JOIN (
       SELECT item_id, period, max(bucket_at) AS newest
       FROM trade_buckets
       GROUP BY item_id, period
     ) n ON n.item_id = i.item_id AND n.period = w.period
     WHERE i.tradeable
       AND (n.newest IS NULL
            OR n.newest < $1::timestamptz - CASE
                 WHEN w.period = '1y' THEN interval '8 days'
                 ELSE make_interval(secs => $4::double precision)
               END)
     ORDER BY array_position($2::text[], w.period), i.item_id
     LIMIT $3`,
    [now, periods, limit, thresholdMs / 1000],
  );

  return res.rows;
}

/**
 * Read one item's buckets of one period, oldest first.
 *
 * `from` is the lower bound of the window; without it the whole history of the
 * item is read. The order is part of the answer: the features read a series in
 * time order.
 */
export async function listBuckets(
  itemId: number,
  period: string,
  from?: Date,
): Promise<TradeBucketRow[]> {
  const sql = `SELECT item_id, period, bucket_at, avg, low, high, units, source
     FROM trade_buckets
     WHERE item_id = $1 AND period = $2${from === undefined ? '' : ' AND bucket_at >= $3'}
     ORDER BY bucket_at ASC`;

  const res = await query<TradeBucketRow>(
    sql,
    from === undefined ? [itemId, period] : [itemId, period, from],
  );

  return res.rows;
}

/**
 * Delete one batch of day buckets past the cutoff and return how many went.
 *
 * Day buckets (`1d`) are the only period that grows without bound — every day
 * adds a fresh set of 30-minute buckets — so they are the only ones pruned.
 */
export async function deleteDayBucketsBatch(cutoff: Date, batch: number): Promise<number> {
  const res = await query(
    `DELETE FROM trade_buckets
     WHERE ctid IN (
       SELECT b.ctid FROM trade_buckets b
       WHERE b.period = '1d' AND b.bucket_at < $1
       LIMIT $2
     )`,
    [cutoff, batch],
  );

  return res.rowCount ?? 0;
}
