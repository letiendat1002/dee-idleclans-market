/**
 * The shapes a market fact takes, shared by the domain and the layer above it.
 *
 * Both are plain values: no clock, no database, no network.
 */

/** The windows the vendor serves. */
export type Period = '1d' | '7d' | '30d' | '1y';

/** One bucket of trade history for one item and period. */
export interface TradeBucket {
  itemId: number;
  period: Period;
  bucketAt: Date;
  avg: number | null;
  low: number | null;
  high: number | null;
  units: number | null;
  source: 'vendor' | 'derived';
}

/** The game's own trade-price averages for one item, over its own windows. */
export interface PriceAverages {
  avg1d: number | null;
  avg7d: number | null;
  avg30d: number | null;
  tradeVolume1d: number | null;
}
