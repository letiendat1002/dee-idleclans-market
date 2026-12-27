/**
 * X01 — the public archive data shape.
 *
 * The archive is a static public read of daily sell-price closes. It never
 * reads bid/open/low/high history, never fills a missing day and never turns a
 * zero (no offer) into a price. The latest snapshot is a separate, labelled
 * fact with its own capture time.
 */
export const PUBLIC_ARCHIVE_WINDOW_DAYS = 45;

export const PUBLIC_ARCHIVE_SOURCE = 'Idle Clans public market API';

const DAY_MS = 86_400_000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** One row of `price_daily` reduced to the daily sell-price close. */
export interface PublicArchivePriceRow {
  itemId: number;
  /** Catalogue name, or null when the item row is missing. */
  name: string | null;
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  /** Last observed sell price; `null` or `0` means no offer. */
  close: number | null;
}

/** The latest raw snapshot for one item, kept apart from the daily history. */
export interface PublicArchiveSnapshotRow {
  itemId: number;
  capturedAt: Date | string;
  ask: number | null;
  bid: number | null;
  askVolume: number | null;
  bidVolume: number | null;
}

/** One stored `market_index_daily` row: a daily median return, not an index level. */
export interface PublicArchiveIndexRow {
  day: string;
  dailyMedianReturn: number;
  contributors: number;
  methodVersion: string;
}

/** Everything the export reads; no other fields enter the public JSON. */
export interface PublicArchiveInput {
  generatedAt: Date;
  prices: PublicArchivePriceRow[];
  snapshots: PublicArchiveSnapshotRow[];
  index: PublicArchiveIndexRow[];
}

/** The archive's UTC window: 45 completed days ending the day before generation. */
export interface PublicArchiveWindow {
  start: string;
  end: string;
  days: number;
}

export interface PublicArchiveDay {
  day: string;
  close: number;
}

export interface PublicArchiveSnapshot {
  snapshotAt: string;
  sellPrice: number | null;
  sellUnits: number | null;
  buyOrder: number | null;
  buyUnits: number | null;
}

export interface PublicArchiveItem {
  id: number;
  name: string;
  days: PublicArchiveDay[];
  storedDays: number;
  latest: PublicArchiveSnapshot | null;
}

export interface PublicArchivePulseDay {
  day: string;
  dailyMedianReturn: number;
  contributors: number;
  methodVersion: string;
}

export interface PublicArchive {
  generatedAt: string;
  source: typeof PUBLIC_ARCHIVE_SOURCE;
  window: PublicArchiveWindow;
  items: PublicArchiveItem[];
  marketPulse: PublicArchivePulseDay[];
}

function startOfUtcDay(value: Date): number {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error('generatedAt must be a valid Date');
  }
  return Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Parse a strict UTC day; a value that normalises to another day is rejected. */
function dayMs(day: string): number {
  if (!DAY_PATTERN.test(day)) throw new Error(`Invalid UTC day: ${day}`);
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms) || isoDay(ms) !== day) throw new Error(`Invalid UTC day: ${day}`);
  return ms;
}

/** The 45 completed UTC days the archive window covers for one generation. */
export function archiveWindow(generatedAt: Date): PublicArchiveWindow {
  const end = startOfUtcDay(generatedAt) - DAY_MS;
  const start = end - (PUBLIC_ARCHIVE_WINDOW_DAYS - 1) * DAY_MS;
  return { start: isoDay(start), end: isoDay(end), days: PUBLIC_ARCHIVE_WINDOW_DAYS };
}

function itemId(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid item id');
  return value;
}

function closeValue(value: number | null): number | null {
  if (value === null || value === 0) return null;
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid sell-price close');
  return value;
}

function nonzeroNumber(value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isFinite(value) || value < 0) throw new Error('Invalid snapshot value');
  return value > 0 ? value : null;
}

function optionalCount(value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isFinite(value) || value < 0) throw new Error('Invalid snapshot units');
  return value;
}

function snapshotAt(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid snapshot capture time');
  return date;
}

function displayName(name: string | null): string {
  const trimmed = name?.trim();
  return trimmed ? trimmed : 'Unknown item';
}

function compareNames(a: PublicArchiveItem, b: PublicArchiveItem): number {
  return a.name.localeCompare(b.name, 'en') || a.id - b.id;
}

/**
 * Shape the public archive from approved price-history rows.
 *
 * Only stored sell-price closes inside the 45-day window make an item eligible.
 * A missing day stays a gap, a zero or null close is no offer, and the latest
 * snapshot never becomes the last point of the daily line.
 */
export function buildPublicArchive(input: PublicArchiveInput): PublicArchive {
  const window = archiveWindow(input.generatedAt);
  const startMs = dayMs(window.start);
  const endMs = dayMs(window.end);

  const groups = new Map<number, { name: string; days: Map<string, number> }>();
  for (const row of input.prices) {
    const id = itemId(row.itemId);
    const price = closeValue(row.close);
    const at = dayMs(row.day);
    if (price === null) continue;
    if (at < startMs || at > endMs) continue;
    const existing = groups.get(id);
    const name = displayName(row.name);
    if (existing === undefined) {
      groups.set(id, { name, days: new Map([[row.day, price]]) });
      continue;
    }
    if (existing.name === 'Unknown item' && name !== 'Unknown item') existing.name = name;
    if (existing.days.has(row.day))
      throw new Error(`Duplicate daily close for item ${id} on ${row.day}`);
    existing.days.set(row.day, price);
  }

  const latestById = new Map<number, { at: Date; row: PublicArchiveSnapshotRow }>();
  for (const row of input.snapshots) {
    const id = itemId(row.itemId);
    const at = snapshotAt(row.capturedAt);
    const current = latestById.get(id);
    if (current === undefined || at.getTime() > current.at.getTime()) {
      latestById.set(id, { at, row });
    }
  }

  const items: PublicArchiveItem[] = [...groups.entries()]
    .map(([id, group]) => {
      const days = [...group.days.entries()]
        .map(([day, close]) => ({ day, close }))
        .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
      const snap = latestById.get(id);
      return {
        id,
        name: group.name,
        days,
        storedDays: days.length,
        latest:
          snap === undefined
            ? null
            : {
                snapshotAt: snap.at.toISOString(),
                sellPrice: nonzeroNumber(snap.row.ask),
                sellUnits: optionalCount(snap.row.askVolume),
                buyOrder: nonzeroNumber(snap.row.bid),
                buyUnits: optionalCount(snap.row.bidVolume),
              },
      };
    })
    .sort(compareNames);

  const pulseByDay = new Map<string, PublicArchivePulseDay>();
  for (const row of input.index) {
    const at = dayMs(row.day);
    if (at < startMs || at > endMs) continue;
    if (!Number.isFinite(row.dailyMedianReturn)) throw new Error('Invalid daily median return');
    if (!Number.isSafeInteger(row.contributors) || row.contributors < 0) {
      throw new Error('Invalid contributor count');
    }
    if (row.methodVersion.trim() === '') throw new Error('Missing index method version');
    if (pulseByDay.has(row.day)) throw new Error(`Duplicate index day: ${row.day}`);
    pulseByDay.set(row.day, {
      day: row.day,
      dailyMedianReturn: row.dailyMedianReturn,
      contributors: row.contributors,
      methodVersion: row.methodVersion,
    });
  }
  const marketPulse = [...pulseByDay.values()].sort((a, b) =>
    a.day < b.day ? -1 : a.day > b.day ? 1 : 0,
  );

  return {
    generatedAt: input.generatedAt.toISOString(),
    source: PUBLIC_ARCHIVE_SOURCE,
    window,
    items,
    marketPulse,
  };
}
