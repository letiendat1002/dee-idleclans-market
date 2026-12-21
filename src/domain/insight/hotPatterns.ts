/**
 * The hot patterns: what the last fifteen minutes of sell prices may claim.
 *
 * A hot pattern is a rule over one item's trailing sell-price behaviour and,
 * for a move, over every item's move in the same window. Two lenses must agree
 * before a move is claimed: the move is unusual for this item (robust z
 * against its own trailing bucket returns) and unusual against the items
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
  /** Half the interquartile range of the trailing returns; the detector scale is 1.4826 × this. */
  scaleHalf: number;
}

/** The bars a hot claim is read against. Chosen by the 21-day IQR sweep, not by argument. */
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
  moveZMin: 8,
  crossZMin: 5,
  minSamples: 20,
};

/**
 * The width of the bucket a hot move is read on, in minutes. The producer
 * passes it to the statistics query and onto the card's subject, so the
 * bucket is defined once here and printed from the data, never re-typed.
 */
export const HOT_BUCKET_MINUTES = 15;

/**
 * The smallest absolute return a hot move must carry, as a fraction of the
 * previous bucket's ask (3%). Moves below it are noise even when statistically
 * unusual, so the detector never claims them.
 */
export const HOT_MIN_MOVE = 0.03;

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

/** How the movers of one scan were disposed of, guard by guard. */
export interface HotDiagnostics {
  /** Items whose newest return is neither missing nor zero. */
  movers: number;
  /** No cross-section scale could be read, so no mover was judged at all. */
  crossSectionUnreadable: boolean;
  /** Movers dropped for too few trailing returns. */
  thinBaseline: number;
  /** Movers dropped for a flat own baseline (zero IQR). */
  flatBaseline: number;
  /** Movers dropped by the own-history bar. */
  moveZFail: number;
  /** Movers dropped for a return below {@link HOT_MIN_MOVE} in absolute size. */
  moveFloorFail: number;
  /** Movers dropped by the cross-sectional bar. */
  crossZFail: number;
  /** Movers dropped because the two lenses pointed opposite ways. */
  signMismatch: number;
}

/** One scan's findings beside the counts that explain an empty one. */
export interface HotEvaluation {
  findings: HotFinding[];
  diagnostics: HotDiagnostics;
}

/**
 * The moves that are unusual twice over: for the item and against the market.
 *
 * A stat with no return, too few baseline returns, or a flat baseline (zero
 * IQR, where any move divides by nothing) claims nothing. The two z-scores
 * must also point the same way: a price falling against its own habit while
 * rising against a falling market is two different facts, not one claim.
 */
export function evaluateHotMoves(
  stats: HotMoveStat[],
  thresholds: HotThresholds = DEFAULT_HOT_THRESHOLDS,
): HotEvaluation {
  const diagnostics: HotDiagnostics = {
    movers: 0,
    crossSectionUnreadable: false,
    thinBaseline: 0,
    flatBaseline: 0,
    moveZFail: 0,
    moveFloorFail: 0,
    crossZFail: 0,
    signMismatch: 0,
  };
  const moverRets = stats
    .map((stat) => stat.lastRet)
    .filter((ret): ret is number => ret !== null && ret !== 0);
  diagnostics.movers = moverRets.length;
  if (moverRets.length < 10) {
    diagnostics.crossSectionUnreadable = true;
    return { findings: [], diagnostics };
  }

  const crossMedian = median(moverRets);
  const crossScale = MAD_TO_SIGMA * mad(moverRets);
  if (crossScale <= 0) {
    diagnostics.crossSectionUnreadable = true;
    return { findings: [], diagnostics };
  }

  const findings: HotFinding[] = [];
  for (const stat of stats) {
    if (stat.lastRet === null || stat.lastRet === 0) continue;
    if (stat.samples < thresholds.minSamples) {
      diagnostics.thinBaseline += 1;
      continue;
    }
    if (stat.scaleHalf <= 0) {
      diagnostics.flatBaseline += 1;
      continue;
    }

    const scale = MAD_TO_SIGMA * stat.scaleHalf;
    const robustZ = (stat.lastRet - stat.medianRet) / scale;
    if (Math.abs(robustZ) < thresholds.moveZMin) {
      diagnostics.moveZFail += 1;
      continue;
    }

    const crossZ = (stat.lastRet - crossMedian) / crossScale;
    if (Math.abs(crossZ) < thresholds.crossZMin) {
      diagnostics.crossZFail += 1;
      continue;
    }
    if (Math.sign(robustZ) !== Math.sign(crossZ)) {
      diagnostics.signMismatch += 1;
      continue;
    }
    if (Math.abs(stat.lastRet) < HOT_MIN_MOVE) {
      diagnostics.moveFloorFail += 1;
      continue;
    }

    findings.push({
      itemId: stat.itemId,
      pattern: 'sell_move',
      significance: clamp01(Math.abs(robustZ) / SIGNIFICANCE_SCALE),
      claim: { kind: 'sell_move', ret: stat.lastRet, robustZ, crossZ },
      foundAt: stat.lastAt,
      lastAsk: stat.lastAsk,
    });
  }
  return { findings, diagnostics };
}

/** The claims of one scan; see {@link evaluateHotMoves} for the counts behind them. */
export function detectHotMoves(
  stats: HotMoveStat[],
  thresholds: HotThresholds = DEFAULT_HOT_THRESHOLDS,
): HotFinding[] {
  return evaluateHotMoves(stats, thresholds).findings;
}
