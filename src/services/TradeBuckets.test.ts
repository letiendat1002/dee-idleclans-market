import { describe, it, expect, vi, beforeEach } from 'vitest';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));

vi.mock('../db/pool.js', () => ({ query: queryMock, pool: { connect: vi.fn() } }));

import {
  readBuckets,
  staleLimitMs,
  ingestPeriods,
  pruneDayBucketsOlderThan,
  stalePairs,
  upsertBuckets,
  type TradeBucket,
} from './TradeBuckets.js';

/** The moment the staleness tests run at. */
const NOW = new Date('2026-11-30T00:00:00Z');

/** The threshold the work list is asked with: a day. */
const THRESHOLD_MS = 24 * 3_600_000;

/** A stored row, shaped the way Postgres hands a `trade_buckets` row back. */
interface StoredRow {
  item_id: number;
  period: string;
  bucket_at: Date;
  avg: string | null;
  low: string | null;
  high: string | null;
  units: string | null;
  source: string;
}

/** The fake table: one row per (item, period, bucket), like the primary key. */
const table = new Map<string, StoredRow>();

/** The key a row is stored under. */
function keyOf(row: { item_id: number; period: string; bucket_at: Date }): string {
  return `${row.item_id}|${row.period}|${row.bucket_at.toISOString()}`;
}

/** Postgres hands a timestamp back as a Date. */
function toDate(value: Date | string): Date {
  return new Date(value);
}

/** Two rows carry the same numbers. */
function sameNumbers(a: StoredRow, b: StoredRow): boolean {
  return (
    a.avg === b.avg &&
    a.low === b.low &&
    a.high === b.high &&
    a.units === b.units &&
    a.source === b.source
  );
}

/**
 * Apply the insert the way Postgres would.
 *
 * Without a conflict clause a second write of the same bucket raises a unique
 * violation; with one the row is updated, and only when the numbers actually
 * changed -- that is what the `IS DISTINCT FROM` guard is for. The count the
 * statement returns is the count of rows really written.
 */
function insert(sql: string, params: unknown[]): number {
  const [itemIds, periods, bucketAts, avgs, lows, highs, units, sources] = params as [
    number[],
    string[],
    (Date | string)[],
    (number | null)[],
    (number | null)[],
    (number | null)[],
    (number | null)[],
    string[],
  ];

  const updates = sql.includes('ON CONFLICT (item_id, period, bucket_at) DO UPDATE');
  const guards = sql.includes('IS DISTINCT FROM');

  let written = 0;
  for (let i = 0; i < itemIds.length; i += 1) {
    const row: StoredRow = {
      item_id: Number(itemIds[i]),
      period: String(periods[i]),
      bucket_at: toDate(bucketAts[i]),
      avg: avgs[i] === null ? null : String(avgs[i]),
      low: lows[i] === null ? null : String(lows[i]),
      high: highs[i] === null ? null : String(highs[i]),
      units: units[i] === null ? null : String(units[i]),
      source: String(sources[i]),
    };

    const key = keyOf(row);
    const existing = table.get(key);
    if (!existing) {
      table.set(key, row);
      written += 1;
      continue;
    }
    if (!updates) {
      throw new Error(
        `duplicate key value violates unique constraint "trade_buckets_pkey": ${key}`,
      );
    }
    if (!guards || !sameNumbers(existing, row)) {
      table.set(key, row);
      written += 1;
    }
  }

  return written;
}

/** Answer the read the way Postgres would: the asked item, period and window. */
function select(sql: string, params: unknown[]): StoredRow[] {
  const [itemId, period, from] = params as [number, string, Date | undefined];
  const bounded = sql.includes('AND bucket_at >= $3');

  return [...table.values()]
    .filter((row) => row.item_id === Number(itemId) && row.period === period)
    .filter((row) => !bounded || row.bucket_at.getTime() >= toDate(from as Date).getTime())
    .sort((a, b) => a.bucket_at.getTime() - b.bucket_at.getTime());
}

/** One bucket to write. */
function bucket(overrides: Partial<TradeBucket> = {}): TradeBucket {
  return {
    itemId: 1,
    period: '1d',
    bucketAt: new Date('2026-11-27T00:00:00Z'),
    avg: 48,
    low: 40,
    high: 55,
    units: 1200,
    source: 'vendor',
    ...overrides,
  };
}

/** The insert statements the service issued, as `[sql, params]`. */
function inserts(): Array<[string, unknown[]]> {
  return queryMock.mock.calls.filter(([sql]) =>
    String(sql).includes('INSERT INTO trade_buckets'),
  ) as Array<[string, unknown[]]>;
}

beforeEach(() => {
  vi.clearAllMocks();
  table.clear();
  queryMock.mockImplementation((sql: string, params: unknown[]) => {
    if (String(sql).includes('INSERT INTO trade_buckets')) {
      return Promise.resolve({ rows: [], rowCount: insert(sql, params) });
    }
    if (String(sql).includes('DELETE FROM trade_buckets')) {
      const [cutoff, batch] = params as [Date, number];
      let deleted = 0;
      for (const [key, row] of table) {
        if (deleted >= batch) break;
        if (row.period === '1d' && row.bucket_at.getTime() < toDate(cutoff).getTime()) {
          table.delete(key);
          deleted += 1;
        }
      }
      return Promise.resolve({ rows: [], rowCount: deleted });
    }
    if (String(sql).includes('FROM trade_buckets')) {
      const rows = select(sql, params);
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('upsertBuckets', () => {
  it('writes a whole batch in one statement', async () => {
    const written = await upsertBuckets([
      bucket(),
      bucket({ bucketAt: new Date('2026-11-28T00:00:00Z') }),
      bucket({ period: '7d' }),
    ]);

    expect(written).toBe(3);
    expect(inserts()).toHaveLength(1);
  });

  it('conflicts on the bucket and updates only what changed', async () => {
    await upsertBuckets([bucket()]);

    const [[sql]] = inserts();

    expect(sql).toContain('ON CONFLICT (item_id, period, bucket_at) DO UPDATE');
    expect(sql).toContain('IS DISTINCT FROM');
  });

  it('replaces a stored bucket with the new numbers', async () => {
    await upsertBuckets([bucket({ avg: 48 })]);
    await upsertBuckets([bucket({ avg: 50 })]);

    const rows = await readBuckets(1, '1d');

    expect(rows).toHaveLength(1);
    expect(rows[0].avg).toBe(50);
  });

  it('reports no rows written when nothing changed', async () => {
    await upsertBuckets([bucket()]);

    await expect(upsertBuckets([bucket()])).resolves.toBe(0);
  });

  it('reports the rows it wrote, and only those', async () => {
    await expect(
      upsertBuckets([bucket(), bucket({ bucketAt: new Date('2026-11-28T00:00:00Z') })]),
    ).resolves.toBe(2);
    await expect(upsertBuckets([bucket({ avg: 50 })])).resolves.toBe(1);
  });

  it('writes nothing for an empty batch', async () => {
    await expect(upsertBuckets([])).resolves.toBe(0);
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('readBuckets', () => {
  it('returns only the asked item and period', async () => {
    await upsertBuckets([
      bucket({ itemId: 1, period: '1d' }),
      bucket({ itemId: 2, period: '1d' }),
      bucket({ itemId: 1, period: '7d' }),
    ]);

    const rows = await readBuckets(1, '1d');

    expect(rows).toHaveLength(1);
    expect(rows[0].itemId).toBe(1);
    expect(rows[0].period).toBe('1d');
  });

  it('orders the buckets oldest first', async () => {
    await upsertBuckets([
      bucket({ bucketAt: new Date('2026-11-29T00:00:00Z') }),
      bucket({ bucketAt: new Date('2026-11-27T00:00:00Z') }),
      bucket({ bucketAt: new Date('2026-11-28T00:00:00Z') }),
    ]);

    const rows = await readBuckets(1, '1d');

    expect(rows.map((row) => row.bucketAt.toISOString())).toEqual([
      '2026-11-27T00:00:00.000Z',
      '2026-11-28T00:00:00.000Z',
      '2026-11-29T00:00:00.000Z',
    ]);
  });

  it('keeps the buckets at or after the bound', async () => {
    await upsertBuckets([
      bucket({ bucketAt: new Date('2026-11-27T00:00:00Z') }),
      bucket({ bucketAt: new Date('2026-11-28T00:00:00Z') }),
      bucket({ bucketAt: new Date('2026-11-29T00:00:00Z') }),
    ]);

    const rows = await readBuckets(1, '1d', new Date('2026-11-28T00:00:00Z'));

    expect(rows.map((row) => row.bucketAt.toISOString())).toEqual([
      '2026-11-28T00:00:00.000Z',
      '2026-11-29T00:00:00.000Z',
    ]);
  });

  it('keeps a missing number null', async () => {
    await upsertBuckets([bucket({ avg: null, low: null, high: null, units: null })]);

    const [row] = await readBuckets(1, '1d');

    expect(row.avg).toBeNull();
    expect(row.low).toBeNull();
    expect(row.high).toBeNull();
    expect(row.units).toBeNull();
  });

  it('reads a number back as a number, not as the text Postgres sends', async () => {
    await upsertBuckets([bucket({ avg: 48.5, units: 1200 })]);

    const [row] = await readBuckets(1, '1d');

    expect(typeof row.avg).toBe('number');
    expect(row.avg).toBe(48.5);
    expect(typeof row.units).toBe('number');
    expect(row.units).toBe(1200);
  });

  it('reads the bucket time back as a date', async () => {
    await upsertBuckets([bucket({ bucketAt: new Date('2026-11-27T06:30:00Z') })]);

    const [row] = await readBuckets(1, '1d');

    expect(row.bucketAt).toBeInstanceOf(Date);
    expect(row.bucketAt.toISOString()).toBe('2026-11-27T06:30:00.000Z');
  });
});

describe('staleLimitMs', () => {
  it('gives the year window eight days, whatever threshold it is asked with', () => {
    expect(staleLimitMs('1y', THRESHOLD_MS)).toBe(8 * 86_400_000);
    expect(staleLimitMs('1y', 60_000)).toBe(8 * 86_400_000);
  });

  it('holds every other window to the threshold it is asked with', () => {
    expect(staleLimitMs('1d', THRESHOLD_MS)).toBe(THRESHOLD_MS);
    expect(staleLimitMs('7d', THRESHOLD_MS)).toBe(THRESHOLD_MS);
    expect(staleLimitMs('30d', THRESHOLD_MS)).toBe(THRESHOLD_MS);
  });
});

describe('stalePairs', () => {
  /** The work-list statement the service issued, with its parameters. */
  function statement(): [string, unknown[]] {
    const call = queryMock.mock.calls.find(([sql]) => String(sql).includes('max(bucket_at)'));
    return call as [string, unknown[]];
  }

  beforeEach(() => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it('asks for the stale pairs of the tradeable items, freshest window first', async () => {
    delete process.env.INGEST_1D;
    await stalePairs(NOW, THRESHOLD_MS, 200);

    const [sql, params] = statement();

    expect(sql).toContain('i.tradeable');
    expect(sql).toContain('max(bucket_at)');
    expect(sql).toContain('array_position');
    expect(sql).toContain('LIMIT $3');
    expect(params).toEqual([NOW, ['30d', '1y'], 200, THRESHOLD_MS / 1000]);
  });

  it('maps a row to the pair it names', async () => {
    queryMock.mockResolvedValue({ rows: [{ item_id: 7, period: '30d' }], rowCount: 1 });

    await expect(stalePairs(NOW, THRESHOLD_MS, 200)).resolves.toEqual([
      { itemId: 7, period: '30d' },
    ]);
  });

  it('reads an item id as a number, not as text', async () => {
    queryMock.mockResolvedValue({
      rows: [
        { item_id: 42, period: '1d' },
        { item_id: '43', period: '7d' },
      ],
      rowCount: 2,
    });

    const pairs = await stalePairs(NOW, THRESHOLD_MS, 200);

    expect(pairs.map((pair) => pair.itemId)).toEqual([42, 43]);
    expect(pairs.every((pair) => typeof pair.itemId === 'number')).toBe(true);
  });

  it('hands back no pair when nothing is stale', async () => {
    await expect(stalePairs(NOW, THRESHOLD_MS, 200)).resolves.toEqual([]);
  });
});

describe('ingestPeriods', () => {
  it('keeps the day window out unless INGEST_1D is exactly 1', () => {
    expect(ingestPeriods({})).toEqual(['30d', '1y']);
    expect(ingestPeriods({ INGEST_1D: 'true' })).toEqual(['30d', '1y']);
    expect(ingestPeriods({ INGEST_1D: '0' })).toEqual(['30d', '1y']);
  });

  it('adds the day window, freshest first, when INGEST_1D=1', () => {
    expect(ingestPeriods({ INGEST_1D: '1' })).toEqual(['1d', '30d', '1y']);
  });
});

describe('pruneDayBucketsOlderThan', () => {
  it('drops only day buckets past the retention window', async () => {
    await upsertBuckets([
      bucket({ bucketAt: new Date('2026-01-01T00:00:00Z') }),
      bucket({ bucketAt: new Date('2026-11-29T00:00:00Z') }),
      bucket({ period: '30d', bucketAt: new Date('2026-01-01T00:00:00Z') }),
    ]);

    await expect(pruneDayBucketsOlderThan(45, NOW)).resolves.toBe(1);

    expect((await readBuckets(1, '1d')).map((row) => row.bucketAt.toISOString())).toEqual([
      '2026-11-29T00:00:00.000Z',
    ]);
    expect(await readBuckets(1, '30d')).toHaveLength(1);
  });
});
