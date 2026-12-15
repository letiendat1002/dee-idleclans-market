import { describe, it, expect, vi, beforeEach } from 'vitest';

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));

vi.mock('../db/pool.js', () => ({ query: queryMock, pool: { connect: vi.fn() } }));

import { InsightStore } from './InsightStore.js';
import { resetWindow, summarize } from '../utils/metrics.js';
import { renderPublic } from '../ui/insightCard.js';
import { cooldownMs } from '../domain/insight/select.js';

const NOW = new Date('2026-11-27T07:42:00Z');

/** The newest day whose numbers are all in: today is still running. */
const AS_OF = '2026-11-26';

/** The moment the channel of the fixtures was subscribed. */
const CHANNEL_CREATED_AT = new Date('2026-11-26T12:00:00Z');

/** The private guard that keeps a five-minute tick from queueing one day twice. */
function resetScanGuard(): void {
  (InsightStore as unknown as { scannedDay: string | null }).scannedDay = null;
}

/** The private guard that keeps a tick from rescanning a capture or bucket twice. */
function resetHotGuard(): void {
  (InsightStore as unknown as { lastHotBucket: string | null }).lastHotBucket = null;
}

/**
 * A row of `item_features` as Postgres returns it: numeric columns as strings.
 *
 * The fixture carries one claim -- the price sits at the bottom of its own
 * range -- so a test can count the claims it queues.
 */
function featureRow(
  itemId: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    item_id: String(itemId),
    period: '30d',
    as_of: AS_OF,
    buckets: '30',
    price: '48',
    pct_rank: '0.50',
    range_pos: '0.02',
    robust_z: '-3.20',
    ret: '-0.10',
    beta: '1.10',
    residual: '-0.05',
    fluctuation: '0.02',
    multiple: '1.00',
    units_per_hour: '130',
    volume_ratio: '1.20',
    scale: '10',
    span_days: '29',
    trust: '0.90',
    events: JSON.stringify({
      low: { value: 40, at: '2026-11-20T00:00:00.000Z' },
      high: { value: 90, at: '2026-11-05T00:00:00.000Z' },
      streak: 1,
    }),
    name: `Item ${itemId}`,
    ...overrides,
  };
}

/**
 * A queued claim as Postgres returns it.
 *
 * The body carries the numbers the renderer prints and the claim itself, so a
 * card can be rebuilt from the row it came from.
 */
function queuedRow(
  id: string,
  itemId: number,
  firedAt: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    item_id: String(itemId),
    pattern: 'history_position',
    score: '0.50',
    body: JSON.stringify({
      subject: {
        name: `Item ${itemId}`,
        period: '30d',
        buckets: 30,
        windowDays: 29,
        price: 48,
        ret: -0.1,
        multiple: null,
        unitsPerHour: 130,
        rangePos: 0.02,
        pctRank: 0.5,
      },
      claim: { kind: 'range_low', value: 48, windowBuckets: 30, windowDays: 29 },
      significance: 0.8,
    }),
    fired_at: firedAt,
    window_end: '2026-11-25T00:00:00.000Z',
    ...overrides,
  };
}

/** The claims of the fixtures: three fired before the channel existed, two after. */
const QUEUED = [
  queuedRow('1', 11, '2026-11-26T09:00:00.000Z'),
  queuedRow('2', 12, '2026-11-26T10:00:00.000Z'),
  queuedRow('3', 13, '2026-11-26T11:00:00.000Z'),
  queuedRow('4', 14, '2026-11-26T18:00:00.000Z'),
  queuedRow('5', 15, '2026-11-26T19:00:00.000Z'),
];

/** The claims the channel of the fixtures may still receive. */
function receivable(): Array<Record<string, unknown>> {
  return QUEUED.filter(
    (row) => new Date(row.fired_at as string).getTime() >= CHANNEL_CREATED_AT.getTime(),
  );
}

/**
 * The rows a query about periods may read.
 *
 * The fake answers as Postgres would: a query that filters on
 * `period = ANY($2::text[])` reads the rows whose period it asked about, and a
 * query that asks about every period reads them all.
 */
function rowsOfPeriod(
  rows: Array<Record<string, unknown>>,
  sql: string,
  params: unknown[],
): Array<Record<string, unknown>> {
  if (!sql.includes('period = ANY')) return rows;

  const asked = Array.isArray(params[1]) ? (params[1] as string[]) : [];
  return rows.filter((row) => asked.includes(String(row.period)));
}

/**
 * Route the store's queries by their SQL.
 *
 * The store issues them concurrently, so a per-call sequence would be fragile;
 * matching on the statement keeps the fake readable.
 */
function route(
  options: {
    features?: Array<Record<string, unknown>>;
    featureDays?: Array<Record<string, unknown>>;
    inserted?: number;
    delivered?: Array<{
      item_id: string;
      last_delivered: string | null;
      delivered_today: string;
      hot_posted_today?: string;
    }>;
    expired?: number;
    queued?: Array<Record<string, unknown>>;
    signals?: Array<Record<string, unknown>>;
    hotStats?: Array<Record<string, unknown>>;
    hotLatest?: Date | null;
    itemNames?: Array<{ item_id: number; name: string }>;
  } = {},
): void {
  const {
    features = [],
    featureDays = [{ day: AS_OF, period: '30d' }],
    inserted = 1,
    delivered = [],
    expired = 0,
    signals = [],
    queued = receivable(),
    hotStats = [],
    hotLatest = new Date('2026-12-12T14:30:00.000Z'),
    itemNames = [],
  } = options;

  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (sql.includes('JOIN items i')) {
      const rows = rowsOfPeriod(features, sql, params);
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (sql.includes('AS day FROM item_features')) {
      const rows = rowsOfPeriod(featureDays, sql, params);
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (sql.includes('INSERT INTO insights')) {
      return Promise.resolve({ rows: [], rowCount: inserted });
    }
    if (sql.includes('SELECT count(*)')) {
      return Promise.resolve({ rows: [{ count: String(receivable().length) }], rowCount: 1 });
    }
    if (sql.includes('FROM insights i')) {
      return Promise.resolve({ rows: queued, rowCount: queued.length });
    }
    if (sql.includes('INSERT INTO insight_deliveries')) {
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (sql.includes('UPDATE insights')) {
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (sql.includes('DELETE FROM insights')) {
      return Promise.resolve({ rows: [], rowCount: expired });
    }
    if (sql.includes('MAX(captured_at) AS captured_at')) {
      return Promise.resolve({ rows: [{ captured_at: hotLatest }], rowCount: 1 });
    }
    if (sql.includes('date_bin')) {
      return Promise.resolve({ rows: hotStats, rowCount: hotStats.length });
    }
    if (sql.includes('SELECT item_id, name FROM items')) {
      return Promise.resolve({ rows: itemNames, rowCount: itemNames.length });
    }
    if (sql.includes('FROM alert_cooldowns')) {
      return Promise.resolve({ rows: signals, rowCount: signals.length });
    }
    if (sql.includes('FROM insight_deliveries d')) {
      return Promise.resolve({ rows: delivered, rowCount: delivered.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

/** The `INSERT INTO insights` calls, as `[sql, params]`. */
function inserts(): Array<[string, unknown[]]> {
  return queryMock.mock.calls.filter(([sql]) =>
    String(sql).includes('INSERT INTO insights'),
  ) as Array<[string, unknown[]]>;
}

/** The SQL of the first call that carries the given text. */
function sqlOf(text: string): string {
  const call = queryMock.mock.calls.find(([sql]) => String(sql).includes(text));
  return String(call?.[0] ?? '');
}

beforeEach(() => {
  vi.clearAllMocks();
  resetScanGuard();
  resetHotGuard();
});

describe('InsightStore.produce', () => {
  it('queues the claims the features of the last completed day make', async () => {
    route({ features: [featureRow(11), featureRow(12)] });

    await expect(InsightStore.produce(NOW)).resolves.toEqual({ scanned: true, queued: 2 });

    const featuresSql = sqlOf('JOIN items i');
    expect(featuresSql).toContain('FROM item_features f');
    expect(featuresSql).toContain("f.method_version = 'v3'");
    expect(featuresSql).toContain('f.period = ANY($2::text[])');
    expect(queryMock.mock.calls.find(([sql]) => String(sql).includes('JOIN items i'))?.[1]).toEqual(
      [AS_OF, ['30d']],
    );
  });

  it('reads only the periods a card may claim about', async () => {
    route({ features: [featureRow(11), featureRow(12, { period: '1y' })] });

    await InsightStore.produce(NOW);

    const featuresSql = sqlOf('JOIN items i');
    expect(featuresSql).toContain('f.period = ANY($2::text[])');
    expect(queryMock.mock.calls.find(([sql]) => String(sql).includes('JOIN items i'))?.[1]).toEqual(
      [AS_OF, ['30d']],
    );
    expect(inserts().map(([, params]) => params[0])).toEqual([11]);
  });

  it('stores the claim, its score and the numbers the card prints', async () => {
    route({ features: [featureRow(11)] });

    await InsightStore.produce(NOW);

    const [[insertSql, params]] = inserts();
    expect(params[0]).toBe(11);
    expect(params[1]).toBe('history_position');
    expect(params[2]).toBe('range_low');
    expect(params[3] as number).toBeGreaterThan(0);
    expect(params[3] as number).toBeLessThanOrEqual(1);
    expect(params[4]).toContain('"kind":"range_low"');
    expect(params[4]).toContain('"name":"Item 11"');
    expect(params[5]).toEqual(NOW);
    expect(params[6]).toEqual(new Date(`${AS_OF}T00:00:00.000Z`));
    expect(insertSql).toContain(
      "ON CONFLICT (pattern, item_id) WHERE status = 'queued' DO NOTHING",
    );
  });

  it('holds a level claim back for three days', async () => {
    route({ features: [featureRow(11), featureRow(12, { price: '40' })] });

    await InsightStore.produce(NOW);

    const byPattern = new Map(inserts().map(([, params]) => [params[1], params[7]]));
    expect(byPattern.get('history_position')).toBe(72 * 3_600_000);
    expect(byPattern.get('timeline_event')).toBe(72 * 3_600_000);
  });

  it('keeps a move on a one-day cooldown, ready for the day one passes', () => {
    expect(cooldownMs('isolated_move')).toBe(24 * 3_600_000);
    expect(cooldownMs('volume_regime')).toBe(24 * 3_600_000);
    expect(cooldownMs('timeline_event')).toBe(72 * 3_600_000);
  });

  it('does not queue the same day twice', async () => {
    route({ features: [featureRow(11)] });

    await InsightStore.produce(NOW);
    const before = inserts().length;

    await expect(InsightStore.produce(NOW)).resolves.toEqual({ scanned: false, queued: 0 });
    expect(inserts()).toHaveLength(before);
  });

  it('does not mark the day done when the scan fails, so the next tick retries it', async () => {
    route({ features: [featureRow(11)] });
    const routed = queryMock.getMockImplementation()!;
    let failing = true;
    queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
      if (failing && String(sql).includes('JOIN items i'))
        return Promise.reject(new Error('db down'));
      return routed(sql, params);
    });

    await expect(InsightStore.produce(NOW)).rejects.toThrow('db down');

    failing = false;
    await expect(InsightStore.produce(NOW)).resolves.toEqual({ scanned: true, queued: 1 });
  });

  it('does not mark the day done when queueing it fails, so the next tick retries it', async () => {
    route({ features: [featureRow(11)] });
    const routed = queryMock.getMockImplementation()!;
    let failing = true;
    queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
      if (failing && String(sql).includes('INSERT INTO insights')) {
        return Promise.reject(new Error('db down'));
      }
      return routed(sql, params);
    });

    await expect(InsightStore.produce(NOW)).rejects.toThrow('db down');

    failing = false;
    await expect(InsightStore.produce(NOW)).resolves.toEqual({ scanned: true, queued: 1 });
  });

  it('queues nothing when the day carries no features', async () => {
    route({ features: [] });

    await expect(InsightStore.produce(NOW)).resolves.toEqual({ scanned: true, queued: 0 });
    expect(inserts()).toHaveLength(0);
  });
});

describe('InsightStore.scan', () => {
  it('returns the claims of the day without writing anything', async () => {
    route({ features: [featureRow(11), featureRow(12)] });

    const findings = await InsightStore.scan(new Date(`${AS_OF}T00:00:00.000Z`));

    expect(findings.map((finding) => finding.itemId)).toEqual([11, 12]);
    expect(findings[0].subject.name).toBe('Item 11');
    expect(inserts()).toHaveLength(0);
    expect(queryMock.mock.calls.some(([sql]) => /INSERT|UPDATE|DELETE/.test(String(sql)))).toBe(
      false,
    );
  });

  it('returns nothing when the day carries no features', async () => {
    route({ features: [] });

    await expect(InsightStore.scan(new Date(`${AS_OF}T00:00:00.000Z`))).resolves.toEqual([]);
  });
});

describe('InsightStore.undeliveredFor', () => {
  it('returns the queued claims with the numbers their card prints', async () => {
    route();

    const claimed = await InsightStore.undeliveredFor('20');

    expect(claimed.map((row) => row.id)).toEqual(['4', '5']);
    expect(claimed[0].pattern).toBe('history_position');
    expect(claimed[0].claim.kind).toBe('range_low');
    expect(claimed[0].subject.name).toBe('Item 14');
    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO'))).toBe(false);
    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes('UPDATE insights'))).toBe(
      false,
    );
  });

  it('dates a card by the day its numbers describe, not the moment it was queued', async () => {
    const row = queuedRow('9', 16, '2026-12-01T00:00:17.000Z', {
      window_end: '2026-11-30T00:00:00.000Z',
    });
    route({ queued: [row] });

    const [claim] = await InsightStore.undeliveredFor('20');
    const data = renderPublic(claim, claim.subject).embeds[0]!.toJSON();

    expect(data.title).toBe('Item 16 — 30 Nov');
  });

  it('never offers a claim older than the channel that would receive it', async () => {
    route();

    await InsightStore.undeliveredFor('20');

    const sql = sqlOf('FROM insights i');
    expect(sql).toContain('FROM insight_channels ic');
    expect(sql).toContain('ic.channel_id = $1::bigint');
  });
});

describe('InsightStore.pendingCount', () => {
  it('counts the claims a channel created in the middle can still receive', async () => {
    route();

    const pending = await InsightStore.pendingCount('20');
    const undelivered = await InsightStore.undeliveredFor('20');

    expect(pending).toBe(undelivered.length);
    expect(pending).toBe(2);
  });

  it('counts with the same predicate the claims are offered with', async () => {
    route();

    await InsightStore.pendingCount('20');

    const sql = sqlOf('SELECT count(*)');
    expect(sql).toContain('FROM insight_channels ic');
    expect(sql).toContain('ic.channel_id = $1::bigint');
    expect(sql).toContain('NOT EXISTS');
  });
});

describe('InsightStore.deliveryState', () => {
  it('reports when every item was last heard about and how many cards today took', async () => {
    route({
      delivered: [
        { item_id: '11', last_delivered: '2026-11-26T18:00:00.000Z', delivered_today: '1' },
        { item_id: '12', last_delivered: '2026-11-25T18:00:00.000Z', delivered_today: '0' },
      ],
    });

    const state = await InsightStore.deliveryState('20', NOW);

    expect(state.postedToday).toBe(1);
    expect(state.lastSentByItem.get(11)).toEqual(new Date('2026-11-26T18:00:00.000Z'));
    expect(state.lastSentByItem.get(12)).toEqual(new Date('2026-11-25T18:00:00.000Z'));
  });

  it('counts the cards of the UTC day, not of the last 24 hours', async () => {
    route({ delivered: [] });

    await InsightStore.deliveryState('20', NOW);

    const call = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('FROM insight_deliveries d'),
    );
    expect(call?.[1]).toEqual(['20', new Date('2026-11-27T00:00:00.000Z')]);
  });

  it('reads the quota and the cooldown from daily-tier deliveries only', async () => {
    route({ delivered: [] });

    await InsightStore.deliveryState('20', NOW);

    const sql = sqlOf('FROM insight_deliveries d');
    expect(sql).toContain("max(d.delivered_at) FILTER (WHERE i.tier = 'daily') AS last_delivered");
    expect(sql).toContain(
      "count(*) FILTER (WHERE d.delivered_at >= $2 AND i.tier = 'daily') AS delivered_today",
    );
    expect(sql).toContain("i.tier = 'hot') AS hot_posted_today");
  });

  it('stamps no daily cooldown for an item that only ever received hot cards', async () => {
    route({
      delivered: [
        { item_id: '11', last_delivered: null, delivered_today: '0', hot_posted_today: '2' },
      ],
    });

    const state = await InsightStore.deliveryState('20', NOW);

    expect(state.lastSentByItem.has(11)).toBe(false);
    expect(state.postedToday).toBe(0);
    expect(state.hotPostedToday).toBe(2);
  });

  it('keeps every count finite when a count column is absent', async () => {
    route({
      delivered: [
        { item_id: '11', last_delivered: '2026-11-26T18:00:00.000Z', delivered_today: '3' },
      ],
    });

    const state = await InsightStore.deliveryState('20', NOW);

    expect(Number.isFinite(state.postedToday)).toBe(true);
    expect(Number.isFinite(state.hotPostedToday)).toBe(true);
    expect(state.hotPostedToday).toBe(0);
  });
});

describe('InsightStore.markDelivered', () => {
  it('records the delivery and flips the first-receiver columns', async () => {
    await InsightStore.markDelivered('20', ['1', '2']);

    const insert = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO insight_deliveries'),
    );
    expect(insert?.[1]).toEqual([['1', '2'], '20']);

    const update = queryMock.mock.calls.find(([sql]) => String(sql).includes('UPDATE insights'));
    expect(update?.[1]).toEqual(['20', ['1', '2']]);
    expect(String(update?.[0])).toContain('COALESCE(sent_at');
  });

  it('writes nothing when the post carried no claims', async () => {
    await InsightStore.markDelivered('20', []);

    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('InsightStore housekeeping', () => {
  it('drops queued claims at the news horizon and sent rows only after the cooldown', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 4 });

    await expect(InsightStore.expire()).resolves.toBe(8);

    const [queued] =
      queryMock.mock.calls.find(([sql]) => String(sql).includes("status = 'queued'")) ?? [];
    const [sent] =
      queryMock.mock.calls.find(([sql]) => String(sql).includes("status = 'sent'")) ?? [];
    expect(String(queued)).toContain('fired_at <');
    expect(String(sent)).toContain('make_interval(secs => 259200)');
  });

  it('reports whether the features of a day are stored', async () => {
    route();

    await expect(InsightStore.hasFeatureDay(new Date(`${AS_OF}T00:00:00.000Z`))).resolves.toBe(
      true,
    );

    const call = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('AS day FROM item_features'),
    );
    expect(String(call?.[0])).toContain('period = ANY($2::text[])');
    expect(call?.[1]).toEqual([AS_OF, ['30d']]);
  });

  it('does not call a day built only for the weekly window a feature day', async () => {
    route({ featureDays: [{ day: AS_OF, period: '1y' }] });

    await expect(InsightStore.hasFeatureDay(new Date(`${AS_OF}T00:00:00.000Z`))).resolves.toBe(
      false,
    );
  });
});

describe('InsightStore.digestEchoes', () => {
  it('reads the guild signals of the days the claims describe', async () => {
    const day = new Date('2026-11-26T00:00:00.000Z');
    route({
      signals: [
        { item_id: 7, direction: 'down', last_signal_at: new Date('2026-11-26T23:00:00.000Z') },
      ],
    });

    await expect(InsightStore.digestEchoes('10', [{ itemId: 7, foundAt: day }])).resolves.toEqual([
      { itemId: 7, direction: 'down', day: new Date('2026-11-26T23:00:00.000Z') },
    ]);

    const sql = sqlOf('FROM alert_cooldowns');
    expect(sql).toContain('guild_id = $1::bigint');
    expect(sql).toContain("direction IN ('up', 'down')");
    const params = queryMock.mock.calls.find(([text]) =>
      String(text).includes('FROM alert_cooldowns'),
    )?.[1] as unknown[];
    expect(params).toEqual([
      '10',
      new Date('2026-11-26T00:00:00.000Z'),
      new Date('2026-11-27T00:00:00.000Z'),
    ]);
  });

  it('asks for nothing when there is no claim to compare', async () => {
    route({});

    await expect(InsightStore.digestEchoes('10', [])).resolves.toEqual([]);
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('InsightStore.produceHot', () => {
  /**
   * One hot-move statistics row, shaped as Postgres returns it.
   *
   * The return, median and IQR half-width arrive as numeric strings; the repository maps
   * them to numbers, and a flat item's zero return must stay a zero (not a
   * mover) or the cross-section scale collapses to nothing.
   */
  function hotStat(itemId: number, lastRet: number): Record<string, unknown> {
    return {
      item_id: itemId,
      last_ask: '115',
      last_at: new Date('2026-12-12T14:30:00.000Z'),
      last_ret: String(lastRet),
      prev_ask: '106',
      samples: 192,
      med: '0',
      iqr_half: '0.002',
    };
  }

  it('queues the hot claim the newest snapshots make, once per capture', async () => {
    route({
      hotStats: [
        hotStat(11, 0.0849),
        ...[-0.004, -0.003, -0.002, -0.001, 0.001, 0.002, 0.003, 0.004, 0.005, 0.006].map(
          (ret, index) => hotStat(12 + index, ret),
        ),
        // Fifteen flat items: their "0" returns are not moves and must not
        // enter the cross-section scale.
        ...Array.from({ length: 15 }, (_, index) => hotStat(30 + index, 0)),
      ],
      itemNames: [{ item_id: 11, name: 'Iron ore' }],
    });
    const now = new Date('2026-12-12T14:32:00.000Z');

    await expect(InsightStore.produceHot(now)).resolves.toEqual({
      scanned: true,
      queued: 1,
      stale: false,
    });
    await expect(InsightStore.produceHot(now)).resolves.toEqual({
      scanned: false,
      queued: 0,
      stale: false,
    });

    const calls = inserts();
    expect(calls).toHaveLength(1);
    const params = calls[0][1] as unknown[];
    expect(params[7]).toBe(4 * 3_600_000);
    expect(params[8]).toBe('hot');
    expect(sqlOf('date_bin').match(/::double precision/g) ?? []).toHaveLength(2);
    const score = params[3] as number;
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(1);
    const body = JSON.parse(String(params[4])) as {
      tier: string;
      subject: { name: string; context: unknown };
      claim: { kind: string };
    };
    expect(body.tier).toBe('hot');
    expect(body.subject.name).toBe('Iron ore');
    expect(body.subject.context).toBeNull();
    expect(body.claim.kind).toBe('sell_move');
  });

  it('does not mark the bucket done when queueing a hot claim fails, so the next tick rescans it', async () => {
    route({
      hotStats: [
        hotStat(11, 0.0849),
        ...[-0.004, -0.003, -0.002, -0.001, 0.001, 0.002, 0.003, 0.004, 0.005, 0.006].map(
          (ret, index) => hotStat(12 + index, ret),
        ),
      ],
      itemNames: [{ item_id: 11, name: 'Iron ore' }],
    });
    const routed = queryMock.getMockImplementation()!;
    let failing = true;
    queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
      if (failing && String(sql).includes('INSERT INTO insights')) {
        return Promise.reject(new Error('db down'));
      }
      return routed(sql, params);
    });
    const now = new Date('2026-12-12T14:32:00.000Z');

    await expect(InsightStore.produceHot(now)).rejects.toThrow('db down');

    failing = false;
    await expect(InsightStore.produceHot(now)).resolves.toEqual({
      scanned: true,
      queued: 1,
      stale: false,
    });
  });

  it('does not mark the capture done when the scan fails, so the next tick retries it', async () => {
    route({
      hotStats: [
        hotStat(11, 0.0849),
        ...[-0.004, -0.003, -0.002, -0.001, 0.001, 0.002, 0.003, 0.004, 0.005, 0.006].map(
          (ret, index) => hotStat(12 + index, ret),
        ),
      ],
      itemNames: [{ item_id: 11, name: 'Iron ore' }],
    });
    const routed = queryMock.getMockImplementation()!;
    let failing = true;
    queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
      if (failing && String(sql).includes('date_bin')) return Promise.reject(new Error('db down'));
      return routed(sql, params);
    });
    const now = new Date('2026-12-12T14:32:00.000Z');

    await expect(InsightStore.produceHot(now)).rejects.toThrow('db down');

    failing = false;
    await expect(InsightStore.produceHot(now)).resolves.toEqual({
      scanned: true,
      queued: 1,
      stale: false,
    });
  });

  it('scans a completed bucket once, however many captures land in it, and again when it rolls', async () => {
    const stats = [
      hotStat(11, 0.0849),
      ...[-0.004, -0.003, -0.002, -0.001, 0.001, 0.002, 0.003, 0.004, 0.005, 0.006].map(
        (ret, index) => hotStat(12 + index, ret),
      ),
    ];
    const names = [{ item_id: 11, name: 'Iron ore' }];

    route({
      hotStats: stats,
      itemNames: names,
      hotLatest: new Date('2026-12-12T14:30:00.000Z'),
    });
    await expect(
      InsightStore.produceHot(new Date('2026-12-12T14:32:00.000Z')),
    ).resolves.toMatchObject({ scanned: true });

    route({
      hotStats: stats,
      itemNames: names,
      hotLatest: new Date('2026-12-12T14:36:00.000Z'),
    });
    await expect(InsightStore.produceHot(new Date('2026-12-12T14:38:00.000Z'))).resolves.toEqual({
      scanned: false,
      queued: 0,
      stale: false,
    });

    route({
      hotStats: stats,
      itemNames: names,
      hotLatest: new Date('2026-12-12T14:45:00.000Z'),
    });
    await expect(
      InsightStore.produceHot(new Date('2026-12-12T14:46:00.000Z')),
    ).resolves.toMatchObject({ scanned: true });

    const untils = queryMock.mock.calls
      .filter(([sql]) => String(sql).includes('date_bin'))
      .map(([, params]) => (params as unknown[])[1]);
    expect(untils).toEqual([
      new Date('2026-12-12T14:30:00.000Z'),
      new Date('2026-12-12T14:45:00.000Z'),
    ]);
  });

  it('queues nothing when the newest snapshot is stale', async () => {
    route({ hotLatest: new Date('2026-12-12T13:00:00.000Z') });

    await expect(InsightStore.produceHot(new Date('2026-12-12T14:32:00.000Z'))).resolves.toEqual({
      scanned: false,
      queued: 0,
      stale: true,
    });
    expect(inserts()).toHaveLength(0);
    expect(sqlOf('date_bin')).toBe('');
  });

  it('counts the scan movers by the guard that dropped them', async () => {
    resetWindow();
    route({
      hotStats: [
        0.072, 0.074, 0.076, 0.078, 0.08, 0.082, 0.084, 0.086, 0.088, 0.09, 0.081, 0.079,
      ].map((ret, index) => ({ ...hotStat(11 + index, ret), iqr_half: '0' })),
    });

    await expect(InsightStore.produceHot(new Date('2026-12-12T14:32:00.000Z'))).resolves.toEqual({
      scanned: true,
      queued: 0,
      stale: false,
    });

    const counters = summarize().counters;
    expect(counters['insight.hot.movers']).toBe(12);
    expect(counters['insight.hot.rejected_flat_baseline']).toBe(12);
    expect(inserts()).toHaveLength(0);
  });

  it('keeps every spelling of a flat zero return out of the cross-section', async () => {
    for (const flat of ['0', '0.000', '-0', '0e3']) {
      (InsightStore as unknown as { lastHotBucket: string | null }).lastHotBucket = null;
      route({
        hotStats: [
          hotStat(11, 0.0849),
          ...[-0.004, -0.003, -0.002, -0.001, 0.001, 0.002, 0.003, 0.004, 0.005, 0.006].map(
            (ret, index) => hotStat(12 + index, ret),
          ),
          ...Array.from({ length: 15 }, (_, index) => ({
            ...hotStat(30 + index, 0),
            last_ret: flat,
          })),
        ],
        itemNames: [{ item_id: 11, name: 'Iron ore' }],
      });

      await expect(InsightStore.produceHot(new Date('2026-12-12T14:32:00.000Z'))).resolves.toEqual({
        scanned: true,
        queued: 1,
        stale: false,
      });
    }
  });

  it('revives the subject date when a queued hot row comes back from JSON', async () => {
    route({
      queued: [
        {
          id: '9',
          item_id: 11,
          pattern: 'sell_move',
          tier: 'hot',
          score: '0.58',
          body: JSON.stringify({
            tier: 'hot',
            significance: 0.9,
            claim: { kind: 'sell_move', ret: 0.08, robustZ: 5.4, crossZ: 6.1 },
            subject: {
              name: 'Iron ore',
              foundAt: '2026-12-12T14:30:00.000Z',
              price: 115,
              ret: 0.08,
              robustZ: 5.4,
              context: null,
            },
          }),
          fired_at: '2026-12-12T14:31:00.000Z',
          window_end: '2026-12-12T14:30:00.000Z',
        },
      ],
    });

    const got = await InsightStore.undeliveredHotFor('20');

    expect(got).toHaveLength(1);
    expect(got[0].foundAt).toBeInstanceOf(Date);
    expect(got[0].subject.foundAt).toBeInstanceOf(Date);
    expect(got[0].subject.foundAt.getUTCHours()).toBe(14);
    // A row queued before the subject carried its bucket width reads as today's bucket.
    expect(got[0].subject.windowMinutes).toBe(15);
  });
});
