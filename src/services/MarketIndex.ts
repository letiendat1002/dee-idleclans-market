/**
 * The market index of one day: the median return of the items the market can be
 * trusted about.
 *
 * It answers one question -- did this item move, or did the market move with
 * it? -- so a price change is read against the market's own change instead of
 * against a flat zero. Everything it reads is a trade average, never an ask
 * (`docs/CONVENTIONS.md` §2.2).
 */
import { utcDay } from '../utils/dates.js';
import { DAY_MS, windowEndingAt } from '../domain/insight/features.js';
import { readBuckets, type TradeBucket } from './TradeBuckets.js';
import { trust } from '../domain/marketStats.js';
import { findIndexValue, upsertIndex } from '../repositories/marketIndex.repository.js';

/** The fewest items an index needs before it means anything. */
const MIN_CONTRIBUTORS = 10;

/** The trust below which an item's return is noise rather than a market signal. */
const MIN_TRUST = 0.5;

/** One hour in milliseconds -- the unit a volume rate is built on. */
const HOUR_MS = 3_600_000;

/** How many items are read at once. The database is local, the vendor is not. */
const READ_BATCH = 10;

/** The method that produced the stored number, so two methods never mix in one series. */
const METHOD_VERSION = 'v2';

/** The rows that may move the index: a return, and enough volume behind it. */
function trustedRows(
  rows: Array<{ itemId: number; ret: number | null; trust: number }>,
): Array<{ itemId: number; ret: number; trust: number }> {
  return rows.filter(
    (row): row is { itemId: number; ret: number; trust: number } =>
      row.ret !== null && row.trust >= MIN_TRUST,
  );
}

/**
 * The median return of the items that may be trusted.
 *
 * A row without a return is dropped, never counted as a zero, and a row below
 * the trust floor is dropped before the median, so one thin item cannot move
 * the index. Fewer than ten contributors means no index at all.
 */
export function medianReturn(
  rows: Array<{ itemId: number; ret: number | null; trust: number }>,
): number | null {
  const kept = trustedRows(rows);
  if (kept.length < MIN_CONTRIBUTORS) return null;

  const returns = kept.map((row) => row.ret).sort((a, b) => a - b);
  const middle = Math.floor(returns.length / 2);
  return returns.length % 2 === 1 ? returns[middle] : (returns[middle - 1] + returns[middle]) / 2;
}

/**
 * What one item contributes to the index, or null when it cannot contribute.
 *
 * The two last observed buckets are the window: a day without trades is a
 * missing bucket, never a zero, so a gap stretches the window instead of
 * inventing a move.
 */
function contribution(
  itemId: number,
  buckets: TradeBucket[],
): { itemId: number; ret: number; trust: number } | null {
  if (buckets.length < 2) return null;

  const [older, newer] = buckets.slice(-2);
  // A price of 0 means "no offer" (`docs/CONVENTIONS.md` §3) and a missing price
  // is not an observation: either way there is no price to divide.
  if (older.avg === null || newer.avg === null || older.avg <= 0 || newer.avg <= 0) {
    return null;
  }

  const hours = (newer.bucketAt.getTime() - older.bucketAt.getTime()) / HOUR_MS;
  const unitsPerHour = ((older.units ?? 0) + (newer.units ?? 0)) / hours;

  return { itemId, ret: newer.avg / older.avg - 1, trust: trust(unitsPerHour) };
}

/**
 * Build the index of one day from the items that can be trusted.
 *
 * Each item contributes the change between its last two observed buckets of the
 * `30d` series, which carries one bucket a day. The count that is stored is the
 * number of items the median was built from, so both come from one filter.
 * Fewer than ten trusted items means no index, and nothing is written.
 */
export async function buildIndex(
  day: Date,
  items: number[],
): Promise<{ value: number; itemsCount: number } | null> {
  const rows: Array<{ itemId: number; ret: number | null; trust: number }> = [];

  // The index of a day is built from the buckets that closed before that day ended:
  // the newest two overall would describe today, not the day being built (D32).
  const end = new Date(day.getTime() + DAY_MS);

  for (let start = 0; start < items.length; start += READ_BATCH) {
    const batch = items.slice(start, start + READ_BATCH);
    const series = await Promise.all(
      batch.map(async (itemId) => ({
        itemId,
        buckets: windowEndingAt(await readBuckets(itemId, '30d'), end),
      })),
    );

    for (const { itemId, buckets } of series) {
      const row = contribution(itemId, buckets);
      if (row) rows.push(row);
    }
  }

  const contributors = trustedRows(rows);
  const value = medianReturn(contributors);
  if (value === null) return null;

  const itemsCount = contributors.length;
  await upsertIndex({
    day: utcDay(day),
    value,
    itemsCount,
    methodVersion: METHOD_VERSION,
  });

  return { value, itemsCount };
}

/**
 * The stored index of one day, or null when that day was never built.
 *
 * `value` is a `NUMERIC`, which Postgres hands back as text; the repository
 * converts it once, so every call site gets a number.
 */
export async function readIndex(day: Date): Promise<number | null> {
  return findIndexValue(utcDay(day));
}
