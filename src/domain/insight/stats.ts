/**
 * The statistics the price analysis is built on.
 *
 * Every function here is pure: no clock, no database, no network, no
 * randomness. The same series always lands on the same numbers, so a feature
 * row can be recomputed from its buckets and still be the same row.
 *
 * The functions are hand-written on purpose: a statistics library would add a
 * dependency for two of them and drag ESM interop into a CommonJS tree.
 */

/** The factor that turns a median absolute deviation into a standard deviation. */
const MAD_TO_SIGMA = 1.4826;

/** The share of the middle value a flat series falls back to as its scale. */
const FLAT_SCALE = 0.01;

/** The weight of the neutral beta of 1 against a beta read from few buckets. */
const DEFAULT_SHRINK_K = 8;

/**
 * The middle value of a series.
 *
 * An even count answers the mean of the two middle values. An empty series
 * has no middle at all, so it answers 0 -- a series with no observation is no
 * number to report. The input array is never changed.
 */
export function median(x: number[]): number {
  if (x.length === 0) return 0;

  const sorted = [...x].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The median absolute deviation: the middle distance from the middle value.
 *
 * It does not react to one wild point the way a mean deviation does, which is
 * why it is the scale of a robust z-score. An empty series answers 0.
 */
export function mad(x: number[]): number {
  if (x.length === 0) return 0;

  const middle = median(x);
  return median(x.map((value) => Math.abs(value - middle)));
}

/**
 * The share of a series that is at or below a value.
 *
 * A value equal to the top of the series is 1, a value below the bottom is 0.
 * An empty series answers 0.
 */
export function percentileRank(x: number[], value: number): number {
  if (x.length === 0) return 0;

  let atOrBelow = 0;
  for (const entry of x) {
    if (entry <= value) atOrBelow += 1;
  }
  return atOrBelow / x.length;
}

/**
 * Where a value sits inside the range of a series.
 *
 * 0 is the bottom of the range, 1 the top. A series without a range answers
 * 0.5 -- the value is neither high nor low -- and so does an empty series.
 */
export function rangePos(x: number[], value: number): number {
  if (x.length === 0) return 0.5;

  let low = x[0];
  let high = x[0];
  for (const entry of x) {
    if (entry < low) low = entry;
    if (entry > high) high = entry;
  }

  if (high === low) return 0.5;
  return (value - low) / (high - low);
}

/**
 * The scale a z-score is measured in.
 *
 * A series that moves has a scale: 1.4826 times its median absolute
 * deviation, which is the standard deviation of a normal distribution. A flat
 * series has no deviation to measure, so the scale falls back to 1% of the
 * middle value instead of to zero -- dividing by zero is what makes a robust
 * z-score explode. A series of nothing but zeros answers 1.
 */
export function scaleOf(x: number[]): number {
  const dispersion = mad(x);
  if (dispersion > 0) return MAD_TO_SIGMA * dispersion;

  const middle = median(x);
  if (middle !== 0) return FLAT_SCALE * Math.abs(middle);
  return 1;
}

/**
 * A raw beta pulled towards the neutral beta of 1.
 *
 * A beta read from a handful of buckets is mostly noise, so it is shrunk
 * towards 1 by the weight `k`: the more buckets there are, the less of the
 * raw value is left.
 */
export function shrinkBeta(raw: number, n: number, k: number = DEFAULT_SHRINK_K): number {
  return (n * raw + k) / (n + k);
}
