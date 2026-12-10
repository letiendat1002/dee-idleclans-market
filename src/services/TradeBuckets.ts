/**
 * The vendor's trade history, one row per item, period and bucket.
 *
 * A bucket is what actually changed hands in a window: an average, the range
 * it reached and the units that moved. It is neither an ask nor a bid, so the
 * price analysis reads these and never the book (`docs/CONVENTIONS.md` §2.2).
 */
import { numOrNull } from '../domain/mappers.js';
import type { Period, TradeBucket } from '../domain/market.js';
import {
  listBuckets,
  listStalePairs,
  writeBuckets,
  type TradeBucketRow,
} from '../repositories/tradeBucket.repository.js';

export type { Period, TradeBucket } from '../domain/market.js';

/** Turn a stored row into the bucket the analysis reads. */
function toBucket(row: TradeBucketRow): TradeBucket {
  return {
    itemId: Number(row.item_id),
    period: row.period as Period,
    bucketAt: new Date(row.bucket_at),
    avg: numOrNull(row.avg),
    low: numOrNull(row.low),
    high: numOrNull(row.high),
    units: numOrNull(row.units),
    source: row.source as TradeBucket['source'],
  };
}

/**
 * Store a batch of buckets and report how many rows were written.
 *
 * The statement carries the whole batch and counts only the rows it really
 * wrote; `src/repositories/tradeBucket.repository.ts` owns it.
 */
export async function upsertBuckets(buckets: TradeBucket[]): Promise<number> {
  return writeBuckets(buckets);
}

/**
 * How old a period's newest bucket may be before the pair counts as stale.
 *
 * A weekly window only gets a new bucket once a week, so holding it to the
 * daily threshold would call every run stale and page the owner for nothing.
 */
export function staleLimitMs(period: Period, thresholdMs: number): number {
  return period === '1y' ? 8 * 86_400_000 : thresholdMs;
}

/**
 * The windows the ingest keeps fresh, and the only ones worth the vendor's budget.
 *
 * `FeatureBuild` is the only reader of `trade_buckets` and it builds `30d` and
 * `1y`; `/graph` asks the vendor directly. Fetching `1d` and `7d` as well wrote
 * rows nothing reads and starved the window that feeds the cards.
 */
export const INGEST_PERIODS: Period[] = ['30d', '1y'];

/** One pair of item and period that needs work: the cursor of an ingest run. */
export interface StalePair {
  itemId: number;
  period: Period;
}

/**
 * The pairs that need work: the tradeable items whose newest bucket is older
 * than their window allows, and the pairs that have no bucket at all.
 *
 * The cursor is the data: a pair without a bucket is work too, so the first run
 * on an empty table fills itself and an interrupted run resumes where the
 * buckets stop.
 *
 * The windows come first, the freshest one before the older ones, so a run that
 * is cut short leaves the data that moves fastest already stored.
 */
export async function stalePairs(
  now: Date,
  thresholdMs: number,
  limit: number,
): Promise<StalePair[]> {
  const rows = await listStalePairs(now, INGEST_PERIODS, limit, thresholdMs);

  return rows.map((row) => ({ itemId: Number(row.item_id), period: row.period as Period }));
}

/**
 * Read one item's buckets of one period, oldest first.
 *
 * `from` is the lower bound of the window; without it the whole history of the
 * item is read. The order is part of the answer: the features read a series in
 * time order.
 */
export async function readBuckets(
  itemId: number,
  period: Period,
  from?: Date,
): Promise<TradeBucket[]> {
  const rows = await listBuckets(itemId, period, from);

  return rows.map(toBucket);
}
