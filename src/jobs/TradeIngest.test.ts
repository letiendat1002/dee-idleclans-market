import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { upsertMock, queryMock, logger } = vi.hoisted(() => ({
  upsertMock: vi.fn(),
  queryMock: vi.fn(),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../db/pool.js', () => ({ query: queryMock, pool: { connect: vi.fn() } }));

vi.mock('../services/TradeBuckets.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/TradeBuckets.js')>()),
  upsertBuckets: upsertMock,
}));

vi.mock('../utils/logger.js', () => ({ createLogger: () => logger }));

import type { TradeBucket } from '../services/TradeBuckets.js';
import type { TradeHistoryRow } from '../services/IdleClansApi.js';
import {
  ingestSlice,
  isOffPeak,
  planSlices,
  TradeIngestJob,
  type FetchHistory,
  type TradeSlice,
} from './TradeIngest.js';

/** The moment the tests run at. */
const NOW = new Date('2026-11-30T00:00:00Z');

/** A moment inside the off-peak window, when the budget belongs to the bot. */
const OFF_PEAK = new Date('2026-11-30T23:00:00Z');

/** A moment inside the hours the budget belongs to `/graph`. */
const BUSY = new Date('2026-11-30T12:00:00Z');

/** The pairs the work list hands back. */
let workList: Array<{ item_id: number; period: string }> = [];

/** The stored buckets, one row per (item, period, bucket time). */
const stored = new Map<string, string>();

/**
 * The fake store behind `upsertBuckets`.
 *
 * Postgres refuses a batch that touches one conflict key twice and writes
 * nothing when the numbers did not change; the fake does the same, so a second
 * run over the same slice really observes zero rows written.
 */
function storeBuckets(buckets: TradeBucket[]): number {
  const seen = new Set<string>();
  let written = 0;

  for (const bucket of buckets) {
    const key = `${bucket.itemId}|${bucket.period}|${bucket.bucketAt.toISOString()}`;
    if (seen.has(key)) {
      throw new Error(`ON CONFLICT DO UPDATE cannot affect row a second time: ${key}`);
    }
    seen.add(key);

    const numbers = `${bucket.avg}|${bucket.low}|${bucket.high}|${bucket.units}|${bucket.source}`;
    if (stored.get(key) === numbers) continue;
    stored.set(key, numbers);
    written += 1;
  }

  return written;
}

/** One row of the vendor's trade history. */
function historyRow(at: string, overrides: Partial<TradeHistoryRow> = {}): TradeHistoryRow {
  return {
    at: Date.parse(at),
    avg: 48,
    low: 40,
    high: 55,
    volume: 1200,
    ...overrides,
  };
}

/** The buckets the last `upsertBuckets` call received. */
function writtenBuckets(): TradeBucket[] {
  const call = upsertMock.mock.calls[upsertMock.mock.calls.length - 1];
  return (call?.[0] ?? []) as TradeBucket[];
}

/** The summary line of the last pass. */
function summary(): { pairs: number; written: number; failed: number; remaining: number } {
  const call = logger.info.mock.calls.find(
    ([, payload]) => typeof payload === 'object' && payload !== null && 'pairs' in payload,
  );
  return call?.[1] as { pairs: number; written: number; failed: number; remaining: number };
}

/** The work list of `count` pairs of one window. */
function pairsOf(count: number, period = '1d'): Array<{ item_id: number; period: string }> {
  return Array.from({ length: count }, (_, index) => ({ item_id: index + 1, period }));
}

beforeEach(() => {
  vi.clearAllMocks();
  stored.clear();
  workList = [];
  upsertMock.mockImplementation(async (buckets: TradeBucket[]) => storeBuckets(buckets));
  queryMock.mockImplementation(async (sql: string) => {
    if (String(sql).includes('max(bucket_at)')) {
      return { rows: workList, rowCount: workList.length };
    }
    return { rows: [], rowCount: 0 };
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('planSlices', () => {
  it('covers every item exactly once for every period', () => {
    const items = [7, 3, 11, 2, 5];
    const slices = planSlices(items, ['1d', '30d'], 2);

    for (const period of ['1d', '30d'] as const) {
      const covered = slices
        .filter((slice) => slice.period === period)
        .flatMap((slice) => slice.itemIds);
      expect(covered.slice().sort((a, b) => a - b)).toEqual([2, 3, 5, 7, 11]);
      expect(new Set(covered).size).toBe(covered.length);
    }
  });

  it('never holds more than the asked size, and splits the rest evenly', () => {
    const slices = planSlices([1, 2, 3, 4, 5], ['30d', '1y'], 2);

    expect(slices).toHaveLength(6);
    expect(slices.map((slice) => slice.itemIds.length)).toEqual([2, 2, 1, 2, 2, 1]);
    expect(slices.every((slice) => slice.itemIds.length <= 2)).toBe(true);
  });

  it('answers the same work the same way twice', () => {
    const first = planSlices([5, 1, 3], ['1y', '30d'], 2);
    const second = planSlices([5, 1, 3], ['1y', '30d'], 2);

    expect(first).toEqual(second);
  });

  it('walks the items ascending and the periods in the vendor order', () => {
    const slices = planSlices([5, 1, 3], ['1y', '30d'], 2);

    expect(slices.map((slice) => slice.period)).toEqual(['30d', '30d', '1y', '1y']);
    expect(slices[0].itemIds).toEqual([1, 3]);
    expect(slices[1].itemIds).toEqual([5]);
  });

  it('refuses a size below one item', () => {
    expect(() => planSlices([1, 2], ['1d'], 0)).toThrow();
    expect(() => planSlices([1, 2], ['1d'], -1)).toThrow();
  });

  it('plans nothing when there is no item', () => {
    expect(planSlices([], ['1d', '1y'], 100)).toEqual([]);
  });
});

describe('ingestSlice', () => {
  it('maps a history row to a bucket', async () => {
    const fetch: FetchHistory = vi.fn(async () => [
      historyRow('2026-11-27T00:00:00Z', { avg: 48, low: 40, high: 55, volume: 1200 }),
    ]);

    const result = await ingestSlice({ itemIds: [7], period: '30d' }, fetch, NOW);

    expect(fetch).toHaveBeenCalledWith(7, '30d');
    expect(upsertMock).toHaveBeenCalledTimes(1);
    expect(writtenBuckets()).toEqual([
      {
        itemId: 7,
        period: '30d',
        bucketAt: new Date('2026-11-27T00:00:00.000Z'),
        avg: 48,
        low: 40,
        high: 55,
        units: 1200,
        source: 'vendor',
      },
    ]);
    expect(result).toEqual({ written: 1, failed: [] });
  });

  it('reports an item whose history is missing and stores the others', async () => {
    const fetch: FetchHistory = vi.fn(async (itemId: number) =>
      itemId === 2 ? null : [historyRow('2026-11-27T00:00:00Z')],
    );

    const result = await ingestSlice({ itemIds: [1, 2, 3], period: '1d' }, fetch, NOW);

    expect(result.failed).toEqual([2]);
    expect(result.written).toBe(2);
    expect(writtenBuckets().map((bucket) => bucket.itemId)).toEqual([1, 3]);
  });

  it('reports an item whose fetch throws and does not throw itself', async () => {
    const fetch: FetchHistory = vi.fn(async (itemId: number) => {
      if (itemId === 2) throw new Error('the vendor is down');
      return [historyRow('2026-11-27T00:00:00Z')];
    });

    const result = await ingestSlice({ itemIds: [1, 2], period: '1d' }, fetch, NOW);

    expect(result.failed).toEqual([2]);
    expect(result.written).toBe(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('collapses two rows that share a bucket time', async () => {
    const fetch: FetchHistory = vi.fn(async () => [
      historyRow('2026-11-27T00:00:00Z', { avg: 48 }),
      historyRow('2026-11-27T00:00:00Z', { avg: 52 }),
    ]);

    const result = await ingestSlice({ itemIds: [7], period: '1d' }, fetch, NOW);

    expect(writtenBuckets()).toHaveLength(1);
    expect(writtenBuckets()[0].avg).toBe(52);
    expect(result.written).toBe(1);
  });

  it('writes nothing on a second run over the same slice', async () => {
    const fetch: FetchHistory = vi.fn(async () => [historyRow('2026-11-27T00:00:00Z')]);
    const slice: TradeSlice = { itemIds: [7], period: '1d' };

    const first = await ingestSlice(slice, fetch, NOW);
    const second = await ingestSlice(slice, fetch, NOW);

    expect(first.written).toBe(1);
    expect(second.written).toBe(0);
    expect(second.failed).toEqual([]);
  });

  it('stores nothing when every item of the slice failed', async () => {
    const fetch: FetchHistory = vi.fn(async () => null);

    const result = await ingestSlice({ itemIds: [1, 2], period: '1d' }, fetch, NOW);

    expect(result).toEqual({ written: 0, failed: [1, 2] });
    expect(writtenBuckets()).toEqual([]);
  });

  it('never stamps a bucket with the clock', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const clock = vi.spyOn(Date, 'now');
    const fetch: FetchHistory = vi.fn(async () => [historyRow('2026-05-01T00:00:00Z')]);

    await ingestSlice({ itemIds: [7], period: '1d' }, fetch, new Date('2026-06-01T00:00:00Z'));

    expect(clock).not.toHaveBeenCalled();
    expect(writtenBuckets().map((bucket) => bucket.bucketAt.toISOString())).toEqual([
      '2026-05-01T00:00:00.000Z',
    ]);
  });
});

describe('isOffPeak', () => {
  it('is not off-peak at 21:59 UTC', () => {
    expect(isOffPeak(new Date('2026-11-30T21:59:00Z'))).toBe(false);
  });

  it('is off-peak from 22:00 UTC', () => {
    expect(isOffPeak(new Date('2026-11-30T22:00:00Z'))).toBe(true);
  });

  it('is off-peak at midnight', () => {
    expect(isOffPeak(new Date('2026-11-30T00:00:00Z'))).toBe(true);
  });

  it('is off-peak until 05:59 UTC', () => {
    expect(isOffPeak(new Date('2026-11-30T05:59:00Z'))).toBe(true);
  });

  it('is not off-peak from 06:00 UTC', () => {
    expect(isOffPeak(new Date('2026-11-30T06:00:00Z'))).toBe(false);
  });

  it('is not off-peak at midday', () => {
    expect(isOffPeak(new Date('2026-11-30T12:00:00Z'))).toBe(false);
  });
});

describe('TradeIngestJob', () => {
  it('reads nothing at 12:00 UTC', async () => {
    const fetch: FetchHistory = vi.fn(async () => [historyRow('2026-11-27T00:00:00Z')]);

    await TradeIngestJob.tick(BUSY, fetch);

    expect(queryMock).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reads the work list and stores what the vendor answers at 23:00', async () => {
    workList = [{ item_id: 7, period: '1d' }];
    const fetch: FetchHistory = vi.fn(async () => [historyRow('2026-11-27T00:00:00Z')]);

    await TradeIngestJob.tick(OFF_PEAK, fetch);

    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(7, '1d');
    expect(writtenBuckets().map((bucket) => bucket.itemId)).toEqual([7]);
    expect(summary()).toMatchObject({ pairs: 1, written: 1, failed: 0, remaining: 0 });
  });

  it('stops the run after three null answers in a row and reports what is left', async () => {
    workList = pairsOf(30);
    const fetch: FetchHistory = vi.fn(async (itemId: number) =>
      itemId >= 13 && itemId <= 15 ? null : [historyRow('2026-11-27T00:00:00Z')],
    );

    await TradeIngestJob.tick(OFF_PEAK, fetch);

    expect(fetch).toHaveBeenCalledTimes(20);
    expect(summary()).toMatchObject({ pairs: 30, written: 17, failed: 3, remaining: 13 });
  });

  it('asks the work list again on the next tick, so the run resumes', async () => {
    workList = [{ item_id: 7, period: '1d' }];
    const fetch: FetchHistory = vi.fn(async () => [historyRow('2026-11-27T00:00:00Z')]);

    await TradeIngestJob.tick(OFF_PEAK, fetch);
    await TradeIngestJob.tick(OFF_PEAK, fetch);

    expect(queryMock).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('clears the timer when it stops', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(OFF_PEAK);
    const fetch: FetchHistory = vi.fn(async () => [historyRow('2026-11-27T00:00:00Z')]);

    await TradeIngestJob.start(fetch, 60_000);
    await vi.advanceTimersByTimeAsync(1);
    const passes = queryMock.mock.calls.length;

    await TradeIngestJob.stop();
    await vi.advanceTimersByTimeAsync(180_000);

    // One query for the ingest pass, one for the day-bucket prune at start.
    expect(passes).toBe(2);
    expect(queryMock.mock.calls.length).toBe(passes);
  });

  it('catches a slice that throws and does not propagate it', async () => {
    workList = [{ item_id: 7, period: '1d' }];
    upsertMock.mockRejectedValue(new Error('the pool is closed'));
    const fetch: FetchHistory = vi.fn(async () => [historyRow('2026-11-27T00:00:00Z')]);

    await expect(TradeIngestJob.tick(OFF_PEAK, fetch)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalled();
  });
});
