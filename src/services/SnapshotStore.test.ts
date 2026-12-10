import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool, query } from '../db/pool.js';
import { SnapshotStore } from './SnapshotStore.js';
import { detectSignals, type AskAggregate } from '../domain/AlertEngine.js';

/**
 * The item ids the test owns. They are far outside the catalogue and the
 * fixture is deleted again, so no real item is ever touched.
 */
const ITEM_ID = 999_001;
const OTHER_ITEM_ID = 999_002;
const ABSENT_ITEM_ID = 999_999;

/** The start of the window the test reads: every fixture row is pinned around it. */
const SINCE = new Date('2026-01-14T00:00:00Z');

/**
 * The rows of `ITEM_ID`: a price before the window, eight usable asks, a zero
 * ("no sell order") and a snapshot without an ask.
 */
const ITEM_ROWS: Array<[string, number | null]> = [
  ['2026-01-13T00:00:00Z', 999],
  ['2026-01-15T00:00:00Z', 100],
  ['2026-01-15T00:05:00Z', 150],
  ['2026-01-15T00:10:00Z', 0],
  ['2026-01-15T00:15:00Z', 120],
  ['2026-01-15T00:20:00Z', 90],
  ['2026-01-15T00:25:00Z', 110],
  ['2026-01-15T00:30:00Z', 130],
  ['2026-01-15T00:35:00Z', 140],
  ['2026-01-15T00:40:00Z', 105],
  ['2026-01-15T00:45:00Z', null],
];

/** The rows of `OTHER_ITEM_ID`: a second group, so one statement has two to answer. */
const OTHER_ROWS: Array<[string, number | null]> = [
  ['2026-01-15T00:00:00Z', 200],
  ['2026-01-15T00:05:00Z', 300],
];

/** The facts the signal used to derive from the prices themselves. */
function summarise(prices: number[]): AskAggregate {
  const usable = prices.filter((ask) => ask > 0);

  return {
    count: usable.length,
    sum: usable.reduce((sum, ask) => sum + ask, 0),
    lo: Math.min(...usable),
    hi: Math.max(...usable),
  };
}

async function clearTestRows(): Promise<void> {
  await query('DELETE FROM price_snapshots WHERE item_id = ANY($1::int[])', [
    [ITEM_ID, OTHER_ITEM_ID, ABSENT_ITEM_ID],
  ]);
}

async function insertRows(itemId: number, rows: Array<[string, number | null]>): Promise<void> {
  await query(
    `INSERT INTO price_snapshots (item_id, captured_at, ask, bid, ask_volume, bid_volume)
     SELECT $1, t.captured_at, t.ask, NULL, 5000, NULL
     FROM unnest($2::timestamptz[], $3::bigint[]) AS t(captured_at, ask)`,
    [itemId, rows.map(([at]) => new Date(at)), rows.map(([, ask]) => ask)],
  );
}

/** The aggregate of an item, or a failure when the window holds no row for it. */
function aggregateFor(aggregates: Map<number, AskAggregate>, itemId: number): AskAggregate {
  const aggregate = aggregates.get(itemId);
  if (aggregate === undefined) throw new Error(`no aggregate for item ${itemId}`);

  return aggregate;
}

describe('SnapshotStore.askAggregates', () => {
  beforeAll(async () => {
    await clearTestRows();
    await insertRows(ITEM_ID, ITEM_ROWS);
    await insertRows(OTHER_ITEM_ID, OTHER_ROWS);
  });

  afterAll(async () => {
    await clearTestRows();
    await pool.end();
  });

  it('summarises each item the same way the ask prices themselves do', async () => {
    const aggregates = await SnapshotStore.askAggregates([ITEM_ID, OTHER_ITEM_ID], SINCE);
    const histories = await SnapshotStore.askHistories([ITEM_ID, OTHER_ITEM_ID], SINCE);

    expect(aggregateFor(aggregates, ITEM_ID)).toEqual(summarise(histories.get(ITEM_ID) ?? []));
    expect(aggregateFor(aggregates, OTHER_ITEM_ID)).toEqual(
      summarise(histories.get(OTHER_ITEM_ID) ?? []),
    );
  });

  it('counts and sums the window, dropping the zero ask and the row before it', async () => {
    const aggregates = await SnapshotStore.askAggregates([ITEM_ID, OTHER_ITEM_ID], SINCE);

    // the zero, the null ask and 2026-01-13's 999 are not prices of this window
    expect(aggregateFor(aggregates, ITEM_ID)).toEqual({
      count: 8,
      sum: 945,
      lo: 90,
      hi: 150,
    });
    expect(aggregateFor(aggregates, OTHER_ITEM_ID)).toEqual({
      count: 2,
      sum: 500,
      lo: 200,
      hi: 300,
    });
  });

  it('leaves an item without a row in the window out of the map', async () => {
    const aggregates = await SnapshotStore.askAggregates([ITEM_ID, ABSENT_ITEM_ID], SINCE);

    expect(aggregates.has(ABSENT_ITEM_ID)).toBe(false);
    expect(aggregates.has(ITEM_ID)).toBe(true);
  });

  it('gives the signal engine the same facts as the ask prices do', async () => {
    const histories = await SnapshotStore.askHistories([ITEM_ID], SINCE);
    const aggregates = await SnapshotStore.askAggregates([ITEM_ID], SINCE);

    const fromPrices = detectSignals([
      {
        itemId: ITEM_ID,
        currentAsk: 160,
        askVolume: 5000,
        askAggregate: summarise(histories.get(ITEM_ID) ?? []),
      },
    ]);
    const fromAggregate = detectSignals([
      {
        itemId: ITEM_ID,
        currentAsk: 160,
        askVolume: 5000,
        askAggregate: aggregateFor(aggregates, ITEM_ID),
      },
    ]);

    expect(fromPrices).toEqual(fromAggregate);
    expect(fromPrices).toHaveLength(1);
    expect(fromPrices[0].avgAsk).toBe(945 / 8);
    expect(fromPrices[0].lo).toBe(90);
    expect(fromPrices[0].hi).toBe(150);
    expect(fromPrices[0].dev).toBeCloseTo((160 - 945 / 8) / (945 / 8), 12);
    expect(fromPrices[0].position).toBeCloseTo(70 / 60, 12);
  });

  it('asks the database nothing when it is handed no item', async () => {
    const aggregates = await SnapshotStore.askAggregates([], SINCE);

    expect(aggregates.size).toBe(0);
  });
});
