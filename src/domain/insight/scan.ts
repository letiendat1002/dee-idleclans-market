/**
 * The claims one day's features make.
 *
 * A feature row says what an item's history looks like; this module turns those
 * rows into the claims a card may make and gives every claim the score the
 * picker ranks by. It is pure: no clock, no database, no network. The rows it
 * reads are the ones the feature build stored or the ones a caller built in
 * memory -- the claims are the same either way.
 */
import type { Period } from '../market.js';
import type { FeatureRow } from './features.js';
import { detect, type Finding, type PricePattern } from './patterns.js';
import { score } from './select.js';
import type { InsightSubject } from './types.js';

/**
 * The window a card may claim about.
 *
 * The daily window is the one that carries claims: `InsightStore.featuresFor`
 * and `hasFeatureDay` read `period = ANY($2::text[])` with this list, so a `1y`
 * row is never read, whatever it holds. The feature build reads the same list,
 * so it builds exactly the windows a claim may read.
 */
export const PERIODS: Period[] = ['30d'];

/**
 * The patterns the measurement supports, and only those.
 *
 * `verdict()` in `measure.ts` holds each pattern to the floors, but it judges a
 * 30-day replay, not a live reading, so the answer is written here with the
 * numbers behind it (`docs/MARKET-INSIGHTS.md`, 2026-11-30): `history_position`
 * passes (lift 4.48x, held@3 63%) and `timeline_event` passes (5.45x, 58%),
 * while `isolated_move` passes on the per-day fluctuation (reversion@3 0.88
 * on 20 firings, rerun 2026-12-12) and
 * `volume_regime` is unmeasured on 3 firings. A pattern joins this set only on a
 * measured pass, and the test beside this file fails if the set and the
 * measurement disagree.
 */
export const POSTABLE_PATTERNS: ReadonlySet<PricePattern> = new Set<PricePattern>([
  'history_position',
  'isolated_move',
  'timeline_event',
]);

/** One item's features, with the name the card prints. */
export interface ScannedItem {
  feature: FeatureRow;
  name: string;
}

/** A claim, with the numbers the renderer prints about the item it is about. */
export interface ScannedFinding extends Finding {
  subject: InsightSubject;
}

/**
 * The last UTC day that has finished.
 *
 * Today is never complete, so the newest day whose numbers are all in is
 * yesterday. A card may only claim about that day: a day still running would
 * let a price move look like a fact.
 */
export function lastCompletedDay(now: Date): Date {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - 1);
  return day;
}

/**
 * The share of the scanned items that trade less than this one.
 *
 * A heavily traded item is the one a reader cares about, so the weight of a
 * claim grows with the volume behind it. An item without a rate cannot be
 * ranked against the others and carries no weight at all.
 */
function volumePercentile(items: ScannedItem[], item: ScannedItem): number {
  const rate = item.feature.unitsPerHour;
  if (rate === null) return 0;

  let ranked = 0;
  let below = 0;
  for (const other of items) {
    const otherRate = other.feature.unitsPerHour;
    if (otherRate === null) continue;
    ranked += 1;
    if (otherRate <= rate) below += 1;
  }

  return ranked === 0 ? 0 : below / ranked;
}

/** The numbers the renderer prints about the item a claim is about. */
function subjectOf(item: ScannedItem): InsightSubject {
  const feature = item.feature;
  return {
    name: item.name,
    period: feature.period,
    windowDays: Math.round(feature.spanDays),
    price: feature.price,
    ret: feature.ret,
    multiple: feature.multiple,
    unitsPerHour: feature.unitsPerHour,
    rangePos: feature.rangePos,
    pctRank: feature.pctRank,
  };
}

/**
 * The claims the scanned features make, with the score the picker ranks by.
 *
 * Every row is read on its own: a row that carries no claim contributes
 * nothing, and a row that carries several contributes each of them. The score
 * weighs the significance of the claim against the volume of the item. The
 * dampening of the picker stays out: the queue holds one finding per item and
 * pattern, so a claim cannot fire often enough for it to bite.
 */
export function findingsOf(items: ScannedItem[]): ScannedFinding[] {
  const findings: ScannedFinding[] = [];

  for (const item of items) {
    const percentile = volumePercentile(items, item);
    const subject = subjectOf(item);

    for (const detection of detect(item.feature)) {
      if (!POSTABLE_PATTERNS.has(detection.pattern)) continue;
      findings.push({
        itemId: detection.itemId,
        pattern: detection.pattern,
        significance: detection.significance,
        claim: detection.claim,
        foundAt: item.feature.asOf,
        score: score({
          significance: detection.significance,
          volumePercentile: percentile,
          firingsPerDay: 0,
        }),
        subject,
      });
    }
  }

  return findings;
}
