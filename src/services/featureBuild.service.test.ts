import { describe, it, expect, vi, beforeEach } from 'vitest';

const { queryMock, readBucketsMock, readIndexMock, findIndexRangeMock, logger } = vi.hoisted(
  () => ({
    queryMock: vi.fn(),
    readBucketsMock: vi.fn(),
    readIndexMock: vi.fn(),
    findIndexRangeMock: vi.fn(),
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }),
);

vi.mock('../db/pool.js', () => ({ query: queryMock }));
vi.mock('./TradeBuckets.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./TradeBuckets.js')>()),
  readBuckets: readBucketsMock,
}));
vi.mock('./MarketIndex.js', () => ({ readIndex: readIndexMock, buildIndex: vi.fn() }));
vi.mock('../repositories/marketIndex.repository.js', () => ({
  findIndexRange: findIndexRangeMock,
}));
vi.mock('../utils/logger.js', () => ({ createLogger: () => logger }));

import type { Period, TradeBucket } from './TradeBuckets.js';
import { buildAll } from './featureBuild.service.js';

/** The moment the tests run at. */
const NOW = new Date('2026-11-30T09:00:00Z');

/** The item ids the catalogue holds, in the order the build reads them. */
let catalogue: number[] = [];

/** The buckets the fake store holds, keyed by item and period. */
let store = new Map<string, TradeBucket[]>();

/** The INSERT statements the build sent. */
let inserts: Array<{ sql: string; params: unknown[] }> = [];

/** The feature-prune statements the build sent. */
let pruned: Array<{ sql: string; params: unknown[] }> = [];

/**
 * One item's buckets of one period: a day of trade averages per bucket.
 *
 * The weekly series starts in August so that all fourteen buckets close before
 * the day the tests build: a bucket dated after `asOf` is not part of the window
 * (`windowEndingAt`), and a fixture that ignored that would be measuring a
 * future that no real series has.
 */
function bucketsOf(itemId: number, period: Period, count: number): TradeBucket[] {
  const buckets: TradeBucket[] = [];
  const start = Date.UTC(2026, 9, 1);
  for (let index = 0; index < count; index += 1) {
    buckets.push({
      itemId,
      period,
      bucketAt: new Date(start + index * 86_400_000),
      avg: 40 + index,
      low: 35 + index,
      high: 45 + index,
      units: 1200,
      source: 'vendor',
    });
  }
  return buckets;
}

/** Put one item's buckets of one period into the fake store. */
function stock(itemId: number, period: Period, count: number): void {
  store.set(`${itemId}|${period}`, bucketsOf(itemId, period, count));
}

/** The rows one INSERT carried, read out of its own column list. */
function insertedRows(insert: { sql: string; params: unknown[] }): Record<string, unknown>[] {
  const columns = /INSERT INTO item_features \(([^)]+)\)/
    .exec(insert.sql)?.[1]
    ?.split(',')
    .map((column) => column.trim());
  if (!columns) throw new Error('the INSERT does not name its columns');

  const rows: Record<string, unknown>[] = [];
  for (let start = 0; start < insert.params.length; start += columns.length) {
    const row: Record<string, unknown> = {};
    columns.forEach((column, index) => {
      row[column] = insert.params[start + index];
    });
    rows.push(row);
  }
  return rows;
}

/** The rows of every INSERT the build sent, in the order it sent them. */
function allRows(): Record<string, unknown>[] {
  return inserts.flatMap(insertedRows);
}

beforeEach(() => {
  vi.clearAllMocks();
  catalogue = [];
  store = new Map();
  inserts = [];
  pruned = [];

  queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM items')) {
      return { rows: catalogue.map((item_id) => ({ item_id })), rowCount: catalogue.length };
    }
    if (sql.includes('DELETE FROM item_features')) {
      pruned.push({ sql, params: params ?? [] });
      return { rows: [], rowCount: 0 };
    }
    inserts.push({ sql, params: params ?? [] });
    return { rows: [], rowCount: 0 };
  });

  readBucketsMock.mockImplementation(async (itemId: number, period: Period, from?: Date) => {
    const found = store.get(`${itemId}|${period}`);
    if (!found) throw new Error(`no buckets for ${itemId}/${period}`);
    return from === undefined ? found : found.filter((bucket) => bucket.bucketAt >= from);
  });

  readIndexMock.mockResolvedValue(null);
  findIndexRangeMock.mockResolvedValue([]);
});

describe('buildAll', () => {
  it('stores one row per item', async () => {
    catalogue = [11, 22, 33];
    for (const itemId of catalogue) stock(itemId, '30d', 14);

    const result = await buildAll(NOW);

    expect(result).toEqual({ rows: 3, skipped: 0 });
    expect(inserts).toHaveLength(1);
    const rows = insertedRows(inserts[0]);
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => `${row.item_id}|${row.period}`)).toEqual([
      '11|30d',
      '22|30d',
      '33|30d',
    ]);
    expect(rows.every((row) => row.method_version === 'v3')).toBe(true);
  });

  it('logs one line per batch', async () => {
    catalogue = [11, 22];
    for (const itemId of catalogue) stock(itemId, '30d', 14);

    await buildAll(NOW);

    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith('feature batch built', {
      items: 2,
      rows: 2,
      skipped: 0,
    });
  });

  it('stores the same rows again on a second run of the same day', async () => {
    catalogue = [11, 22, 33];
    for (const itemId of catalogue) stock(itemId, '30d', 14);

    const first = await buildAll(NOW);
    const second = await buildAll(NOW);

    expect(first).toEqual({ rows: 3, skipped: 0 });
    expect(second).toEqual({ rows: 3, skipped: 0 });
    expect(inserts).toHaveLength(2);
    for (const insert of inserts) {
      expect(insert.sql).toContain('ON CONFLICT (item_id, period, as_of) DO UPDATE SET');
    }
  });

  it('skips an item whose history is too short', async () => {
    catalogue = [11, 22];
    stock(11, '30d', 14);
    stock(22, '30d', 3);

    const result = await buildAll(NOW);

    expect(result).toEqual({ rows: 1, skipped: 1 });
    expect(allRows().map((row) => `${row.item_id}|${row.period}`)).toEqual(['11|30d']);
  });

  it('measures the daily series against the market', async () => {
    readIndexMock.mockResolvedValue(0.02);
    catalogue = [11];
    stock(11, '30d', 14);

    const result = await buildAll(NOW);

    expect(result).toEqual({ rows: 1, skipped: 0 });
    const daily = allRows().find((row) => row.period === '30d');

    expect(typeof daily?.beta).toBe('number');
    expect(typeof daily?.residual).toBe('number');
  });

  it('stores the daily rows without a beta when the market index is missing', async () => {
    readIndexMock.mockResolvedValue(null);
    catalogue = [11];
    stock(11, '30d', 14);

    const result = await buildAll(NOW);

    expect(result).toEqual({ rows: 1, skipped: 0 });
    const daily = allRows().find((row) => row.period === '30d');
    expect(daily?.beta).toBeNull();
    expect(daily?.residual).toBeNull();
    expect(typeof daily?.trust).toBe('number');
  });

  it('stamps every row of a run with the UTC day of the clock', async () => {
    catalogue = [11];
    stock(11, '30d', 14);

    await buildAll(new Date('2026-11-30T00:05:00Z'));
    await buildAll(new Date('2026-11-30T23:55:00Z'));

    const days = inserts.map((insert) => insertedRows(insert)[0].as_of);
    expect(days).toEqual(['2026-11-30', '2026-11-30']);
    expect(typeof days[0]).toBe('string');
  });

  it('stores a row without a price when no bucket carries one', async () => {
    catalogue = [11];
    store.set(
      '11|30d',
      bucketsOf(11, '30d', 14).map((bucket) => ({ ...bucket, avg: null, units: null })),
    );

    const result = await buildAll(NOW);

    expect(result).toEqual({ rows: 1, skipped: 0 });
    for (const row of allRows()) {
      expect(row.price).toBeNull();
      expect(row.trust).toBe(0);
    }
  });

  it('stores nothing when the catalogue holds no tradeable item', async () => {
    catalogue = [];

    const result = await buildAll(NOW);

    expect(result).toEqual({ rows: 0, skipped: 0 });
    expect(inserts).toHaveLength(0);
    expect(readIndexMock).not.toHaveBeenCalled();
  });

  it('keeps going when one window cannot be read', async () => {
    catalogue = [11, 22];
    for (const itemId of catalogue) stock(itemId, '30d', 14);
    readBucketsMock.mockImplementation(async (itemId: number, period: Period) => {
      if (itemId === 22) throw new Error('the database is down');
      const found = store.get(`${itemId}|${period}`);
      if (!found) throw new Error(`no buckets for ${itemId}/${period}`);
      return found;
    });

    const result = await buildAll(NOW);

    expect(result).toEqual({ rows: 1, skipped: 1 });
    expect(allRows().map((row) => `${row.item_id}|${row.period}`)).toEqual(['11|30d']);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('stores the events of a window as JSON', async () => {
    catalogue = [11];
    stock(11, '30d', 14);

    await buildAll(NOW);

    const events = JSON.parse(String(allRows()[0].events));
    expect(events.low).toEqual({ value: 40, at: '2026-10-01T00:00:00.000Z' });
    expect(events.high).toEqual({ value: 53, at: '2026-10-14T00:00:00.000Z' });
    expect(events.streak).toBe(13);
  });

  it('stores the volume, the scale and the span of the window', async () => {
    catalogue = [11];
    stock(11, '30d', 14);

    await buildAll(NOW);

    const daily = allRows().find((row) => row.period === '30d');

    expect(typeof daily?.volume_ratio).toBe('number');
    expect(typeof daily?.scale).toBe('number');
    expect(daily?.span_days).toBe(13);
  });

  it('ignores a bucket that closed after the day it names', async () => {
    catalogue = [11];
    const buckets = bucketsOf(11, '30d', 14);
    buckets.push({
      ...buckets[13]!,
      bucketAt: new Date('2026-12-01T00:00:00Z'),
      avg: 999,
      low: 999,
      high: 999,
    });
    store.set('11|30d', buckets);

    await buildAll(NOW);

    const daily = allRows().find((row) => row.period === '30d');

    expect(daily?.price).toBe(53);
    expect(daily?.buckets).toBe(14);
  });

  it('reads a bounded window first and the whole history only when it is too short', async () => {
    catalogue = [11];
    stock(11, '30d', 14);

    await buildAll(NOW);

    expect(readBucketsMock).toHaveBeenNthCalledWith(
      1,
      11,
      '30d',
      new Date('2026-10-02T00:00:00.000Z'),
    );
    expect(readBucketsMock).toHaveBeenNthCalledWith(2, 11, '30d');
  });

  it('keeps the bounded read when it already holds the whole window', async () => {
    catalogue = [11];
    stock(11, '30d', 45);

    const result = await buildAll(NOW);

    expect(readBucketsMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ rows: 1, skipped: 0 });
  });

  it('prunes feature rows older than ninety days after building the day', async () => {
    catalogue = [11];
    stock(11, '30d', 14);

    await buildAll(NOW);

    expect(pruned).toHaveLength(1);
    expect(pruned[0].sql).toContain('DELETE FROM item_features');
    expect(pruned[0].sql).toContain('WHERE as_of < $1');
    expect(pruned[0].params).toEqual(['2026-09-01']);
  });

  it('keeps the built features when the feature prune fails', async () => {
    catalogue = [11];
    stock(11, '30d', 14);
    const routed = queryMock.getMockImplementation()!;
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('DELETE FROM item_features')) throw new Error('prune blew up');
      return routed(sql, params);
    });

    const result = await buildAll(NOW);

    expect(result).toEqual({ rows: 1, skipped: 0 });
    expect(logger.warn).toHaveBeenCalledWith(
      'feature prune failed',
      expect.objectContaining({ error: expect.any(Error) }),
    );
  });

  it('walks the catalogue in batches and reads ten windows at a time', async () => {
    catalogue = Array.from({ length: 51 }, (_, index) => index + 1);
    for (const itemId of catalogue) stock(itemId, '30d', 45);

    let inflight = 0;
    let peak = 0;
    readBucketsMock.mockImplementation(async (itemId: number, period: Period) => {
      inflight += 1;
      peak = Math.max(peak, inflight);
      await Promise.resolve();
      inflight -= 1;
      const found = store.get(`${itemId}|${period}`);
      if (!found) throw new Error(`no buckets for ${itemId}/${period}`);
      return found;
    });

    const result = await buildAll(NOW);

    expect(result).toEqual({ rows: 51, skipped: 0 });
    expect(inserts).toHaveLength(2);
    expect(inserts.map((insert) => insertedRows(insert).length)).toEqual([50, 1]);
    expect(readBucketsMock).toHaveBeenCalledTimes(51);
    expect(peak).toBeLessThanOrEqual(10);
    expect(peak).toBeGreaterThan(1);
    expect(logger.info).toHaveBeenCalledTimes(2);
  });
});
