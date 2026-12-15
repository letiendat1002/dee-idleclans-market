import type { Period } from '../market.js';

/**
 * What the renderer may print about the item a finding is about.
 *
 * `rangePos` and `pctRank` are optional because a caller that only has the
 * fields the plan lists can still render every line; without them the range
 * and percentile shares are left out rather than invented.
 */
export interface InsightSubject {
  name: string;
  period: Period;
  windowDays: number;
  price: number | null;
  ret: number | null;
  multiple: number | null;
  unitsPerHour: number | null;
  /** Where the price sits in its own window, 0 at the low and 1 at the high. */
  rangePos?: number | null;
  /** Share of the window at or below the price. */
  pctRank?: number | null;
}

/**
 * What the renderer may print about the item a hot finding is about: the
 * newest sell price and its move, beside the daily trade-average context
 * when a feature row exists for the item.
 */
export interface HotSubject {
  name: string;
  /** When the newest bucket closed; the card title prints its clock time. */
  foundAt: Date;
  /** The newest sell price, in whole gold. */
  price: number;
  /** The newest bucket's sell-price return. */
  ret: number;
  /** The move against the item's own trailing returns, in robust z. */
  robustZ: number;
  /** The width of the bucket the move was read on, in minutes. */
  windowMinutes: number;
  /** The daily trade-average context, or null when no feature row exists. */
  context: { tradeAvg: number; rangePos: number | null; windowDays: number } | null;
}
