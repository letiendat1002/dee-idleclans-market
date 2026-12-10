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
