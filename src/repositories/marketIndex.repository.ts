/**
 * The SQL of the `market_index_daily` table.
 *
 * One owner per table: the index of a day is stored and read here. The service
 * decides what the index of a day is worth and how many items stand behind it.
 */
import { query } from '../db/pool.js';

/** The values of one index row, as a day is stored. */
export interface MarketIndexRow {
  day: string;
  value: number;
  itemsCount: number;
  methodVersion: string;
}

/**
 * Store the index of one day.
 *
 * The day is the key, so a day that is built twice keeps the last build: the
 * method version travels with it, so two methods never mix in one series.
 */
export async function upsertIndex(row: MarketIndexRow): Promise<void> {
  await query(
    `INSERT INTO market_index_daily (day, value, items_count, method_version)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (day) DO UPDATE SET
       value = excluded.value,
       items_count = excluded.items_count,
       method_version = excluded.method_version`,
    [row.day, row.value, row.itemsCount, row.methodVersion],
  );
}

/**
 * The stored index of one day, or null when that day was never built.
 *
 * `value` is a `NUMERIC`, which Postgres hands back as text, so it is converted
 * here rather than at every call site.
 */
/** One stored index day, as the fluctuation window reads it. */
export interface MarketIndexRangeRow {
  /** The UTC day, `YYYY-MM-DD`. */
  day: string;
  value: number;
}

/**
 * The stored index of every day in the range, oldest first.
 *
 * The feature build reads the market return of each day a return partitions, so
 * the whole window loads in one statement instead of one lookup per item-day.
 * `day` comes back as text here (never a Date), so callers key their map by the
 * same string the bucket days produce.
 */
export async function findIndexRange(
  fromDay: string,
  toDay: string,
): Promise<MarketIndexRangeRow[]> {
  const res = await query<{ day: string | Date; value: string | number }>(
    `SELECT day::text AS day, value FROM market_index_daily
     WHERE day >= $1 AND day <= $2 ORDER BY day`,
    [fromDay, toDay],
  );
  return res.rows.map((row) => ({
    day:
      row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day).slice(0, 10),
    value: Number(row.value),
  }));
}

export async function findIndexValue(day: string): Promise<number | null> {
  const res = await query<{ value: string | number | null }>(
    'SELECT value FROM market_index_daily WHERE day = $1',
    [day],
  );
  const row = res.rows[0];
  if (!row || row.value === null) return null;
  return Number(row.value);
}
