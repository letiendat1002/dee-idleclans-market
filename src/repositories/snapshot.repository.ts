/**
 * The SQL of the `price_snapshots` and `price_daily` tables.
 *
 * One owner per table: every statement that reads or writes a snapshot row or
 * a rolled-up day lives here. The store shapes the rows into quotes and
 * decides which day is rolled up; neither of them writes SQL.
 */
import { query } from '../db/pool.js';

/** A stored snapshot row; the bigint columns come back from Postgres as strings. */
export interface SnapshotRow {
  item_id: number;
  ask: string | number | null;
  bid: string | number | null;
  ask_volume: string | number | null;
  bid_volume: string | number | null;
}

/** One row of the ask history: the ask, the bid beside it, the depth and the time. */
export interface AskHistoryRow {
  ask: string | number;
  bid: string | number | null;
  ask_volume: string | number | null;
  captured_at: Date;
}

/** One row of the bulk ask read: an item and the ask of one of its snapshots. */
export interface AskPriceRow {
  item_id: number;
  ask: string | number;
}

/**
 * One row of the hot-move statistics query: the newest bucket's ask
 * and return beside the trailing median and IQR half-width of its returns. The
 * bigint and numeric columns come back as strings and are mapped to numbers
 * below; the percentile columns are doubles already.
 */
export interface HotMoveStatRow {
  item_id: number;
  last_ask: string | number;
  last_at: Date;
  last_ret: number | null;
  prev_ask: string | number | null;
  samples: number;
  med: number;
  iqr_half: number;
}

/** A grouped row of the ask aggregate query; the bigint columns come back as strings. */
export interface AskAggregateRow {
  item_id: number;
  count: number;
  sum: string | number;
  lo: string | number;
  hi: string | number;
}

/**
 * The values of one quote, as the batch insert writes them.
 *
 * The repository owns this shape because a repository may not import the
 * application layer; the quote of the store has the same fields and fits it.
 */
export interface QuoteValues {
  itemId: number;
  ask: number | null;
  bid: number | null;
  askVolume: number | null;
  bidVolume: number | null;
}

export class SnapshotRepository {
  /**
   * Write one row per quote, all captured at the same instant.
   */
  static async append(quotes: QuoteValues[], capturedAt: Date): Promise<void> {
    await query(
      `INSERT INTO price_snapshots (item_id, captured_at, ask, bid, ask_volume, bid_volume)
       SELECT item_id, $2::timestamptz, ask, bid, ask_volume, bid_volume
       FROM unnest($1::int[], $3::bigint[], $4::bigint[], $5::bigint[], $6::bigint[])
         AS t(item_id, ask, bid, ask_volume, bid_volume)`,
      [
        quotes.map((q) => q.itemId),
        capturedAt,
        quotes.map((q) => q.ask),
        quotes.map((q) => q.bid),
        quotes.map((q) => q.askVolume),
        quotes.map((q) => q.bidVolume),
      ],
    );
  }

  /**
   * Return an item's ask prices in the window, oldest first, with their time.
   */
  static async askHistory(itemId: number, since: Date): Promise<AskHistoryRow[]> {
    const res = await query<AskHistoryRow>(
      `SELECT ask, bid, ask_volume, captured_at FROM price_snapshots
       WHERE item_id = $1 AND captured_at >= $2 AND ask IS NOT NULL
       ORDER BY captured_at ASC`,
      [itemId, since],
    );

    return res.rows ?? [];
  }

  /**
   * Return the ask prices of several items in the window, oldest first.
   */
  static async askHistories(itemIds: number[], since: Date): Promise<AskPriceRow[]> {
    const res = await query<AskPriceRow>(
      `SELECT item_id, ask FROM price_snapshots
       WHERE item_id = ANY($1) AND captured_at >= $2 AND ask IS NOT NULL
       ORDER BY item_id, captured_at ASC`,
      [itemIds, since],
    );

    return res.rows;
  }

  /**
   * Return the ask prices of several items in the window, summarised.
   *
   * One row per item: the count of the prices, their sum, the lowest and the
   * highest.
   */
  static async askAggregates(itemIds: number[], since: Date): Promise<AskAggregateRow[]> {
    const res = await query<AskAggregateRow>(
      `SELECT item_id,
              COUNT(*)::int AS count,
              SUM(ask) AS sum,
              MIN(ask) AS lo,
              MAX(ask) AS hi
       FROM price_snapshots
       WHERE item_id = ANY($1) AND captured_at >= $2 AND ask IS NOT NULL AND ask > 0
       GROUP BY item_id`,
      [itemIds, since],
    );

    return res.rows;
  }

  /**
   * Return one item's trailing bucket sell-price statistics.
   *
   * Snapshots collapse to the last ask of each `bucketMinutes`-wide bucket, returns are
   * read between consecutive buckets a item actually has, and the newest
   * bucket's return is reported beside the median and IQR half-width of the
   * trailing returns: one row per item, ready for the hot detector. The window
   * is half-open, `[since, until)`: a capture at `until` belongs to the bucket
   * that is still filling, which is not a finished fact. The IQR
   * replaces the MAD because a series that sits flat in most buckets has a
   * zero MAD and could never claim, while its IQR is zero only when more than
   * half its returns sit on one value. An item with fewer than two buckets has
   * no return and no row. The division is cast to double precision: bigint
   * over bigint truncates to whole numbers in Postgres, which would flatten
   * every return to -1 or 0.
   */
  static async hotMoveStats(
    since: Date,
    until: Date,
    bucketMinutes: number,
  ): Promise<HotMoveStatRow[]> {
    const res = await query<HotMoveStatRow>(
      `WITH b AS (
         SELECT DISTINCT ON (item_id, date_bin(make_interval(secs => $3 * 60), captured_at, TIMESTAMPTZ '2000-01-01'))
                item_id,
                date_bin(make_interval(secs => $3 * 60), captured_at, TIMESTAMPTZ '2000-01-01') AS bk,
                ask
         FROM price_snapshots
         WHERE captured_at >= $1 AND captured_at < $2 AND ask > 0
         ORDER BY item_id, bk, captured_at DESC
       ), r AS (
         SELECT item_id, bk, ask,
                LAG(ask) OVER (PARTITION BY item_id ORDER BY bk) AS prev_ask,
                ask::double precision
                  / (LAG(ask) OVER (PARTITION BY item_id ORDER BY bk))::double precision - 1 AS ret
         FROM b
       ), agg AS (
         SELECT item_id,
                COUNT(ret)::int AS samples,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY ret) AS med,
                percentile_cont(0.25) WITHIN GROUP (ORDER BY ret) AS p25,
                percentile_cont(0.75) WITHIN GROUP (ORDER BY ret) AS p75
         FROM r
         WHERE ret IS NOT NULL
         GROUP BY item_id
       ), last_b AS (
         SELECT DISTINCT ON (item_id) item_id, bk, ask, prev_ask, ret
         FROM r
         ORDER BY item_id, bk DESC
       )
       SELECT l.item_id, l.ask AS last_ask, l.bk AS last_at, l.ret AS last_ret,
              l.prev_ask, a.samples, a.med, (a.p75 - a.p25) / 2 AS iqr_half
       FROM last_b l
       JOIN agg a ON a.item_id = l.item_id
       ORDER BY l.item_id`,
      [since, until, bucketMinutes],
    );

    return res.rows.map((row) => ({
      ...row,
      last_ret: row.last_ret === null ? null : Number(row.last_ret),
      med: Number(row.med),
      iqr_half: Number(row.iqr_half),
    }));
  }

  /**
   * Return the ids of the items seen in one of the last two polls.
   */
  static async recentlySeenItemIds(): Promise<number[]> {
    const res = await query<{ item_id: number }>(
      `WITH recent_polls AS (
         SELECT DISTINCT captured_at FROM price_snapshots ORDER BY captured_at DESC LIMIT 2
       )
       SELECT DISTINCT item_id FROM price_snapshots
       WHERE captured_at >= (SELECT MIN(captured_at) FROM recent_polls)`,
    );

    return res.rows.map((row) => row.item_id);
  }

  /**
   * Return the rows of the newest poll.
   */
  static async latestQuotes(): Promise<SnapshotRow[]> {
    const res = await query<SnapshotRow>(
      `SELECT item_id, ask, bid, ask_volume, bid_volume
       FROM price_snapshots
       WHERE captured_at = (SELECT MAX(captured_at) FROM price_snapshots)`,
    );

    return res.rows;
  }

  /**
   * Return the newest row of the named items.
   */
  static async latestQuotesFor(itemIds: number[]): Promise<SnapshotRow[]> {
    const res = await query<SnapshotRow>(
      `SELECT quote.item_id, quote.ask, quote.bid, quote.ask_volume, quote.bid_volume
       FROM unnest($1::int[]) AS wanted(item_id)
       CROSS JOIN LATERAL (
         SELECT item_id, ask, bid, ask_volume, bid_volume
         FROM price_snapshots
         WHERE item_id = wanted.item_id
         ORDER BY captured_at DESC
         LIMIT 1
       ) AS quote`,
      [itemIds],
    );

    return res.rows;
  }

  /**
   * Return the newest row of one item, or undefined when it has no snapshot.
   */
  static async latestQuote(itemId: number): Promise<SnapshotRow | undefined> {
    const res = await query<SnapshotRow>(
      `SELECT item_id, ask, bid, ask_volume, bid_volume
       FROM price_snapshots
       WHERE item_id = $1
       ORDER BY captured_at DESC
       LIMIT 1`,
      [itemId],
    );

    return res.rows[0];
  }

  /**
   * Return when the newest snapshot row of one item was captured.
   */
  static async latestQuoteAt(itemId: number): Promise<Date | null> {
    const res = await query<{ captured_at: Date | null }>(
      `SELECT MAX(captured_at) AS captured_at FROM price_snapshots WHERE item_id = $1`,
      [itemId],
    );

    return res.rows[0]?.captured_at ?? null;
  }

  /**
   * Return how many items the newest poll holds.
   */
  static async latestPollSize(): Promise<number> {
    const res = await query<{ size: number }>(
      `SELECT count(*)::int AS size FROM price_snapshots
       WHERE captured_at = (SELECT MAX(captured_at) FROM price_snapshots)`,
    );

    return res.rows[0]?.size ?? 0;
  }

  /**
   * Return the capture time of the newest snapshot, or null when none exists.
   */
  static async latestSnapshotAt(): Promise<Date | null> {
    const res = await query<{ captured_at: Date | null }>(
      'SELECT MAX(captured_at) AS captured_at FROM price_snapshots',
    );

    return res.rows[0]?.captured_at ?? null;
  }

  /**
   * Tell whether a day has already been rolled up into `price_daily`.
   */
  static async dayRolledUp(from: Date): Promise<boolean> {
    const res = await query(
      `SELECT 1 FROM price_daily
           WHERE day = ($1::timestamptz AT TIME ZONE 'UTC')::date
           LIMIT 1`,
      [from],
    );

    return (res.rowCount ?? 0) > 0;
  }

  /**
   * Roll one day of snapshots up into `price_daily` and return how many rows went.
   */
  static async rollupDay(from: Date, to: Date): Promise<number> {
    const res = await query(
      `INSERT INTO price_daily (item_id, day, open, close, low, high, samples,
                                 bid_open, bid_close, bid_low, bid_high, bid_samples)
         SELECT s.item_id,
                (s.captured_at AT TIME ZONE 'UTC')::date,
                (array_agg(s.ask ORDER BY s.captured_at ASC) FILTER (WHERE s.ask > 0))[1],
                (array_agg(s.ask ORDER BY s.captured_at DESC) FILTER (WHERE s.ask > 0))[1],
                MIN(s.ask) FILTER (WHERE s.ask > 0),
                MAX(s.ask) FILTER (WHERE s.ask > 0),
                COUNT(*) FILTER (WHERE s.ask > 0),
                (array_agg(s.bid ORDER BY s.captured_at ASC) FILTER (WHERE s.bid > 0))[1],
                (array_agg(s.bid ORDER BY s.captured_at DESC) FILTER (WHERE s.bid > 0))[1],
                MIN(s.bid) FILTER (WHERE s.bid > 0),
                MAX(s.bid) FILTER (WHERE s.bid > 0),
                COUNT(*) FILTER (WHERE s.bid > 0)
         FROM price_snapshots s
         WHERE s.captured_at >= $1
           AND s.captured_at < $2
           AND (s.ask > 0 OR s.bid > 0)
           AND NOT EXISTS (
                 SELECT 1 FROM price_daily d
                 WHERE d.item_id = s.item_id
                   AND d.day = (s.captured_at AT TIME ZONE 'UTC')::date
               )
         GROUP BY 1, 2
         ON CONFLICT (item_id, day) DO NOTHING`,
      [from, to],
    );

    return res.rowCount ?? 0;
  }

  /**
   * Delete one batch of snapshots past the cutoff and return how many went.
   */
  static async pruneBatch(cutoff: Date, batch: number): Promise<number> {
    const res = await query(
      `DELETE FROM price_snapshots
         WHERE ctid IN (
           SELECT s.ctid FROM price_snapshots s
           WHERE s.captured_at < $1
             AND EXISTS (
                   SELECT 1 FROM price_daily d
                   WHERE d.day = (s.captured_at AT TIME ZONE 'UTC')::date
                 )
           LIMIT $2
         )`,
      [cutoff, batch],
    );

    return res.rowCount ?? 0;
  }
}
