/**
 * The vendor's trade history, fetched into `trade_buckets`.
 *
 * The cursor of a backfill is the data itself: a pair (item, period) is work
 * when it has no bucket or its newest bucket is older than the threshold, so an
 * interrupted run resumes where the buckets stop and no state table can drift
 * from reality (`docs/CONVENTIONS.md` §3).
 *
 * The pure functions ask nobody and read no clock: the caller hands in a
 * `fetch` and a `now`, which is what makes the whole ingest testable without a
 * network. The scheduler beside them is the only part that keeps a clock and
 * spends the vendor's budget.
 */
import {
  pruneDayBucketsOlderThan,
  stalePairs,
  upsertBuckets,
  type Period,
  type StalePair,
  type TradeBucket,
} from '../services/TradeBuckets.js';
import type { TradeHistoryRow } from '../services/IdleClansApi.js';
import { createLogger } from '../utils/logger.js';
import { errorMessage } from '../utils/errors.js';

const logger = createLogger('TRADE-INGEST');

/** The hour the vendor's budget belongs to the bot from, in UTC. */
const OFF_PEAK_FROM_HOUR = 22;

/** The hour the vendor's budget belongs to the bot until, in UTC. */
const OFF_PEAK_TO_HOUR = 6;

/** How often the scheduler looks for work. */
const DEFAULT_INTERVAL_MS = 10 * 60_000;

/** How old a bucket may be before the pair counts as work again. */
const STALE_THRESHOLD_MS = 24 * 3_600_000;

/** How many pairs one tick takes on. */
const PAIR_LIMIT = 200;

/** How many items one slice holds. */
const SLICE_SIZE = 10;

/** How many null answers in a row mean the vendor's minute budget is spent. */
const BUDGET_MISSES = 3;

/** How often day buckets past their retention are pruned. */
const PRUNE_INTERVAL_MS = 24 * 3_600_000;

/** How many days of day buckets (`1d`) are kept: long enough to measure over, short enough to stay small. */
const DAY_BUCKET_RETENTION_DAYS = 45;

/** How the caller asks the vendor for one item's history. */
export type FetchHistory = (itemId: number, period: Period) => Promise<TradeHistoryRow[] | null>;

/** One unit of work: the items of one period the caller fetches together. */
export interface TradeSlice {
  itemIds: number[];
  period: Period;
}

/** The windows the vendor serves, in the order the slices walk them. */
const PERIOD_ORDER: Period[] = ['1d', '7d', '30d', '1y'];

/**
 * Split the work into slices: every item of every period, once.
 *
 * The order is fixed so two runs of the same work ask the vendor in the same
 * order: the items ascending inside a period, the periods in the order the
 * vendor serves them. A slice never holds more than `size` items.
 */
export function planSlices(itemIds: number[], periods: Period[], size: number): TradeSlice[] {
  if (size < 1) throw new Error(`a slice must hold at least one item, got ${size}`);

  const items = [...new Set(itemIds)].sort((a, b) => a - b);
  const ordered = [...new Set(periods)].sort(
    (a, b) => PERIOD_ORDER.indexOf(a) - PERIOD_ORDER.indexOf(b),
  );

  const slices: TradeSlice[] = [];
  for (const period of ordered) {
    for (let start = 0; start < items.length; start += size) {
      slices.push({ itemIds: items.slice(start, start + size), period });
    }
  }
  return slices;
}

/**
 * The buckets of one item, with a repeated bucket time collapsed.
 *
 * `upsertBuckets` refuses a batch that carries one conflict key twice, and a
 * payload that repeats a bucket time hands it exactly that. The last row of a
 * repeated time wins.
 */
function toBuckets(itemId: number, period: Period, rows: TradeHistoryRow[]): TradeBucket[] {
  const byTime = new Map<number, TradeHistoryRow>();
  for (const row of rows) byTime.set(row.at, row);

  return [...byTime.values()].map((row) => ({
    itemId,
    period,
    bucketAt: new Date(row.at),
    avg: row.avg,
    low: row.low,
    high: row.high,
    units: row.volume,
    source: 'vendor',
  }));
}

/**
 * Fetch one slice's history and store it.
 *
 * One item that cannot be fetched never kills the slice: it is reported in
 * `failed` and the other items are still stored. `now` is the caller's clock —
 * the freshness decision belongs to the caller, and the buckets carry the
 * vendor's own bucket times and nothing else.
 */
export async function ingestSlice(
  slice: TradeSlice,
  fetch: FetchHistory,
  now: Date,
): Promise<{ written: number; failed: number[] }> {
  const buckets: TradeBucket[] = [];
  const failed: number[] = [];

  for (const itemId of slice.itemIds) {
    let rows: TradeHistoryRow[] | null;
    try {
      rows = await fetch(itemId, slice.period);
    } catch (error) {
      failed.push(itemId);
      logger.warn('trade history unavailable', {
        itemId,
        period: slice.period,
        runAt: now.toISOString(),
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (rows === null) {
      failed.push(itemId);
      continue;
    }
    buckets.push(...toBuckets(itemId, slice.period, rows));
  }

  const written = await upsertBuckets(buckets);
  return { written, failed };
}

/**
 * Whether the vendor's budget belongs to the bot right now.
 *
 * The budget is shared with `/graph`, so the ingest only spends it while
 * nobody is watching: from 22:00 UTC to 06:00 UTC. Pure: the caller hands in
 * the moment.
 */
export function isOffPeak(now: Date): boolean {
  const hour = now.getUTCHours();
  return hour >= OFF_PEAK_FROM_HOUR || hour < OFF_PEAK_TO_HOUR;
}

/**
 * The trade ingest: the scheduler that keeps `trade_buckets` fresh.
 *
 * The cursor is the data, so the job carries no state of its own: it asks the
 * work list what is stale and fetches it. It never touches the vendor's budget
 * outside the off-peak window, and it stops as soon as the vendor stops
 * answering -- three misses in a row are a spent minute, not three dead items.
 */
export class TradeIngestJob {
  private static timer: NodeJS.Timeout | null = null;
  private static ticking = false;
  private static fetch: FetchHistory | undefined;
  private static pruneTimer: NodeJS.Timeout | null = null;

  /** Start the scheduler: one pass now, then one per interval. */
  static async start(fetch: FetchHistory, intervalMs = DEFAULT_INTERVAL_MS): Promise<void> {
    TradeIngestJob.fetch = fetch;
    TradeIngestJob.clearTimer();
    TradeIngestJob.timer = setInterval(() => {
      void TradeIngestJob.tick();
    }, intervalMs);
    void TradeIngestJob.tick();
    void TradeIngestJob.pruneDayBuckets();
    TradeIngestJob.pruneTimer = setInterval(() => {
      void TradeIngestJob.pruneDayBuckets();
    }, PRUNE_INTERVAL_MS);
    logger.info(`trade ingest scheduler started, interval ${intervalMs / 1000}s`);
  }

  /** Stop the scheduler. */
  static async stop(): Promise<void> {
    TradeIngestJob.clearTimer();
  }

  private static clearTimer(): void {
    if (TradeIngestJob.timer) {
      clearInterval(TradeIngestJob.timer);
      TradeIngestJob.timer = null;
    }
    if (TradeIngestJob.pruneTimer) {
      clearInterval(TradeIngestJob.pruneTimer);
      TradeIngestJob.pruneTimer = null;
    }
  }

  /**
   * One pass over the work list. Never re-entered, never throws.
   *
   * Outside the off-peak window the pass returns before it reads anything: the
   * budget belongs to `/graph` while the players are awake.
   */
  static async tick(now = new Date(), fetch?: FetchHistory): Promise<void> {
    if (TradeIngestJob.ticking) return;
    const ask = fetch ?? TradeIngestJob.fetch;
    if (ask === undefined) return;
    if (!isOffPeak(now)) return;

    TradeIngestJob.ticking = true;
    try {
      await TradeIngestJob.run(now, ask);
    } catch (err) {
      logger.error('trade ingest pass failed', {
        error: errorMessage(err),
      });
    } finally {
      TradeIngestJob.ticking = false;
    }
  }

  /** Drop day buckets past their retention; a failed prune logs and the ingest carries on. */
  private static async pruneDayBuckets(): Promise<void> {
    try {
      const deleted = await pruneDayBucketsOlderThan(DAY_BUCKET_RETENTION_DAYS);
      if (deleted > 0) {
        logger.info('day trade buckets pruned', {
          deleted,
          retentionDays: DAY_BUCKET_RETENTION_DAYS,
        });
      }
    } catch (err) {
      logger.error('day trade bucket prune failed', { error: errorMessage(err) });
    }
  }

  /** The pass itself: read the work list, fetch the slices, report the numbers. */
  private static async run(now: Date, fetch: FetchHistory): Promise<void> {
    const pairs = await stalePairs(now, STALE_THRESHOLD_MS, PAIR_LIMIT);
    const slices = TradeIngestJob.slices(pairs);

    let misses = 0;
    let spent = false;
    const guarded: FetchHistory = async (itemId, period) => {
      const rows = await fetch(itemId, period);
      if (rows === null) {
        misses += 1;
        if (misses >= BUDGET_MISSES) spent = true;
      } else {
        misses = 0;
      }
      return rows;
    };

    let written = 0;
    let failed = 0;
    let asked = 0;

    for (const slice of slices) {
      const result = await ingestSlice(slice, guarded, now);
      written += result.written;
      failed += result.failed.length;
      asked += slice.itemIds.length;
      if (spent) break;
    }

    logger.info('trade ingest pass', {
      pairs: pairs.length,
      written,
      failed,
      remaining: pairs.length - (asked - failed),
    });
  }

  /**
   * The slices the work list makes: the pairs of one window, ten items at a time.
   *
   * The order of the list is kept -- the freshest window first -- so a run cut
   * short leaves the data that moves fastest already stored.
   */
  private static slices(pairs: StalePair[]): TradeSlice[] {
    const byPeriod = new Map<Period, number[]>();
    for (const pair of pairs) {
      const items = byPeriod.get(pair.period);
      if (items === undefined) byPeriod.set(pair.period, [pair.itemId]);
      else items.push(pair.itemId);
    }

    return [...byPeriod.entries()].flatMap(([period, items]) =>
      planSlices(items, [period], SLICE_SIZE),
    );
  }
}
