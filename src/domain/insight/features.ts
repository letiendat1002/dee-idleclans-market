/**
 * The features one item's trade history carries.
 *
 * A feature row is what the market analysis reads instead of the book: the
 * price of the item, where that price sits in its own history, how much the
 * item moved against the market, and how much volume stands behind it. Every
 * number here is a trade average or arithmetic over trade averages -- an ask
 * never enters a feature (`docs/CONVENTIONS.md` §2.2).
 *
 * The module is pure: it reads the buckets it is given, asks no clock and no
 * database, and returns the same row for the same buckets every time.
 */
import type { Period, TradeBucket } from '../market.js';
import { mad, median, percentileRank, rangePos, scaleOf, shrinkBeta } from './stats.js';
import { trust } from '../marketStats.js';

/** One hour in milliseconds -- the unit a volume rate is built on. */
const HOUR_MS = 3_600_000;

/** One day in milliseconds -- the unit a window's span is reported in. */
export const DAY_MS = 86_400_000;

/** The most buckets one window may hold, so a claim never grows past the day it names. */
export const WINDOW_BUCKETS = 40;

/** The fewest per-bucket rates a volume ratio may be read from. */
const MIN_VOLUME_RATES = 3;

/** How many of the last returns the fluctuation is measured on. */
const FLUCTUATION_WINDOW = 14;

/** The fewest returns a fluctuation may be read from. */
const MIN_FLUCTUATION_RETURNS = 3;

/** The factor that turns a median absolute deviation into a standard deviation. */
const MAD_TO_SIGMA = 1.4826;

/** The method that produced the row, so two methods never mix in one series. */
const METHOD_VERSION = 'v3';

/**
 * The buckets that closed before `end`, the newest `WINDOW_BUCKETS` of them.
 *
 * The row of a day must describe that day and no other. `trade_buckets` is kept
 * forever, so without an upper bound the "30d" series would quietly grow into a
 * year and the row of the 29th would carry the 30th's trades. The measurement
 * script cuts the same window with this function, so the gate it printed is the
 * window production builds.
 */
export function windowEndingAt(buckets: TradeBucket[], end: Date): TradeBucket[] {
  return buckets
    .filter((bucket) => bucket.bucketAt.getTime() < end.getTime())
    .slice(-WINDOW_BUCKETS);
}

/** One bucket of the window that carries a real trade average. */
interface PricedBucket {
  bucketAt: Date;
  avg: number;
}

/** What the analysis reads out of one item's buckets. */
export interface FeatureRow {
  itemId: number;
  period: Period;
  asOf: Date;
  buckets: number;
  price: number | null;
  pctRank: number | null;
  rangePos: number | null;
  robustZ: number | null;
  ret: number | null;
  beta: number | null;
  residual: number | null;
  fluctuation: number | null;
  multiple: number | null;
  unitsPerHour: number | null;
  volumeRatio: number | null;
  scale: number;
  spanDays: number;
  trust: number;
  events: {
    low: { value: number; at: Date } | null;
    high: { value: number; at: Date } | null;
    streak: number;
  };
  methodVersion: 'v3';
}

/**
 * The buckets of the window that carry a real trade average.
 *
 * A price of 0 means "no offer" (`docs/CONVENTIONS.md` §3), so a bucket
 * without an average -- or with a zero one -- is not an observation: it has
 * no price to read. It is still a bucket of the window and still counted.
 */
function pricedBuckets(buckets: TradeBucket[]): PricedBucket[] {
  const priced: PricedBucket[] = [];
  for (const bucket of buckets) {
    if (bucket.avg !== null && bucket.avg > 0) {
      priced.push({ bucketAt: bucket.bucketAt, avg: bucket.avg });
    }
  }
  return priced;
}

/**
 * The change between every two neighbouring observations.
 *
 * A window without trades is a missing bucket, never a zero, so the returns
 * are built from the buckets that were observed: a gap stretches the window
 * instead of inventing a move.
 */
function returnsOf(priced: PricedBucket[]): number[] {
  const returns: number[] = [];
  for (let index = 1; index < priced.length; index += 1) {
    returns.push(priced[index].avg / priced[index - 1].avg - 1);
  }
  return returns;
}

/**
 * The volume of the window as a rate.
 *
 * Every bucket counts, a bucket without a volume counts as none, and the span
 * is the real distance between the first and the last bucket -- so a window
 * with a gap is not a window with more volume. Fewer than two buckets, or a
 * window that does not move forward, have no rate at all.
 */
function unitsPerHourOf(buckets: TradeBucket[]): number | null {
  if (buckets.length < 2) return null;

  const first = buckets[0];
  const last = buckets[buckets.length - 1];
  const hours = (last.bucketAt.getTime() - first.bucketAt.getTime()) / HOUR_MS;
  if (hours <= 0) return null;

  let units = 0;
  for (const bucket of buckets) units += bucket.units ?? 0;
  return units / hours;
}

/**
 * The volume of the window against the volume it usually carries.
 *
 * The rate of a bucket is the units it moved over the hours until the next
 * bucket: a bucket without a volume moved nothing, and the last bucket has no
 * next one, so it has no rate. The middle of those rates is what the window
 * usually carries, and the window's own rate against it is the ratio.
 *
 * Too few rates, or a window whose middle rate is zero, answer null: there is
 * nothing to compare the window against.
 */
function volumeRatioOf(buckets: TradeBucket[], unitsPerHour: number | null): number | null {
  if (unitsPerHour === null) return null;

  const rates: number[] = [];
  for (let index = 0; index < buckets.length - 1; index += 1) {
    const hours =
      (buckets[index + 1].bucketAt.getTime() - buckets[index].bucketAt.getTime()) / HOUR_MS;
    if (hours <= 0) continue;
    rates.push((buckets[index].units ?? 0) / hours);
  }

  if (rates.length < MIN_VOLUME_RATES) return null;

  const usual = median(rates);
  if (usual === 0) return null;

  return unitsPerHour / usual;
}

/**
 * The real span of the window in days.
 *
 * The distance between the first and the last bucket, not the number of
 * buckets: a window with a gap covers the gap, so a weekly window says weeks
 * and a daily window says days. Fewer than two buckets, or a window that does
 * not move forward, have no span at all.
 */
function spanDaysOf(buckets: TradeBucket[]): number {
  if (buckets.length < 2) return 0;

  const first = buckets[0];
  const last = buckets[buckets.length - 1];
  const days = (last.bucketAt.getTime() - first.bucketAt.getTime()) / DAY_MS;
  return days > 0 ? days : 0;
}

/**
 * How many moves in a row the last one belongs to.
 *
 * The sign says the direction: two rises in a row are 2, two falls are -2. A
 * move that follows a move the other way starts a new streak, so it counts 1
 * or -1. A window without a move has no streak at all, and neither has one
 * whose last move was flat.
 */
function streakOf(returns: number[]): number {
  if (returns.length === 0) return 0;

  const last = returns[returns.length - 1];
  if (last === 0) return 0;

  const direction = Math.sign(last);
  let count = 1;
  for (let index = returns.length - 2; index >= 0; index -= 1) {
    const value = returns[index];
    if (value === 0 || Math.sign(value) !== direction) break;
    count += 1;
  }
  return direction * count;
}

/**
 * The lowest and the highest trade average of the window, with their dates.
 *
 * A tie is won by the earlier bucket: the first one that reached the extreme
 * is the one that stayed there longest.
 */
function extremesOf(priced: PricedBucket[]): {
  low: { value: number; at: Date } | null;
  high: { value: number; at: Date } | null;
} {
  let low: { value: number; at: Date } | null = null;
  let high: { value: number; at: Date } | null = null;

  for (const bucket of priced) {
    if (low === null || bucket.avg < low.value) low = { value: bucket.avg, at: bucket.bucketAt };
    if (high === null || bucket.avg > high.value) high = { value: bucket.avg, at: bucket.bucketAt };
  }

  return { low, high };
}

/**
 * The features of one item's window of trade buckets.
 *
 * The window is the buckets that were observed: a day without trades is a
 * missing bucket, never a zero and never a 100% move, so every change here is
 * measured between two observed buckets however far apart they are. The
 * statistics are over the trade averages of that same window.
 *
 * Returns null when the window holds fewer buckets than the caller allows --
 * a claim that says "over this many days" needs the days to be there.
 */
export function buildFeatures(input: {
  itemId: number;
  period: Period;
  asOf: Date;
  buckets: TradeBucket[];
  marketRet: number | null;
  /**
   * The market return of each bucket day (`YYYY-MM-DD` → return), or absent when
   * no index history was loaded. Fluctuation is read against each return's own
   * day: subtracting one constant from every return leaves the MAD unchanged, so
   * a single-day market term measures nothing (D32). Days the map does not
   * cover are left out of the fluctuation window rather than filled with the
   * claim day's return.
   */
  marketByDay?: ReadonlyMap<string, number | null>;
  minBuckets: number;
}): FeatureRow | null {
  const buckets = input.buckets;
  if (buckets.length < input.minBuckets) return null;

  const priced = pricedBuckets(buckets);
  const seriesAvgs = priced.map((bucket) => bucket.avg);
  const returns = returnsOf(priced);

  const lastBucket = buckets[buckets.length - 1];
  const price = lastBucket && lastBucket.avg !== null && lastBucket.avg > 0 ? lastBucket.avg : null;

  const pctRank = price === null ? null : percentileRank(seriesAvgs, price);
  const rangePosition = price === null ? null : rangePos(seriesAvgs, price);
  const scale = scaleOf(seriesAvgs);
  const robustZ = price === null ? null : (price - median(seriesAvgs)) / scale;

  const ret = returns.length > 0 ? returns[returns.length - 1] : null;

  const unitsPerHour = unitsPerHourOf(buckets);

  // The market's own change is what a price move is measured against. Without
  // it there is no beta, no residual and no fluctuation -- but the volume and
  // the trust of the item are still facts about the item.
  let beta: number | null = null;
  let residual: number | null = null;
  let fluctuation: number | null = null;

  const marketRet = input.marketRet;
  if (marketRet !== null && marketRet !== 0 && ret !== null) {
    const shrunk = shrinkBeta(ret / marketRet, buckets.length);
    beta = shrunk;
    residual = ret - shrunk * marketRet;

    // Each return is measured against its own day's market return. A day the
    // map does not cover contributes no residual: filling it with the claim
    // day's return would put the constant back (see the input doc).
    const byDay = input.marketByDay;
    if (byDay) {
      const residuals: number[] = [];
      const start = Math.max(0, returns.length - FLUCTUATION_WINDOW);
      for (let index = start; index < returns.length; index += 1) {
        const market = byDay.get(priced[index + 1].bucketAt.toISOString().slice(0, 10));
        if (market === null || market === undefined) continue;
        residuals.push(returns[index] - shrunk * market);
      }
      if (residuals.length >= MIN_FLUCTUATION_RETURNS) {
        fluctuation = MAD_TO_SIGMA * mad(residuals);
      }
    }
  }

  // A fluctuation of zero means the residuals do not move at all, so there is
  // no scale to divide by: the multiple stays unanswered instead of becoming
  // an infinity.
  const multiple =
    residual === null || fluctuation === null || fluctuation === 0
      ? null
      : Math.abs(residual) / fluctuation;

  const extremes = extremesOf(priced);

  return {
    itemId: input.itemId,
    period: input.period,
    asOf: input.asOf,
    buckets: buckets.length,
    price,
    pctRank,
    rangePos: rangePosition,
    robustZ,
    ret,
    beta,
    residual,
    fluctuation,
    multiple,
    unitsPerHour,
    volumeRatio: volumeRatioOf(buckets, unitsPerHour),
    scale,
    spanDays: spanDaysOf(buckets),
    trust: trust(unitsPerHour ?? 0),
    events: { low: extremes.low, high: extremes.high, streak: streakOf(returns) },
    methodVersion: METHOD_VERSION,
  };
}
