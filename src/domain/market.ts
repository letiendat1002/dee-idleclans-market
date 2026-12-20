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

/** The largest timestamp a JavaScript Date can represent, in milliseconds. */
const MAX_DATE_MS = 8_640_000_000_000_000;

/** Whether a value is a plain record, not null or an array. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse one side of the offer book.
 *
 * A zero price is the vendor's no-offer sentinel and a zero-unit row carries
 * nothing; both are dropped. A fractional or unsafe number, or a duplicate
 * price within one side, rejects the side so the caller can fail closed.
 */
function parseOfferSide(raw: unknown): OfferLevel[] | null {
  if (!Array.isArray(raw)) return null;

  const levels: OfferLevel[] = [];
  const prices = new Set<number>();
  for (const row of raw) {
    if (!isRecord(row)) return null;
    const price = row.key;
    const units = row.value;
    if (typeof price !== 'number' || !Number.isSafeInteger(price) || price < 0) return null;
    if (typeof units !== 'number' || !Number.isSafeInteger(units) || units < 0) return null;
    if (price === 0 || units === 0) continue;
    if (prices.has(price)) return null;
    prices.add(price);
    levels.push({ price, units });
  }
  return levels;
}

/** Whether a side's cumulative units stay safe enough to print. */
function hasSafeCumulative(levels: OfferLevel[]): boolean {
  let total = 0;
  for (const level of levels) {
    total += level.units;
    if (!Number.isSafeInteger(total)) return false;
  }
  return true;
}

/**
 * Parse the top ten sell-price and buy-order levels from a comprehensive payload.
 *
 * Both sides must be valid arrays of `{key, value}` rows with safe integer
 * prices and units, unique prices and a safe cumulative unit total; a missing
 * or malformed side returns null for the whole book (fail closed). The result
 * is sorted best price first and capped at ten levels per side.
 */
export function parseOfferBook(payload: unknown): OfferBook | null {
  if (!isRecord(payload)) return null;

  const asks = parseOfferSide(payload.lowestSellPricesWithVolume);
  if (asks === null) return null;
  const bids = parseOfferSide(payload.highestBuyPricesWithVolume);
  if (bids === null) return null;

  asks.sort((a, b) => a.price - b.price);
  bids.sort((a, b) => b.price - a.price);
  const topAsks = asks.slice(0, MAX_OFFER_LEVELS);
  const topBids = bids.slice(0, MAX_OFFER_LEVELS);
  if (!hasSafeCumulative(topAsks) || !hasSafeCumulative(topBids)) return null;
  return { asks: topAsks, bids: topBids };
}

/** Whether a cached value carries the four trade-average fields with valid numbers. */
function isPriceAverages(value: unknown): value is PriceAverages {
  if (!isRecord(value)) return false;
  return (['avg1d', 'avg7d', 'avg30d', 'tradeVolume1d'] as const).every((field) => {
    const fieldValue = value[field];
    return (
      fieldValue === null ||
      (typeof fieldValue === 'number' && Number.isFinite(fieldValue) && fieldValue >= 0)
    );
  });
}

/** Compare a parsed side with the cached level list it was built from. */
function cachedLevelsMatch(parsed: OfferLevel[], raw: unknown[]): boolean {
  return (
    parsed.length === raw.length &&
    parsed.every((level, index) => {
      const row = raw[index];
      return isRecord(row) && row.price === level.price && row.units === level.units;
    })
  );
}

/** Whether a cached offer book has sorted, unique, safe levels within the cap. */
function isCachedOfferBook(value: unknown): value is OfferBook {
  if (!isRecord(value)) return false;
  const asks = value.asks;
  const bids = value.bids;
  if (!Array.isArray(asks) || !Array.isArray(bids)) return false;
  if (asks.length > MAX_OFFER_LEVELS || bids.length > MAX_OFFER_LEVELS) return false;
  const toRows = (levels: unknown[]): unknown[] =>
    levels.map((level) => (isRecord(level) ? { key: level.price, value: level.units } : level));
  const parsed = parseOfferBook({
    lowestSellPricesWithVolume: toRows(asks),
    highestBuyPricesWithVolume: toRows(bids),
  });
  if (parsed === null) return false;
  return cachedLevelsMatch(parsed.asks, asks) && cachedLevelsMatch(parsed.bids, bids);
}

/** Whether a stored value is a schema-v2 comprehensive snapshot with valid parts. */
export function isComprehensiveSnapshot(value: unknown): value is ComprehensiveSnapshot {
  if (!isRecord(value) || value.schemaVersion !== 2) return false;
  const fetchedAt = value.fetchedAt;
  if (
    typeof fetchedAt !== 'number' ||
    !Number.isSafeInteger(fetchedAt) ||
    fetchedAt <= 0 ||
    fetchedAt > MAX_DATE_MS
  ) {
    return false;
  }
  const averages = value.averages;
  if (averages !== null && !isPriceAverages(averages)) return false;
  const book = value.book;
  if (book !== null && !isCachedOfferBook(book)) return false;
  return true;
}
