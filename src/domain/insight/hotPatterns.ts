/**
 * The hot patterns: what the last fifteen minutes of sell prices may claim.
 *
 * A hot pattern is a rule over one item's trailing sell-price behaviour and,
 * for a move, over every item's move in the same window. Two lenses must agree
 * before a move is claimed: the move is unusual for this item (robust z
 * against its own trailing 15-minute returns) and unusual against the items
 * moving right now (robust z against the cross-section of movers). A
 * market-wide move passes the first lens and fails the second, so it claims
 * nothing. The cross-section reads movers only: most items do not change
 * their sell price in a given quarter hour, and a scale built over those
 * zeros is zero, which would silence every claim.
 *
 * The module is pure: no clock, no database, no network. Significance is
 * filled here because the hot tier has no feature row to carry it; the score
 * belongs to the picker that ranks the findings.
 */
import { mad, median } from './stats.js';
import { SIGNIFICANCE_SCALE } from './patterns.js';

/** The factor that turns a median absolute deviation into a standard deviation. */
const MAD_TO_SIGMA = 1.4826;

/** The patterns a hot stat may claim. */
export type HotPattern = 'sell_move';

/** One item's trailing sell-price statistics, as the repository aggregate reads them. */
export interface HotMoveStat {
  itemId: number;
  /** The newest bucket's sell price. */
  lastAsk: number;
  /** The previous bucket's sell price, or null when the item has one bucket. */
  prevAsk: number | null;
  /** When the newest bucket closed. */
  lastAt: Date;
  /** The newest bucket's return against the previous bucket, or null. */
  lastRet: number | null;
  /** How many trailing returns the baseline statistics were read from. */
  samples: number;
  /** The median trailing return. */
  medianRet: number;
  /** The median absolute deviation of the trailing returns. */
  madRet: number;
}

/** The bars a hot claim is read against. Chosen by the backtest sweep, not by argument. */
export interface HotThresholds {
  /** The own-history robust z a move must reach. */
  moveZMin: number;
  /** The cross-sectional robust z a move must also reach. */
  crossZMin: number;
  /** The fewest trailing returns a baseline may be read from. */
  minSamples: number;
}

/** The bars the shipped detector reads every hot claim against. */
export const DEFAULT_HOT_THRESHOLDS: HotThresholds = {
  moveZMin: 4,
  crossZMin: 3,
  minSamples: 20,
};

/** What the hot pattern claims about one item: the move, in both lenses. */
export interface HotClaim {
  kind: 'sell_move';
  ret: number;
  robustZ: number;
  crossZ: number;
}

/** One hot claim about one item, with the moment it was made and its significance. */
export interface HotFinding {
  itemId: number;
  pattern: HotPattern;
  significance: number;
  claim: HotClaim;
  foundAt: Date;
  lastAsk: number;
}

/** A number held between zero and one. */
function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * The moves that are unusual twice over: for the item and against the market.
 *
 * A stat with no return, too few baseline returns, or a flat baseline (zero
 * MAD, where any move divides by nothing) claims nothing. The two z-scores
 * must also point the same way: a price falling against its own habit while
 * rising against a falling market is two different facts, not one claim.
 */
export function detectHotMoves(
  stats: HotMoveStat[],
  thresholds: HotThresholds = DEFAULT_HOT_THRESHOLDS,
): HotFinding[] {
  const moverRets = stats
    .map((stat) => stat.lastRet)
    .filter((ret): ret is number => ret !== null && ret !== 0);
  if (moverRets.length < 10) return [];

  const crossMedian = median(moverRets);
  const crossScale = MAD_TO_SIGMA * mad(moverRets);
  if (crossScale <= 0) return [];

  const findings: HotFinding[] = [];
  for (const stat of stats) {
    if (stat.lastRet === null || stat.samples < thresholds.minSamples) continue;
    if (stat.madRet <= 0) continue;

    const scale = MAD_TO_SIGMA * stat.madRet;
    const robustZ = (stat.lastRet - stat.medianRet) / scale;
    if (Math.abs(robustZ) < thresholds.moveZMin) continue;

    const crossZ = (stat.lastRet - crossMedian) / crossScale;
    if (Math.abs(crossZ) < thresholds.crossZMin) continue;
    if (Math.sign(robustZ) !== Math.sign(crossZ)) continue;

    findings.push({
      itemId: stat.itemId,
      pattern: 'sell_move',
      significance: clamp01(Math.abs(robustZ) / SIGNIFICANCE_SCALE),
      claim: { kind: 'sell_move', ret: stat.lastRet, robustZ, crossZ },
      foundAt: stat.lastAt,
      lastAsk: stat.lastAsk,
    });
  }
  return findings;
}
