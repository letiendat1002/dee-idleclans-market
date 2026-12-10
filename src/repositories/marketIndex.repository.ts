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
export async function findIndexValue(day: string): Promise<number | null> {
  const res = await query<{ value: string | number | null }>(
    'SELECT value FROM market_index_daily WHERE day = $1',
    [day],
  );
  const row = res.rows[0];
  if (!row || row.value === null) return null;
  return Number(row.value);
}
