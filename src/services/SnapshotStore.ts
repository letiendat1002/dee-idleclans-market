import { createLogger } from '../utils/logger.js';
import { SnapshotRepository, type SnapshotRow } from '../repositories/snapshot.repository.js';
import type { AskAggregate } from '../domain/AlertEngine.js';
import type { MarketQuote } from './MarketService.js';

const logger = createLogger('SNAPSHOT');

const DAY_MS = 86_400_000;

/** The quote a snapshot row carries, with the bigints read as numbers. */
function toQuote(row: SnapshotRow): MarketQuote {
  return {
    itemId: row.item_id,
    ask: toNumber(row.ask),
    bid: toNumber(row.bid),
    askVolume: toNumber(row.ask_volume),
    bidVolume: toNumber(row.bid_volume),
  };
}

/** Convert a stored bigint to a number, keeping a missing value null. */
function toNumber(value: string | number | null): number | null {
  if (value === null || value === undefined) return null;
  return Number(value);
}

/**
 * Store and read the market price snapshots.
 *
 * A snapshot batch is one row per item, all captured at the same instant, so
 * the rows of a batch are comparable with each other and never mix prices of
 * two different polls. The SQL of the tables lives in the repository.
 */
export class SnapshotStore {
  /**
   * Write one row per quote, all captured at the same instant.
   */
  static async append(quotes: MarketQuote[], capturedAt: Date): Promise<void> {
    if (quotes.length === 0) return;

    await SnapshotRepository.append(quotes, capturedAt);
  }

  /**
   * Return an item's ask prices in the window, oldest first, with their time.
   *
   * The time is part of the observation: a chart that spaces samples evenly
   * across the width asserts a duration the data may not have, and a window with
   * no sell order is invisible if only the prices survive. A snapshot without an
   * ask carries no price and is left out. The units on sale at that ask ride
   * along, because the chart draws them on its second axis.
   */
  static async askHistory(
    itemId: number,
    since: Date,
  ): Promise<Array<{ at: number; price: number; bid?: number; volume?: number }>> {
    const rows = await SnapshotRepository.askHistory(itemId, since);

    return rows.map((row) => ({
      at: new Date(row.captured_at).getTime(),
      price: Number(row.ask),
      bid: row.bid === null || row.bid === undefined ? undefined : Number(row.bid),
      volume:
        row.ask_volume === null || row.ask_volume === undefined
          ? undefined
          : Number(row.ask_volume),
    }));
  }

  /**
   * Return the ask prices of several items in the window, oldest first.
   *
   * The bulk sibling of `askHistory`: one query for every item, so a digest
   * over hundreds of items does not cost hundreds of round-trips. The prices
   * of an item come back ascending, an item without a row in the window is
   * left out of the map.
   */
  static async askHistories(itemIds: number[], since: Date): Promise<Map<number, number[]>> {
    const histories = new Map<number, number[]>();
    if (itemIds.length === 0) return histories;

    const rows = await SnapshotRepository.askHistories(itemIds, since);

    for (const row of rows) {
      const prices = histories.get(row.item_id);
      if (prices) prices.push(Number(row.ask));
      else histories.set(row.item_id, [Number(row.ask)]);
    }

    return histories;
  }

  /**
   * Return the ask prices of several items in the window, summarised.
   *
   * The bulk sibling of `askHistory`, and the read the digest does: the
   * signal needs four facts per item -- how many prices the window holds, what
   * they add up to, the lowest and the highest -- and not the prices
   * themselves. Reading the prices instead moved 203 k rows into the process
   * every minute (measured 2026-12-05 on the dev database, ~450 k rows on
   * production); the grouped read returns one row per item.
   *
   * The rows are the ones the signal used: a zero ask is "no sell order" and
   * never a price, so it is left out here just as the series read left it out
   * of the average. The sum is exact, because the column is a bigint, and the
   * average is taken in JavaScript, where the same prices give the same double.
   */
  static async askAggregates(itemIds: number[], since: Date): Promise<Map<number, AskAggregate>> {
    const aggregates = new Map<number, AskAggregate>();
    if (itemIds.length === 0) return aggregates;

    const rows = await SnapshotRepository.askAggregates(itemIds, since);

    for (const row of rows) {
      aggregates.set(row.item_id, {
        count: row.count,
        sum: Number(row.sum),
        lo: Number(row.lo),
        hi: Number(row.hi),
      });
    }

    return aggregates;
  }

  /**
   * Return the ids of the items seen in one of the last two polls.
   *
   * A snapshot row stays in the table forever, so an item that left the
   * market would keep its last price. An item that was not seen in the last
   * two polls is therefore not seen here either and is dropped instead of
   * being reported with a stale price.
   */
  static async recentlySeenItemIds(): Promise<Set<number>> {
    const itemIds = await SnapshotRepository.recentlySeenItemIds();

    return new Set(itemIds);
  }

  /**
   * Return the quotes of the newest poll.
   *
   * Every row of a poll shares one `captured_at`, so the newest poll is the
   * newest quote of every item it carries: one indexed range read. Walking the
   * table per item (`DISTINCT ON (item_id) ORDER BY item_id, captured_at DESC`)
   * cost 4.85 s on 3.6 M rows (measured 2026-12-01); this read is 2.97 ms.
   *
   * An item missing from the newest poll has no current quote and is left out,
   * even when the poll before it still carried the item. Both callers want the
   * last poll: the digest reads the market as it stands, and the poll-failure
   * fallback returns what the last successful append stored.
   */
  static async latestQuotes(): Promise<Map<number, MarketQuote>> {
    const rows = await SnapshotRepository.latestQuotes();

    const quotes = new Map<number, MarketQuote>();
    for (const row of rows) {
      quotes.set(row.item_id, toQuote(row));
    }
    return quotes;
  }

  /**
   * Return the newest quote of the named items, keyed by item id.
   *
   * `latestQuotes()` walks every item: measured 1.5-2.9 s on a 2.8 M-row table,
   * which the alert dispatcher paid every two minutes to read the handful of
   * items that have a watch. One index lookup per id: 0.199 ms for three ids on
   * the same table. `DISTINCT ON` over the ids alone was still 86 ms, because it
   * sorts every row those ids own.
   */
  static async latestQuotesFor(itemIds: number[]): Promise<Map<number, MarketQuote>> {
    const quotes = new Map<number, MarketQuote>();
    if (itemIds.length === 0) return quotes;

    const rows = await SnapshotRepository.latestQuotesFor(itemIds);

    for (const row of rows) {
      quotes.set(row.item_id, toQuote(row));
    }
    return quotes;
  }

  /**
   * Return the newest quote of one item, or null when it has no snapshot.
   *
   * The single-item sibling of `latestQuotes`: it reads one row through the
   * `(item_id, captured_at)` index instead of walking every item in the table,
   * which is the whole cost a command that names one item should pay.
   */
  static async latestQuote(itemId: number): Promise<MarketQuote | null> {
    const row = await SnapshotRepository.latestQuote(itemId);
    if (!row) return null;

    return toQuote(row);
  }

  /**
   * Return when the newest snapshot row of one item was captured.
   *
   * The card's stamp must describe the price it prints, not the newest poll in
   * the table: an item that dropped out of the market for a poll would
   * otherwise claim a capture time up to two polls fresher than its price.
   */
  static async latestQuoteAt(itemId: number): Promise<Date | null> {
    const at = await SnapshotRepository.latestQuoteAt(itemId);
    return at === null ? null : new Date(at);
  }

  /**
   * Return how many items the newest poll holds.
   *
   * The poller compares its next payload against this, so a truncated upstream
   * answer cannot replace a full snapshot with a partial one.
   */
  static async latestPollSize(): Promise<number> {
    return SnapshotRepository.latestPollSize();
  }

  /**
   * Return the capture time of the newest snapshot, or null when none exists.
   *
   * A consumer that fires an unsolicited message (an alert) must not act on a
   * feed that stopped hours ago.
   */
  static async latestSnapshotAt(): Promise<Date | null> {
    const at = await SnapshotRepository.latestSnapshotAt();
    return at === null ? null : new Date(at);
  }

  /**
   * Roll the completed days of the raw window up into one row per item per day.
   *
   * This is the only step that makes a price outlive the raw retention window.
   * A day that is already in `price_daily` is left alone, so re-running over the
   * whole window costs a scan and changes nothing.
   *
   * A day that already has rows is skipped without sorting its snapshots, which
   * costs one index lookup instead of a scan of that day (522 ms on a 272k-row
   * day, measured 2026-12-01). The newest complete day is always re-read: a poll
   * that starts before midnight and lands after it belongs to that day, and the
   * per-item `NOT EXISTS` still decides what is missing.
   *
   * Open and close come from the ask, the side every other reader uses; a
   * snapshot without a usable ask is not a price and is not a sample. `ask_volume`
   * is order-book depth, not trade volume, so it is not summed into the day.
   */
  static async rollupCompleteDays(days: number): Promise<number> {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    // One day per statement: a single 30-day window sorted 13.6M rows and the
    // pool's 15 s statement_timeout cancelled it (28.5 s measured 2026-11-29).
    // A day takes ~1.3 s, and a rolled-up day is skipped, so a re-run is cheap.
    let rolled = 0;
    for (let offset = days; offset >= 1; offset--) {
      const from = new Date(today.getTime() - offset * DAY_MS);
      const to = new Date(from.getTime() + DAY_MS);

      // Day 1 is always re-read: only a poll that raced midnight can add to it.
      if (offset >= 2) {
        if (await SnapshotRepository.dayRolledUp(from)) continue;
      }

      rolled += await SnapshotRepository.rollupDay(from, to);
    }

    if (rolled > 0) logger.info('price days rolled up', { rows: rolled, windowDays: days });

    return rolled;
  }

  /**
   * Delete the snapshots older than the cutoff and return how many were
   * removed.
   *
   * Deleted in batches: one statement over a day's 450k rows holds locks and
   * writes that much WAL in one go, while a batch keeps each transaction short.
   * The cap stops a runaway loop if a batch never shrinks.
   */
  static async pruneOlderThan(cutoff: Date): Promise<number> {
    const BATCH = 50_000;
    const MAX_BATCHES = 40;
    let deleted = 0;

    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const removed = await SnapshotRepository.pruneBatch(cutoff, BATCH);
      deleted += removed;
      if (removed < BATCH) break;
    }

    logger.info('price snapshots pruned', { deleted, cutoff: cutoff.toISOString() });

    return deleted;
  }
}
