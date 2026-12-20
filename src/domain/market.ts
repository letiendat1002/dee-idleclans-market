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

/** One price level of the vendor's offer book: the price and the units offered at it. */
export interface OfferLevel {
  price: number;
  units: number;
}

/** The top price levels of each side of the vendor's offer book. */
export interface OfferBook {
  asks: OfferLevel[];
  bids: OfferLevel[];
}

/** The offer-book slice the depth card reads, with the time it was fetched. */
export interface OfferBookSnapshot {
  book: OfferBook | null;
  fetchedAt: number;
}

/** The combined five-minute cache value for one item. */
export interface ComprehensiveSnapshot {
  schemaVersion: 2;
  averages: PriceAverages | null;
  book: OfferBook | null;
  fetchedAt: number;
}

const MAX_OFFER_LEVELS = 10;

/** Whether a value is a plain record, not null or an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse one side of the offer book.
 *
 * A zero price is the vendor's no-offer sentinel and a zero-unit row carries
 * nothing; both are dropped. Anything else that is not a finite non-negative
 * number rejects the side, so the caller can fail the whole book closed.
 */
function parseOfferSide(raw: unknown): OfferLevel[] | null {
  if (!Array.isArray(raw)) return null;

  const levels: OfferLevel[] = [];
  for (const row of raw) {
    if (!isRecord(row)) return null;
    const price = row.key;
    const units = row.value;
    if (typeof price !== 'number' || !Number.isFinite(price)) return null;
    if (typeof units !== 'number' || !Number.isFinite(units)) return null;
    if (price < 0 || units < 0) return null;
    if (price === 0 || units === 0) continue;
    levels.push({ price, units });
  }
  return levels;
}

/**
 * Parse the top ten sell-price and buy-order levels from a comprehensive payload.
 *
 * Both sides must be valid arrays of finite, non-negative `{key, value}` rows;
 * a missing or malformed side returns null for the whole book (fail closed).
 * The result is sorted best price first and capped at ten levels per side.
 */
export function parseOfferBook(payload: unknown): OfferBook | null {
  if (!isRecord(payload)) return null;

  const asks = parseOfferSide(payload.lowestSellPricesWithVolume);
  if (asks === null) return null;
  const bids = parseOfferSide(payload.highestBuyPricesWithVolume);
  if (bids === null) return null;

  asks.sort((a, b) => a.price - b.price);
  bids.sort((a, b) => b.price - a.price);
  return {
    asks: asks.slice(0, MAX_OFFER_LEVELS),
    bids: bids.slice(0, MAX_OFFER_LEVELS),
  };
}
