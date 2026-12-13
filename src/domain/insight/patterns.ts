/**
 * The price patterns: what a feature row may claim about an item's history.
 *
 * A pattern is a rule over one feature row: it reads the numbers the row
 * carries and either claims something about the item or claims nothing. The
 * thresholds live here and nowhere else, so a change of threshold is a change
 * of this file.
 *
 * The module is pure: no clock, no database, no network. It reads the row it
 * is given and returns the same claims every time. `foundAt` and `score` are
 * not filled here -- the first is a moment in time, the second belongs to the
 * picker that ranks the findings.
 */
import type { FeatureRow } from './features.js';

/** The patterns a feature row may claim. */
export type PricePattern =
  'history_position' | 'isolated_move' | 'volume_regime' | 'timeline_event';

/** The multiple of the residual at which an isolated move is claimed. */
export const MULTIPLE_MIN = 2;

/** The trust below which an item is not read as a market at all. */
export const TRUST_MIN = 0.5;

/** The share of a range, or of the percentiles, that counts as an extreme. */
export const EXTREME = 0.1;

/** The volume against the window's own usual volume that counts as a regime. */
export const VOLUME_RATIO_MIN = 3;

/**
 * The patterns whose claim is a price level rather than a move.
 *
 * A level fact is judged by how much better it predicts than a random day; a
 * move by what the reader can expect to follow it.
 */
export const LEVEL_PATTERNS: ReadonlySet<PricePattern> = new Set([
  'history_position',
  'timeline_event',
]);

/**
 * The fewest buckets a window must hold before it may carry a claim.
 *
 * A window below this floor says nothing about the item's history, so it is
 * never read.
 */
export const MIN_BUCKETS_ANY = 14;

/** The deviation at which a claim reaches the top of the significance scale. */
export const SIGNIFICANCE_SCALE = 4;

/** The number of moves in a row that makes a streak a claim. */
export const STREAK_MIN = 3;

/**
 * The bars a claim is read against.
 *
 * The four numbers live in this module and nowhere else, so a change of bar is
 * a change of this file. A caller may pass its own set to read a claim at
 * another bar without touching the default one -- the measurement tool does
 * exactly that, to find the bar a pattern is worth shipping at.
 */
export interface Thresholds {
  extreme: number;
  multipleMin: number;
  volumeRatioMin: number;
  streakMin: number;
}

/** The bars the shipped detector reads every claim against. */
export const DEFAULT_THRESHOLDS: Thresholds = {
  extreme: EXTREME,
  multipleMin: MULTIPLE_MIN,
  volumeRatioMin: VOLUME_RATIO_MIN,
  streakMin: STREAK_MIN,
};

/** The claim one pattern makes about one item's window. */
export interface Claim {
  kind:
    | 'range_low'
    | 'range_high'
    | 'percentile'
    | 'isolated'
    | 'volume'
    | 'new_low'
    | 'new_high'
    | 'streak';
  value: number;
  windowBuckets: number;
  windowDays: number;
}

/** One claim about one item, with the moment it was made and the score it was given. */
export interface Finding {
  itemId: number;
  pattern: PricePattern;
  significance: number;
  claim: Claim;
  foundAt: Date;
  score: number;
}

/** The window a claim is made about: the buckets that were read and the days they cover. */
function windowOf(feature: FeatureRow): { windowBuckets: number; windowDays: number } {
  return { windowBuckets: feature.buckets, windowDays: Math.round(feature.spanDays) };
}

/** A number held between two bounds. */
function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/**
 * How much a claim matters, between 0 and 1.
 *
 * A claim that is not an isolated move is read on the row's robust z-score: a
 * move of four deviations is the top of the scale, and a row without a
 * z-score carries no weight at all.
 */
function zSignificance(robustZ: number | null): number {
  return clamp(Math.abs(robustZ ?? 0) / SIGNIFICANCE_SCALE, 0, 1);
}

/**
 * How much an isolated move matters, between 0 and 1.
 *
 * The move is read on its own multiple: a move of four deviations is the top
 * of the scale.
 */
function multipleSignificance(multiple: number): number {
  return clamp(Math.abs(multiple) / SIGNIFICANCE_SCALE, 0, 1);
}

/**
 * Where the price sits in its own history, or null when it sits nowhere.
 *
 * The bottom of the range is read before the top of it, and both are read
 * before the percentile: one row carries one claim about its history, and it
 * is the first one the rules reach that is made.
 */
function historyClaim(feature: FeatureRow, price: number, thresholds: Thresholds): Claim | null {
  if (feature.rangePos !== null && feature.rangePos <= thresholds.extreme) {
    return { kind: 'range_low', value: price, ...windowOf(feature) };
  }
  if (feature.rangePos !== null && feature.rangePos >= 1 - thresholds.extreme) {
    return { kind: 'range_high', value: price, ...windowOf(feature) };
  }
  if (feature.pctRank !== null && feature.pctRank <= thresholds.extreme) {
    return { kind: 'percentile', value: price, ...windowOf(feature) };
  }
  return null;
}

/**
 * What happened to the price at the end of the window, or null when nothing did.
 *
 * The price at the low or the high of its own window is the event; a run of
 * moves in one direction is the other event. The event that reached the price
 * wins over the run, because the run is the weaker fact about the same window.
 */
function timelineClaim(feature: FeatureRow, price: number, thresholds: Thresholds): Claim | null {
  const { low, high, streak } = feature.events;

  if (low !== null && price === low.value) {
    return { kind: 'new_low', value: price, ...windowOf(feature) };
  }
  if (high !== null && price === high.value) {
    return { kind: 'new_high', value: price, ...windowOf(feature) };
  }
  if (Math.abs(streak) >= thresholds.streakMin) {
    return { kind: 'streak', value: streak, ...windowOf(feature) };
  }
  return null;
}

/**
 * The claims one feature row may make.
 *
 * A row that is too short, too thin or without a price is not read at all: a
 * claim about an item nobody trades in is not a fact. Every other row carries
 * at most one claim per pattern, and the patterns are read in a fixed order:
 * where the price sits in the history, a move of its own, a volume that
 * changed, and what happened at the end of the window.
 */
export function detect(
  feature: FeatureRow,
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): Array<Pick<Finding, 'itemId' | 'pattern' | 'significance' | 'claim'>> {
  if (feature.buckets < MIN_BUCKETS_ANY) return [];
  if (feature.trust < TRUST_MIN) return [];
  if (feature.price === null) return [];

  const price = feature.price;
  const findings: Array<Pick<Finding, 'itemId' | 'pattern' | 'significance' | 'claim'>> = [];

  const history = historyClaim(feature, price, thresholds);
  if (history !== null) {
    findings.push({
      itemId: feature.itemId,
      pattern: 'history_position',
      significance: zSignificance(feature.robustZ),
      claim: history,
    });
  }

  const { multiple, residual } = feature;
  if (multiple !== null && residual !== null && multiple >= thresholds.multipleMin) {
    findings.push({
      itemId: feature.itemId,
      pattern: 'isolated_move',
      significance: multipleSignificance(multiple),
      claim: { kind: 'isolated', value: residual, ...windowOf(feature) },
    });
  }

  const { volumeRatio, ret, unitsPerHour } = feature;
  if (
    volumeRatio !== null &&
    volumeRatio >= thresholds.volumeRatioMin &&
    ret !== null &&
    feature.scale > 0 &&
    Math.abs(ret) >= feature.scale &&
    unitsPerHour !== null
  ) {
    findings.push({
      itemId: feature.itemId,
      pattern: 'volume_regime',
      significance: zSignificance(feature.robustZ),
      claim: { kind: 'volume', value: unitsPerHour, ...windowOf(feature) },
    });
  }

  const timeline = timelineClaim(feature, price, thresholds);
  if (timeline !== null) {
    findings.push({
      itemId: feature.itemId,
      pattern: 'timeline_event',
      significance: zSignificance(feature.robustZ),
      claim: timeline,
    });
  }

  return findings;
}
