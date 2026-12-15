import { describe, it, expect, vi, beforeEach } from 'vitest';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
const { readBucketsMock } = vi.hoisted(() => ({ readBucketsMock: vi.fn() }));

vi.mock('../db/pool.js', () => ({ query: queryMock, pool: { connect: vi.fn() } }));
vi.mock('./TradeBuckets.js', () => ({ readBuckets: readBucketsMock }));

import { buildIndex, medianReturn, readIndex } from './MarketIndex.js';
import type { TradeBucket } from './TradeBuckets.js';

/** The newest bucket of every fake series. */
const NEWEST = new Date('2026-11-27T00:00:00Z');

/** The day the index is built for. */
const DAY = new Date('2026-11-27T12:00:00Z');

/** The series the fake database holds, one per item. */
const series = new Map<number, TradeBucket[]>();

/** One candidate row for the median. */
function row(
  itemId: number,
  ret: number | null,
  trust = 1,
): { itemId: number; ret: number | null; trust: number } {
  return { itemId, ret, trust };
}

/** One bucket, shaped the way `readBuckets` hands one back. */
function bucket(overrides: Partial<TradeBucket> = {}): TradeBucket {
  return {
    itemId: 1,
    period: '30d',
    bucketAt: NEWEST,
    avg: 100,
    low: 90,
    high: 110,
    units: 240,
    source: 'vendor',
    ...overrides,
  };
}

/**
 * Two buckets whose newest one moved by `ret` against the older one.
 *
 * `hours` is the real distance between the two buckets, so a series with a gap
 * stretches the window instead of pretending the missing days were zeros.
 * `units` is the volume of each bucket: 240 units a day is 20 an hour, which
 * is a fully trusted item.
 */
function pair(
  itemId: number,
  ret: number,
  options: { hours?: number; units?: number; olderAvg?: number } = {},
): TradeBucket[] {
  const hours = options.hours ?? 24;
  const olderAvg = options.olderAvg ?? 100;
  const units = options.units ?? 240;
  return [
    bucket({
      itemId,
      bucketAt: new Date(NEWEST.getTime() - hours * 3_600_000),
      avg: olderAvg,
      units,
    }),
    bucket({ itemId, bucketAt: NEWEST, avg: olderAvg * (1 + ret), units }),
  ];
}

/** Give the fake database one series per item. */
function seed(
  items: number[],
  ret: number,
  options: { hours?: number; units?: number } = {},
): void {
  for (const itemId of items) series.set(itemId, pair(itemId, ret, options));
}

/** The `INSERT INTO market_index_daily` calls, as `[sql, params]`. */
function inserts(): Array<[string, unknown[]]> {
  return queryMock.mock.calls.filter(([sql]) =>
    String(sql).includes('INSERT INTO market_index_daily'),
  ) as Array<[string, unknown[]]>;
}

beforeEach(() => {
  vi.clearAllMocks();
  series.clear();
  readBucketsMock.mockImplementation((itemId: number) => Promise.resolve(series.get(itemId) ?? []));
  queryMock.mockImplementation((sql: string) => {
    if (String(sql).includes('INSERT INTO market_index_daily')) {
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('medianReturn', () => {
  it('takes the median of the trusted returns', () => {
    const rows = [
      row(1, 0.1),
      ...Array.from({ length: 9 }, (_, index) => row(index + 2, 0.02)),
      row(11, -0.5),
    ];

    // Sorted: -0.5, then nine times 0.02, then 0.1 -- the sixth value is 0.02.
    expect(medianReturn(rows)).toBeCloseTo(0.02, 10);
  });

  it('ignores an untrusted item without changing the median', () => {
    const rows = [
      row(1, 0.1),
      ...Array.from({ length: 9 }, (_, index) => row(index + 2, 0.02)),
      row(11, -0.5, 0.2),
    ];

    // The untrusted extreme is gone, ten trusted rows are left, and the middle
    // two of them are still 0.02.
    expect(medianReturn(rows)).toBeCloseTo(0.02, 10);
  });

  it('excludes an untrusted item that would otherwise push the index over the floor', () => {
    const rows = [
      ...Array.from({ length: 9 }, (_, index) => row(index + 1, 0.01)),
      row(10, -0.9, 0.2),
    ];

    expect(medianReturn(rows)).toBeNull();
    // Only the trust differs: trusted, the same ten rows would answer.
    expect(medianReturn(rows.map((entry) => ({ ...entry, trust: 1 })))).toBeCloseTo(0.01, 10);
  });

  it('excludes an untrusted extreme that would otherwise move the median', () => {
    const rows = [
      ...Array.from({ length: 5 }, (_, index) => row(index + 1, -0.05)),
      ...Array.from({ length: 6 }, (_, index) => row(index + 6, 0.01)),
      row(12, -0.9, 0.2),
    ];

    // Excluded, the sixth of the eleven trusted returns is 0.01.
    expect(medianReturn(rows)).toBeCloseTo(0.01, 10);
    // Included, the untrusted -0.9 pushes the middle pair to -0.05 and 0.01.
    expect(medianReturn(rows.map((entry) => ({ ...entry, trust: 1 })))).toBeCloseTo(
      (-0.05 + 0.01) / 2,
      10,
    );
  });

  it('keeps an item whose trust is exactly 0.5', () => {
    const rows = [
      ...Array.from({ length: 9 }, (_, index) => row(index + 1, 0.01)),
      row(10, 0.02, 0.5),
    ];

    // Dropped, nine rows would be left and the answer would be null.
    expect(medianReturn(rows)).toBeCloseTo(0.01, 10);
  });

  it('drops a row without a return instead of counting it as a zero', () => {
    const rows = [
      ...Array.from({ length: 10 }, (_, index) => row(index + 1, 0.1)),
      ...Array.from({ length: 10 }, (_, index) => row(index + 11, null)),
    ];

    // Counted as zeros, the middle two of twenty rows would be 0 and 0.1.
    expect(medianReturn(rows)).toBeCloseTo(0.1, 10);
  });

  it('answers null without contributors', () => {
    expect(medianReturn([])).toBeNull();
  });

  it('answers null with nine contributors', () => {
    const rows = Array.from({ length: 9 }, (_, index) => row(index + 1, 0.01));

    expect(medianReturn(rows)).toBeNull();
  });

  it('answers the median with exactly ten contributors', () => {
    const rows = Array.from({ length: 10 }, (_, index) => row(index + 1, 0.01));

    expect(medianReturn(rows)).toBeCloseTo(0.01, 10);
  });

  it('takes the mean of the two middle values with an even count', () => {
    const rows = Array.from({ length: 10 }, (_, index) => row(index + 1, index + 1));

    expect(medianReturn(rows)).toBeCloseTo((5 + 6) / 2, 10);
  });

  it('does not depend on the order of the rows', () => {
    const rows = [
      ...Array.from({ length: 9 }, (_, index) => row(index + 1, 0.02)),
      row(10, 0.1),
      row(11, -0.5),
    ];

    const expected = medianReturn(rows);
    expect(medianReturn([...rows].reverse())).toBeCloseTo(expected as number, 10);
  });
});

describe('buildIndex', () => {
  it('writes the index of the day as one upsert', async () => {
    seed([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0.02);
    seed([12], 0.1);

    const result = await buildIndex(DAY, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

    expect(result?.itemsCount).toBe(12);
    expect(result?.value).toBeCloseTo(0.02, 10);

    const [[sql, params]] = inserts();
    expect(sql).toContain('INSERT INTO market_index_daily');
    expect(sql).toContain('ON CONFLICT (day) DO UPDATE');
    expect(params[0]).toBe('2026-11-27');
    expect(params[1] as number).toBeCloseTo(0.02, 10);
    expect(params[2]).toBe(12);
    expect(params[3]).toBe('v2');
  });

  it('reads the daily series and never the weekly one', async () => {
    seed(
      Array.from({ length: 12 }, (_, index) => index + 1),
      0.02,
    );

    await buildIndex(
      DAY,
      Array.from({ length: 12 }, (_, index) => index + 1),
    );

    expect(readBucketsMock).toHaveBeenCalledTimes(12);
    for (const call of readBucketsMock.mock.calls) {
      expect(call[1]).toBe('30d');
    }
  });

  it('reads only the buckets that closed before the day ended', async () => {
    // Each item's last in-day pair rose 2%; the bucket after the day rose to
    // 200. An index built from the newest two overall would read about +96%.
    const dayBefore = new Date(DAY.getTime() - 2 * 86_400_000);
    const lastDay = new Date(DAY.getTime() - 86_400_000);
    const after = new Date(DAY.getTime() + 86_400_000);
    for (let itemId = 1; itemId <= 12; itemId += 1) {
      series.set(itemId, [
        bucket({ itemId, bucketAt: dayBefore, avg: 100, units: 240 }),
        bucket({ itemId, bucketAt: lastDay, avg: 102, units: 240 }),
        bucket({ itemId, bucketAt: after, avg: 200, units: 240 }),
      ]);
    }

    const result = await buildIndex(
      DAY,
      Array.from({ length: 12 }, (_, index) => index + 1),
    );

    expect(result?.itemsCount).toBe(12);
    expect(result?.value).toBeCloseTo(0.02, 10);
  });

  it('skips an item that cannot be read as two prices', async () => {
    seed([1, 2, 3, 4, 5, 6], -0.05);
    seed([7, 8, 9, 10, 11, 12], 0.05);

    const older = new Date(NEWEST.getTime() - 24 * 3_600_000);
    // One bucket only: no change to read.
    series.set(100, [bucket({ itemId: 100, avg: 100, units: 240 })]);
    // The newest bucket carries no price at all.
    series.set(101, [
      bucket({ itemId: 101, bucketAt: older, avg: 100, units: 240 }),
      bucket({ itemId: 101, bucketAt: NEWEST, avg: null, units: 240 }),
    ]);
    // The newest price is 0, which means "no offer": there is no price to read,
    // whatever volume the bucket claims.
    series.set(102, [
      bucket({ itemId: 102, bucketAt: older, avg: 100, units: 240 }),
      bucket({ itemId: 102, bucketAt: NEWEST, avg: 0, units: 240 }),
    ]);
    // Four days apart and thin: 600 units over 96 hours is 6.25 an hour, which
    // is below the trust floor. Dividing by two buckets of 24 hours instead
    // would call it 12.5 an hour and let it through.
    seed([103], 0, { hours: 96, units: 300 });
    // Four days apart and busy: 1,200 units over 96 hours is 12.5 an hour, so
    // the gap does not cost the item its place.
    seed([104], 0.1, { hours: 96, units: 600 });

    const result = await buildIndex(
      DAY,
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 100, 101, 102, 103, 104],
    );

    expect(result?.itemsCount).toBe(13);
    expect(result?.value).toBeCloseTo(0.05, 10);
  });

  it('writes nothing when fewer than ten items are trusted', async () => {
    seed([1, 2, 3, 4, 5, 6, 7, 8, 9], 0.02);

    await expect(buildIndex(DAY, [1, 2, 3, 4, 5, 6, 7, 8, 9])).resolves.toBeNull();
    expect(inserts()).toHaveLength(0);
  });

  it('writes nothing when the trusted items are too few', async () => {
    seed([1, 2, 3, 4, 5, 6, 7, 8, 9], 0.02);
    // Three items trade but do not carry enough volume to be trusted.
    seed([10, 11, 12], 0.02, { units: 1 });

    await expect(buildIndex(DAY, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).resolves.toBeNull();
    expect(inserts()).toHaveLength(0);
  });

  it('trusts an item by its volume', async () => {
    seed([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 0.02);
    // One unit a day is not a market: 2 units over 24 hours is 0.08 an hour.
    seed([13], 0.02, { units: 1 });
    // 264 units over 24 hours is 11 an hour, exactly the trust floor.
    seed([14], 0.02, { units: 132 });

    const result = await buildIndex(DAY, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);

    expect(result?.itemsCount).toBe(13);
    expect(result?.value).toBeCloseTo(0.02, 10);
  });

  it('addresses one row per UTC day', async () => {
    seed([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 0.02);
    const items = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

    await buildIndex(new Date('2026-11-27T00:05:00Z'), items);
    await buildIndex(new Date('2026-11-27T23:59:00Z'), items);
    // Already the next day in its own offset, still the 27th in UTC.
    await buildIndex(new Date('2026-11-28T02:00:00+07:00'), items);
    await buildIndex(new Date('2026-11-28T00:00:00Z'), items);

    expect(inserts().map(([, params]) => params[0])).toEqual([
      '2026-11-27',
      '2026-11-27',
      '2026-11-27',
      '2026-11-28',
    ]);
  });

  it('reads at most ten items at a time', async () => {
    seed(
      Array.from({ length: 25 }, (_, index) => index + 1),
      0.02,
    );
    let inFlight = 0;
    let peak = 0;
    readBucketsMock.mockImplementation(async (itemId: number) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return series.get(itemId) ?? [];
    });

    await buildIndex(
      DAY,
      Array.from({ length: 25 }, (_, index) => index + 1),
    );

    expect(peak).toBe(10);
  });
});

describe('readIndex', () => {
  it('reads the stored value as a number', async () => {
    queryMock.mockResolvedValue({ rows: [{ value: '1.2345' }], rowCount: 1 });

    await expect(readIndex(DAY)).resolves.toBe(1.2345);

    const [[sql, params]] = queryMock.mock.calls;
    expect(String(sql)).toContain('FROM market_index_daily');
    expect(params[0]).toBe('2026-11-27');
  });

  it('answers null when the day was never built', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });

    await expect(readIndex(DAY)).resolves.toBeNull();
  });
});
