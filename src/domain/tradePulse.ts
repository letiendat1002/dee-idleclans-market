/**
 * M03 trade pulse — the trade-only fact shapes parsed from the vendor summary.
 *
 * Only three trade fields are read from `prices/summary`: tradeVolume,
 * lastTradeTimestamp and maxTradePrice. Its bucket arrays and averages remain
 * excluded, and the values here never represent listed depth.
 */

/** The schema version of a cached trade-pulse snapshot. */
export const TRADE_PULSE_SCHEMA_VERSION = 1;

/** How many items each list shows, matching the game's market page. */
export const TRADE_PULSE_TOP = 5;

/** One item's trade facts for the selected window. */
export interface TradePulseItem {
  itemId: number;
  tradeVolume: number;
  maxTradePrice: number;
}

/** The parsed facts from one `prices/summary` response. */
export interface TradePulseSummary {
  mostTraded: TradePulseItem[];
  highestPriced: TradePulseItem[];
  itemsTraded: number;
  totalUnits: number;
  latestTradeAt: number | null;
}

/** The cached summary with its schema version and local fetch time. */
export interface TradePulseSnapshot extends TradePulseSummary {
  schemaVersion: typeof TRADE_PULSE_SCHEMA_VERSION;
  fetchedAt: number;
}

const MAX_DATE_MS = 8_640_000_000_000_000;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

/** Parse a valid UTC timestamp from the vendor into epoch milliseconds. */
function parseTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = ISO_UTC.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction] = match;
  const at = Date.parse(value);
  if (!Number.isFinite(at) || at <= 0 || at > MAX_DATE_MS) return null;
  const date = new Date(at);
  const millis = Number((fraction ?? '').padEnd(3, '0'));
  return date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day) &&
    date.getUTCHours() === Number(hour) &&
    date.getUTCMinutes() === Number(minute) &&
    date.getUTCSeconds() === Number(second) &&
    date.getUTCMilliseconds() === millis
    ? at
    : null;
}

/** Whether an array is sorted by the given descending value then ascending item id. */
function isRanked(value: unknown[], field: 'tradeVolume' | 'maxTradePrice'): boolean {
  for (let index = 1; index < value.length; index += 1) {
    const previous = value[index - 1] as Record<string, unknown>;
    const current = value[index] as Record<string, unknown>;
    const previousValue = previous[field] as number;
    const currentValue = current[field] as number;
    if (
      previousValue < currentValue ||
      (previousValue === currentValue && (previous.itemId as number) > (current.itemId as number))
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Parse the vendor trade summary into trade-only facts.
 *
 * Every present item must carry all three observed fields, so a missing
 * `tradeVolume` cannot silently undercount the market total. Extra fields and
 * bucket arrays are ignored. An empty object is a valid empty summary.
 */
export function parseTradePulseSummary(payload: unknown): TradePulseSummary | null {
  if (!isPlainRecord(payload)) return null;

  const items: TradePulseItem[] = [];
  const seen = new Set<number>();
  let itemsTraded = 0;
  let totalUnits = 0;
  let latestTradeAt: number | null = null;

  for (const raw of Object.values(payload)) {
    if (!isPlainRecord(raw)) return null;
    const itemId = raw.itemId;
    const tradeVolume = raw.tradeVolume;
    const maxTradePrice = raw.maxTradePrice;
    const lastTradeAt = parseTimestamp(raw.lastTradeTimestamp);
    if (
      !isNonNegativeSafeInteger(itemId) ||
      !isNonNegativeSafeInteger(tradeVolume) ||
      !isNonNegativeSafeInteger(maxTradePrice) ||
      lastTradeAt === null ||
      seen.has(itemId)
    ) {
      return null;
    }
    if (!Number.isSafeInteger(totalUnits + tradeVolume)) return null;

    seen.add(itemId);
    totalUnits += tradeVolume;
    if (tradeVolume > 0) {
      itemsTraded += 1;
      if (latestTradeAt === null || lastTradeAt > latestTradeAt) latestTradeAt = lastTradeAt;
    }
    items.push({ itemId, tradeVolume, maxTradePrice });
  }

  const mostTraded = [...items]
    .filter((item) => item.tradeVolume > 0)
    .sort((a, b) => b.tradeVolume - a.tradeVolume || a.itemId - b.itemId)
    .slice(0, TRADE_PULSE_TOP);
  const highestPriced = [...items]
    .filter((item) => item.tradeVolume > 0 && item.maxTradePrice > 0)
    .sort((a, b) => b.maxTradePrice - a.maxTradePrice || a.itemId - b.itemId)
    .slice(0, TRADE_PULSE_TOP);

  return { mostTraded, highestPriced, itemsTraded, totalUnits, latestTradeAt };
}

function isValidItemList(value: unknown, field: 'tradeVolume' | 'maxTradePrice'): boolean {
  if (!Array.isArray(value) || value.length > TRADE_PULSE_TOP) return false;
  const seen = new Set<number>();
  for (const raw of value) {
    if (!isPlainRecord(raw)) return false;
    if (
      !isNonNegativeSafeInteger(raw.itemId) ||
      !isNonNegativeSafeInteger(raw.tradeVolume) ||
      !isNonNegativeSafeInteger(raw.maxTradePrice) ||
      raw.tradeVolume === 0 ||
      (field === 'maxTradePrice' && raw.maxTradePrice === 0) ||
      seen.has(raw.itemId)
    ) {
      return false;
    }
    seen.add(raw.itemId);
  }
  return isRanked(value, field);
}

/** Whether a numeric epoch timestamp is inside the JS Date range. */
function isTimestampMs(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_DATE_MS
  );
}

/** Whether a cached value is a valid schema-v1 trade-pulse snapshot. */
export function isTradePulseSnapshot(value: unknown): value is TradePulseSnapshot {
  if (!isPlainRecord(value) || value.schemaVersion !== TRADE_PULSE_SCHEMA_VERSION) return false;
  if (
    !isTimestampMs(value.fetchedAt) ||
    !Number.isSafeInteger(value.itemsTraded) ||
    (value.itemsTraded as number) < 0 ||
    !isNonNegativeSafeInteger(value.totalUnits) ||
    !isValidItemList(value.mostTraded, 'tradeVolume') ||
    !isValidItemList(value.highestPriced, 'maxTradePrice')
  ) {
    return false;
  }

  const itemsTraded = value.itemsTraded as number;
  const totalUnits = value.totalUnits as number;
  const latestTradeAt = value.latestTradeAt;
  const mostTraded = value.mostTraded as TradePulseItem[];
  const highestPriced = value.highestPriced as TradePulseItem[];

  if (itemsTraded === 0) {
    return (
      totalUnits === 0 &&
      mostTraded.length === 0 &&
      highestPriced.length === 0 &&
      latestTradeAt === null
    );
  }
  if (!isTimestampMs(latestTradeAt)) return false;
  const topCount = Math.min(itemsTraded, TRADE_PULSE_TOP);
  if (mostTraded.length !== topCount) return false;
  if (highestPriced.length > itemsTraded) return false;
  if (itemsTraded > totalUnits) return false;
  const rankedIds = new Set<number>();
  for (const entry of [...mostTraded, ...highestPriced]) rankedIds.add(entry.itemId);
  if (rankedIds.size > itemsTraded) return false;

  const byId = new Map(mostTraded.map((item) => [item.itemId, item]));
  const highestIds = new Set(highestPriced.map((item) => item.itemId));
  const lastHighest = highestPriced[highestPriced.length - 1];
  for (const item of mostTraded) {
    if (item.maxTradePrice <= 0 || highestIds.has(item.itemId)) continue;
    if (
      !lastHighest ||
      highestPriced.length < TRADE_PULSE_TOP ||
      item.maxTradePrice > lastHighest.maxTradePrice ||
      (item.maxTradePrice === lastHighest.maxTradePrice && item.itemId < lastHighest.itemId)
    ) {
      return false;
    }
  }
  for (const item of highestPriced) {
    if (item.tradeVolume > totalUnits) return false;
    const inTop = byId.get(item.itemId);
    if (
      inTop &&
      (inTop.tradeVolume !== item.tradeVolume || inTop.maxTradePrice !== item.maxTradePrice)
    ) {
      return false;
    }
  }

  let rankedUnits = 0;
  for (const item of mostTraded) {
    if (!Number.isSafeInteger(rankedUnits + item.tradeVolume)) return false;
    rankedUnits += item.tradeVolume;
  }
  if (rankedUnits > totalUnits) return false;

  const unrankedItems = itemsTraded - mostTraded.length;
  if (unrankedItems === 0) {
    if (highestPriced.some((item) => !byId.has(item.itemId))) return false;
    return rankedUnits === totalUnits;
  }

  const lastTop = mostTraded[mostTraded.length - 1];
  if (!lastTop) return false;
  const knownUnranked = highestPriced.filter((item) => !byId.has(item.itemId));
  if (knownUnranked.length > unrankedItems) return false;
  let knownUnrankedUnits = 0;
  for (const item of knownUnranked) {
    if (
      item.tradeVolume > lastTop.tradeVolume ||
      (item.tradeVolume === lastTop.tradeVolume && item.itemId < lastTop.itemId)
    ) {
      return false;
    }
    if (!Number.isSafeInteger(knownUnrankedUnits + item.tradeVolume)) return false;
    knownUnrankedUnits += item.tradeVolume;
  }
  const unknownUnranked = unrankedItems - knownUnranked.length;
  const residual = totalUnits - rankedUnits;
  const minimumResidual = BigInt(knownUnrankedUnits) + BigInt(unknownUnranked);
  const maximumResidual =
    BigInt(knownUnrankedUnits) + BigInt(unknownUnranked) * BigInt(lastTop.tradeVolume);
  return BigInt(residual) >= minimumResidual && BigInt(residual) <= maximumResidual;
}
