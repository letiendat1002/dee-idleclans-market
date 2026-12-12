import { describe, it, expect } from 'vitest';

import { buildFeatures, windowEndingAt, type FeatureRow } from './features.js';
import { scaleOf } from './stats.js';
import type { Period, TradeBucket } from '../market.js';

/** The first day of the window every fixture starts on. */
const START = Date.UTC(2026, 10, 1);

/** One day in milliseconds. */
const DAY_MS = 86_400_000;

/** The day the row is built for. */
const AS_OF = new Date('2026-12-01T00:00:00Z');

/** One bucket of a window, shaped the way `readBuckets` hands one back. */
function bucket(overrides: Partial<TradeBucket> = {}): TradeBucket {
  return {
    itemId: 1,
    period: '30d',
    bucketAt: new Date(START),
    avg: 100,
    low: 90,
    high: 110,
    units: 240,
    source: 'vendor',
    ...overrides,
  };
}

/** A window of daily buckets: one a day, starting on the first of November. */
function daily(avgs: Array<number | null>, units = 240): TradeBucket[] {
  return avgs.map((avg, index) =>
    bucket({ bucketAt: new Date(START + index * DAY_MS), avg, units }),
  );
}

/** A window of weekly buckets: one a week, starting on the first of November. */
function weekly(count: number, units: number): TradeBucket[] {
  return Array.from({ length: count }, (_, index) =>
    bucket({
      period: '1y',
      bucketAt: new Date(START + index * 7 * DAY_MS),
      avg: 100 + index,
      units,
    }),
  );
}

/** The input of a build, with the parts every case shares. */
interface BuildInput {
  itemId: number;
  period: Period;
  asOf: Date;
  buckets: TradeBucket[];
  marketRet: number | null;
  marketByDay?: ReadonlyMap<string, number | null>;
  minBuckets: number;
}

/** The input of a build that overrides only what the case names. */
function input(overrides: Partial<BuildInput> = {}): BuildInput {
  return {
    itemId: 1,
    period: '30d',
    asOf: AS_OF,
    buckets: daily([100, 110, 121]),
    marketRet: null,
    minBuckets: 1,
    ...overrides,
  };
}

/** The row of a build that must produce one. */
function row(overrides: Partial<BuildInput> = {}): FeatureRow {
  const built = buildFeatures(input(overrides));
  if (built === null) throw new Error('expected a feature row');
  return built;
}

describe('buildFeatures', () => {
  it('keeps the window it was given', () => {
    const built = row({ itemId: 42, period: '7d', asOf: AS_OF, buckets: daily([10, 20]) });

    expect(built.itemId).toBe(42);
    expect(built.period).toBe('7d');
    expect(built.asOf).toBe(AS_OF);
    expect(built.buckets).toBe(2);
    expect(built.methodVersion).toBe('v3');
  });

  it('answers null when the window holds fewer buckets than allowed', () => {
    expect(buildFeatures(input({ buckets: daily([100, 110]), minBuckets: 3 }))).toBeNull();
  });

  it('builds a row at exactly the allowed number of buckets', () => {
    expect(buildFeatures(input({ buckets: daily([100, 110, 121]), minBuckets: 3 }))).not.toBeNull();
  });

  it('reads the price of the last bucket', () => {
    expect(row({ buckets: daily([100, 110, 121]) }).price).toBeCloseTo(121, 10);
  });

  it('answers no price when the last bucket carries none', () => {
    const built = row({ buckets: daily([100, 110, null]) });

    expect(built.price).toBeNull();
    expect(built.pctRank).toBeNull();
    expect(built.rangePos).toBeNull();
    expect(built.robustZ).toBeNull();
    // The bucket without a price is still a bucket of the window.
    expect(built.buckets).toBe(3);
  });

  it('treats a price of 0 as no offer', () => {
    const built = row({ buckets: daily([100, 0]) });

    // A zero is not a price of zero (`docs/CONVENTIONS.md` §3), so it is no
    // observation at all -- but the bucket is still counted.
    expect(built.price).toBeNull();
    expect(built.ret).toBeNull();
    expect(built.buckets).toBe(2);
  });

  it('reads the return of the last two observed buckets, not across a gap', () => {
    // Days 1, 2, 5 and 6 traded; days 3 and 4 did not.
    const gap = [
      bucket({ bucketAt: new Date(START), avg: 100 }),
      bucket({ bucketAt: new Date(START + DAY_MS), avg: 120 }),
      bucket({ bucketAt: new Date(START + 4 * DAY_MS), avg: 60 }),
      bucket({ bucketAt: new Date(START + 5 * DAY_MS), avg: 70 }),
    ];

    const built = row({ buckets: gap });

    expect(built.buckets).toBe(4);
    expect(built.ret).toBeCloseTo(70 / 60 - 1, 10);
    // The move before the gap is not the last move, and the missing days are
    // not a 100% fall.
    expect(built.ret).not.toBeCloseTo(60 / 120 - 1, 10);
    expect(built.ret).not.toBeCloseTo(-1, 10);
  });

  it('counts the percentile over the observed buckets only', () => {
    const gap = [
      bucket({ bucketAt: new Date(START), avg: 100 }),
      bucket({ bucketAt: new Date(START + DAY_MS), avg: 120 }),
      bucket({ bucketAt: new Date(START + 4 * DAY_MS), avg: 60 }),
      bucket({ bucketAt: new Date(START + 5 * DAY_MS), avg: 70 }),
    ];

    const built = row({ buckets: gap });

    // Two of the four observed prices are at or below 70.
    expect(built.pctRank).toBeCloseTo(2 / 4, 10);
    // A window of six days would answer 2/6.
    expect(built.pctRank).not.toBeCloseTo(2 / 6, 10);
  });

  it('keeps a flat series measurable', () => {
    const built = row({ buckets: daily([50, 50, 50, 50]) });

    expect(built.robustZ).not.toBeNull();
    expect(Number.isFinite(built.robustZ)).toBe(true);
    expect(built.robustZ).toBeCloseTo(0, 10);
  });

  it('falls back to 1% of the middle value when the mad is 0', () => {
    const built = row({ buckets: daily([50, 50, 50, 50, 100]) });

    // The four equal prices leave the mad at 0, so the scale is 1% of 50.
    expect(built.robustZ).toBeCloseTo((100 - 50) / (0.01 * 50), 10);
    expect(Number.isFinite(built.robustZ)).toBe(true);
  });

  it('puts a price in the middle of its range when the range is empty', () => {
    expect(row({ buckets: daily([7, 7, 7]) }).rangePos).toBeCloseTo(0.5, 10);
  });

  it('answers no beta without the market\u2019s own change', () => {
    const built = row({ buckets: daily([100, 110, 121, 133.1]), marketRet: null });

    expect(built.beta).toBeNull();
    expect(built.residual).toBeNull();
    expect(built.fluctuation).toBeNull();
    expect(built.multiple).toBeNull();
    // The volume of the item is a fact about the item, not about the market.
    expect(built.unitsPerHour).not.toBeNull();
    expect(built.trust).toBeGreaterThan(0);
  });

  it('answers no beta when the market did not move', () => {
    expect(row({ buckets: daily([100, 110, 121]), marketRet: 0 }).beta).toBeNull();
  });

  it('answers no multiple when the residuals do not move', () => {
    // Every step rises by exactly 50%, so every residual is exactly zero.
    const buckets = daily([100, 150, 225, 337.5]);
    const marketByDay = new Map(
      buckets.slice(1).map((bucket) => [bucket.bucketAt.toISOString().slice(0, 10), 0.5]),
    );
    const built = row({
      buckets,
      marketRet: 0.5,
      marketByDay,
      minBuckets: 4,
    });

    expect(built.beta).toBeCloseTo((4 * 1 + 8) / (4 + 8), 10);
    expect(built.residual).toBeCloseTo(0, 10);
    expect(built.fluctuation).toBeCloseTo(0, 10);
    expect(built.multiple).toBeNull();
  });

  it('answers a multiple when the residuals move', () => {
    // The four returns are 0.5, 0.25, 0.125 and 0.0625.
    const buckets = daily([100, 150, 187.5, 210.9375, 224.12109375]);
    const marketByDay = new Map(
      buckets.slice(1).map((bucket) => [bucket.bucketAt.toISOString().slice(0, 10), 0.25]),
    );
    const built = row({
      buckets,
      marketRet: 0.25,
      marketByDay,
      minBuckets: 5,
    });

    const shrunk = (5 * (0.0625 / 0.25) + 8) / (5 + 8);
    const expectedResidual = 0.0625 - shrunk * 0.25;

    expect(built.beta).toBeCloseTo(shrunk, 10);
    expect(built.residual).toBeCloseTo(expectedResidual, 10);
    // The middle absolute deviation of the four residuals is 0.09375.
    expect(built.fluctuation).toBeCloseTo(1.4826 * 0.09375, 10);
    expect(built.multiple).toBeCloseTo(Math.abs(expectedResidual) / (1.4826 * 0.09375), 10);
    expect(Number.isFinite(built.multiple)).toBe(true);
  });

  it("measures fluctuation against each return day's own market move", () => {
    // The four returns are 0.5, 0.25, 0.125 and 0.0625; the market moved by a
    // different amount on each day. Subtracting the claim day's 0.25 from every
    // return would leave the MAD of the raw returns; the per-day residuals are
    // 15/104, 15/208, 15/416 and -48/416, whose MAD is 22.5/416.
    const buckets = daily([100, 150, 187.5, 210.9375, 224.12109375]);
    const market = [0.5, 0.25, 0.125, 0.25];
    const marketByDay = new Map(
      buckets
        .slice(1)
        .map((bucket, index) => [bucket.bucketAt.toISOString().slice(0, 10), market[index] ?? 0]),
    );
    const built = row({ buckets, marketRet: 0.25, marketByDay, minBuckets: 5 });

    expect(built.fluctuation).toBeCloseTo(1.4826 * (22.5 / 416), 10);
    expect(built.multiple).toBeCloseTo(48 / (1.4826 * 22.5), 10);
  });

  it('leaves days without a market return out of the fluctuation window', () => {
    const buckets = daily([100, 150, 187.5, 210.9375, 224.12109375]);
    const onlyLastDay = new Map([[buckets[4].bucketAt.toISOString().slice(0, 10), 0.25]]);
    const sparse = row({ buckets, marketRet: 0.25, marketByDay: onlyLastDay, minBuckets: 5 });

    // Beta and residual still answer for the claim day; fluctuation needs
    // three residuals, so one covered day is not enough.
    expect(sparse.beta).not.toBeNull();
    expect(sparse.fluctuation).toBeNull();
    expect(sparse.multiple).toBeNull();

    const threeDays = new Map(
      buckets.slice(2).map((bucket) => [bucket.bucketAt.toISOString().slice(0, 10), 0.25]),
    );
    const built = row({ buckets, marketRet: 0.25, marketByDay: threeDays, minBuckets: 5 });
    expect(built.fluctuation).not.toBeNull();
    expect(built.multiple).not.toBeNull();
  });

  it('keeps the weekly window of a year in weeks', () => {
    const built = row({ period: '1y', buckets: weekly(13, 2016), minBuckets: 13 });

    expect(built.period).toBe('1y');
    expect(built.buckets).toBe(13);
    // 13 buckets of 2016 units over the 2016 hours between the first and the
    // last of them: a daily reading would say 84 units an hour instead.
    expect(built.unitsPerHour).toBeCloseTo((13 * 2016) / (12 * 7 * 24), 10);
    expect(built.trust).toBeCloseTo(((13 * 2016) / (12 * 7 * 24) - 2) / 18, 10);
  });

  it('reads the volume of the window as a rate', () => {
    // Two buckets a day apart, 12 units each: one unit an hour.
    const built = row({ buckets: daily([100, 110], 12) });

    expect(built.unitsPerHour).toBeCloseTo(1, 10);
    expect(built.trust).toBeLessThan(0.5);
    expect(built.trust).toBeCloseTo(0, 10);
  });

  it('trusts a busy item', () => {
    // Two buckets a day apart, 240 units each: twenty units an hour.
    const built = row({ buckets: daily([100, 110], 240) });

    expect(built.unitsPerHour).toBeCloseTo(20, 10);
    expect(built.trust).toBeCloseTo(1, 10);
  });

  it('reads the lowest and the highest price of the window with their dates', () => {
    const built = row({ buckets: daily([120, 90, 150]) });

    expect(built.events.low).toEqual({ value: 90, at: new Date(START + DAY_MS) });
    expect(built.events.high).toEqual({ value: 150, at: new Date(START + 2 * DAY_MS) });
  });

  it('gives a tie to the earlier bucket', () => {
    const built = row({ buckets: daily([100, 80, 80, 120]) });

    expect(built.events.low).toEqual({ value: 80, at: new Date(START + DAY_MS) });
  });

  it('answers no extremes when no bucket carries a price', () => {
    const built = row({ buckets: daily([null, null]) });

    expect(built.events.low).toBeNull();
    expect(built.events.high).toBeNull();
    expect(built.events.streak).toBe(0);
  });

  it('counts two rises in a row', () => {
    expect(row({ buckets: daily([100, 110, 121]) }).events.streak).toBe(2);
  });

  it('counts two falls in a row', () => {
    expect(row({ buckets: daily([121, 110, 100]) }).events.streak).toBe(-2);
  });

  it('starts a new streak after a reversal', () => {
    // The last move is a fall after a rise.
    expect(row({ buckets: daily([100, 110, 100]) }).events.streak).toBe(-1);
    // The last move is a rise after a fall.
    expect(row({ buckets: daily([110, 100, 110]) }).events.streak).toBe(1);
  });

  it('answers no return and no rate for a window of one bucket', () => {
    const built = row({ buckets: daily([100]), minBuckets: 1 });

    expect(built.ret).toBeNull();
    expect(built.unitsPerHour).toBeNull();
    expect(built.trust).toBeCloseTo(0, 10);
  });
});

describe('buildFeatures: the volume, the scale and the span', () => {
  it('answers no volume ratio for a window of two buckets', () => {
    const built = row({ buckets: daily([100, 110]), minBuckets: 1 });

    expect(built.volumeRatio).toBeNull();
  });

  it('answers no volume ratio when the window never trades', () => {
    const built = row({ buckets: daily([100, 110, 120, 130], 0), minBuckets: 1 });

    expect(built.unitsPerHour).toBeCloseTo(0, 10);
    expect(built.volumeRatio).toBeNull();
  });

  it('reads the volume of the window against its usual rate', () => {
    // Three buckets move 240 units a day and the fourth moves 720: the rate of
    // each of the first three buckets is 10 an hour, so the window carries
    // twice that.
    const buckets = [
      bucket({ bucketAt: new Date(START), avg: 100, units: 240 }),
      bucket({ bucketAt: new Date(START + DAY_MS), avg: 110, units: 240 }),
      bucket({ bucketAt: new Date(START + 2 * DAY_MS), avg: 120, units: 240 }),
      bucket({ bucketAt: new Date(START + 3 * DAY_MS), avg: 130, units: 720 }),
    ];

    const built = row({ buckets, minBuckets: 1 });

    expect(built.unitsPerHour).toBeCloseTo(1440 / 72, 10);
    expect(built.volumeRatio).toBeCloseTo(2, 10);
  });

  it('answers the scale of the same series the z-score is measured in', () => {
    const avgs = [100, 110, 121, 133.1];
    const built = row({ buckets: daily(avgs), minBuckets: 1 });

    expect(built.scale).toBeCloseTo(scaleOf(avgs), 10);
  });

  it('answers the real span of a window with a gap', () => {
    const gap = [
      bucket({ bucketAt: new Date(START), avg: 100 }),
      bucket({ bucketAt: new Date(START + 4 * DAY_MS), avg: 120 }),
    ];

    const built = row({ buckets: gap, minBuckets: 1 });

    expect(built.spanDays).toBeCloseTo(4, 10);
  });

  it('answers no span for a window of one bucket', () => {
    expect(row({ buckets: daily([100]), minBuckets: 1 }).spanDays).toBe(0);
  });
});

describe('windowEndingAt', () => {
  it('drops a bucket that closed at the end of the day', () => {
    const kept = windowEndingAt(daily([100, 101, 102, 999]), new Date(START + 3 * DAY_MS));

    expect(kept.map((bucket) => bucket.avg)).toEqual([100, 101, 102]);
  });

  it('keeps the newest forty buckets when the series is longer', () => {
    const avgs = Array.from({ length: 45 }, (_, index) => index);

    const kept = windowEndingAt(daily(avgs), new Date(START + 45 * DAY_MS));

    expect(kept).toHaveLength(40);
    expect(kept[0]?.avg).toBe(5);
    expect(kept[39]?.avg).toBe(44);
  });

  it('answers no window for no buckets', () => {
    expect(windowEndingAt([], new Date(START))).toEqual([]);
  });
});
