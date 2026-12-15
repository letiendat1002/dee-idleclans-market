/**
 * The daily features of every tradeable item, stored in `item_features`.
 *
 * The build is the bridge between the trade history and the analysis: it reads
 * the buckets of one day, turns them into features and stores one row per
 * item, period and day. It asks no clock of its own -- the caller hands in
 * the `now` -- and every row it stores is a pure function of the buckets, so a
 * claim can always be rebuilt from the data it came from.
 *
 * A window that holds too few buckets is not stored at all: a claim that says
 * "over this many days" needs the days to be there.
 */
import {
  insertFeatureRows,
  pruneFeaturesOlderThan,
  tradeableItemIds,
  type FeatureRowValues,
} from '../repositories/feature.repository.js';
import { utcDay } from '../utils/dates.js';
import { readBuckets, type Period, type TradeBucket } from './TradeBuckets.js';
import { buildIndex, readIndex } from './MarketIndex.js';
import { findIndexRange } from '../repositories/marketIndex.repository.js';
import {
  DAY_MS,
  WINDOW_BUCKETS,
  buildFeatures,
  windowEndingAt,
  type FeatureRow,
} from '../domain/insight/features.js';
import { PERIODS } from '../domain/insight/scan.js';
import { MIN_BUCKETS_ANY } from '../domain/insight/patterns.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('FEATURE-BUILD');

/** How many items one batch holds. */
const ITEM_BATCH = 50;

/** How many windows of one batch are read at the same time. */
const READ_CONCURRENCY = 10;

/** How far the bounded bucket read starts: the window plus slack for days without trades. */
const READ_WINDOW_DAYS = WINDOW_BUCKETS + 20;

/** How many days of `item_features` rows are kept; older rows are pruned after each build. */
const FEATURE_RETENTION_DAYS = 90;

/** One window of work: one item, one period. */
interface ItemWindow {
  itemId: number;
  period: Period;
}

/** The pieces of a list, at most `size` each. */
function chunked<T>(items: T[], size: number): T[][] {
  const pieces: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    pieces.push(items.slice(start, start + size));
  }
  return pieces;
}

/**
 * The market return a window may be measured against.
 *
 * A weekly return divided by a daily market return mixes two units of time.
 */
function marketReturnFor(period: Period, marketRet: number | null): number | null {
  return period === '30d' ? marketRet : null;
}

/** The values of one feature row, keyed by the column they are stored in. */
function featureValues(row: FeatureRow): FeatureRowValues {
  return {
    item_id: row.itemId,
    period: row.period,
    as_of: utcDay(row.asOf),
    buckets: row.buckets,
    price: row.price,
    pct_rank: row.pctRank,
    range_pos: row.rangePos,
    robust_z: row.robustZ,
    ret: row.ret,
    beta: row.beta,
    residual: row.residual,
    fluctuation: row.fluctuation,
    multiple: row.multiple,
    units_per_hour: row.unitsPerHour,
    volume_ratio: row.volumeRatio,
    scale: row.scale,
    span_days: row.spanDays,
    trust: row.trust,
    events: row.events,
    method_version: row.methodVersion,
  };
}

/**
 * The buckets of the window that closed before `end`.
 *
 * The stored series is kept forever, so the read is bounded to the days the
 * window can need. A window with gaps may reach further back than the bound:
 * when the bounded read cannot fill the window, the whole history is read
 * instead, so the answer is the same as an unbounded read every time.
 */
async function readWindow(itemId: number, period: Period, end: Date): Promise<TradeBucket[]> {
  const from = new Date(end.getTime() - READ_WINDOW_DAYS * DAY_MS);
  const bounded = windowEndingAt(await readBuckets(itemId, period, from), end);
  if (bounded.length >= WINDOW_BUCKETS) return bounded;
  return windowEndingAt(await readBuckets(itemId, period), end);
}

/**
 * The features of one item and period, or null when the window cannot carry them.
 *
 * The window is the buckets that closed before the day ended: a row stamped
 * with the 29th must not carry the 30th's trades, and the stored series grows
 * every day, so the cut and the `WINDOW_BUCKETS` cap are both part of it
 * (`windowEndingAt`).
 *
 * The window must hold the fewest buckets the patterns use
 * (`MIN_BUCKETS_ANY`): a window below that floor says nothing about the
 * item's history, so no row is built from it. A read that fails is reported
 * and the pair is skipped: one item that cannot be read must not stop the
 * other items of the batch.
 */
async function buildWindow(
  unit: ItemWindow,
  marketRet: number | null,
  marketByDay: ReadonlyMap<string, number | null>,
  asOf: Date,
): Promise<FeatureRow | null> {
  let buckets: TradeBucket[];
  try {
    const end = new Date(asOf.getTime() + DAY_MS);
    buckets = await readWindow(unit.itemId, unit.period, end);
  } catch (error) {
    logger.warn('trade buckets unavailable', {
      itemId: unit.itemId,
      period: unit.period,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }

  return buildFeatures({
    itemId: unit.itemId,
    period: unit.period,
    asOf,
    buckets,
    marketRet: marketReturnFor(unit.period, marketRet),
    marketByDay,
    minBuckets: MIN_BUCKETS_ANY,
  });
}

/**
 * Build and store the market index of one day, for the whole tradeable catalogue.
 *
 * The job calls this before the feature build of the same day, so the day's rows
 * carry beta, residual and multiple instead of nulls (D32). A day with too few
 * trusted items stores nothing and the build proceeds with a partial map.
 */
export async function buildIndexForDay(
  day: Date,
): Promise<{ value: number; itemsCount: number } | null> {
  return buildIndex(day, await tradeableItemIds());
}

/**
 * Build and store the features of every tradeable item of one day.
 *
 * The day is the UTC calendar day of `now`, and it is the same day for every
 * row of a run: the rows of a day answer one question together, so they must
 * share one date. The catalogue decides the universe -- tradeability comes
 * from `items.tradeable`, never from a quote (`docs/CONVENTIONS.md` §3).
 *
 * `rows` counts the feature rows stored, `skipped` the (item, period) pairs
 * whose window was too short to carry a claim.
 */
export async function buildAll(now: Date): Promise<{ rows: number; skipped: number }> {
  const itemIds = await tradeableItemIds();
  if (itemIds.length === 0) return { rows: 0, skipped: 0 };

  const asOf = new Date(`${utcDay(now)}T00:00:00.000Z`);
  const marketRet = await readIndex(asOf);
  // The fluctuation of a window is read against each return's own day, so the
  // index history loads once for the whole build: 90 days covers the 40-bucket
  // window even when gaps stretch it. Days never built stay absent from the map
  // and contribute no residual.
  const indexRows = await findIndexRange(
    utcDay(new Date(asOf.getTime() - 90 * DAY_MS)),
    utcDay(asOf),
  );
  const marketByDay = new Map(indexRows.map((row) => [row.day, row.value]));

  let rows = 0;
  let skipped = 0;

  for (const batch of chunked(itemIds, ITEM_BATCH)) {
    const windows: ItemWindow[] = [];
    for (const itemId of batch) {
      for (const period of PERIODS) windows.push({ itemId, period });
    }

    const built: FeatureRow[] = [];
    let batchSkipped = 0;

    for (const group of chunked(windows, READ_CONCURRENCY)) {
      const results = await Promise.all(
        group.map((unit) => buildWindow(unit, marketRet, marketByDay, asOf)),
      );
      for (const row of results) {
        if (row === null) batchSkipped += 1;
        else built.push(row);
      }
    }

    if (built.length > 0) {
      await insertFeatureRows(built.map(featureValues));
    }

    rows += built.length;
    skipped += batchSkipped;
    logger.info('feature batch built', {
      items: batch.length,
      rows: built.length,
      skipped: batchSkipped,
    });
  }

  const cutoffDay = utcDay(new Date(asOf.getTime() - FEATURE_RETENTION_DAYS * DAY_MS));
  try {
    const deleted = await pruneFeaturesOlderThan(cutoffDay);
    if (deleted > 0) {
      logger.info('feature rows pruned', { deleted, retentionDays: FEATURE_RETENTION_DAYS });
    }
  } catch (error) {
    logger.warn('feature prune failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return { rows, skipped };
}
