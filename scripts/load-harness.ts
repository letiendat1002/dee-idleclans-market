/**
 * Measure what the alert dispatch tick actually costs, at several scales.
 *
 * A dev-only tool, run from the repo root against the dev database:
 *
 *   npx tsx scripts/load-harness.ts [--items 30,100,all] [--windows 24h,7d,30d]
 *
 * What it answers. The dispatch tick is one bulk read: the watchlist rows, the
 * latest quote per item, and one ask history per item inside the window. The
 * item ids are de-duplicated first, so the cost of the tick follows the number
 * of distinct watched items and the number of snapshot rows in the window --
 * not the number of guilds. This tool prints that curve, plus the one query
 * that does follow the guild count, so the next change is chosen on a number
 * instead of a guess.
 *
 * Read-only by construction: SELECT only, no transaction, no lock, no write of
 * any kind, so it is safe to run while the collector is writing snapshots.
 */
import { closePool, query } from '../src/db/pool.js';
import { SnapshotStore } from '../src/services/SnapshotStore.js';
import { WatchlistService } from '../src/services/WatchlistService.js';
import { createLogger } from '../src/utils/logger.js';
import { summarize } from '../src/utils/metrics.js';

const logger = createLogger('LOAD-HARNESS');

/** One row of the printed table. */
interface Measurement {
  items: number;
  windowHours: number;
  rows: number;
  historyMs: number;
  quotesMs: number;
  heapDeltaMb: number;
  rowsPerItem: number;
}

class UsageError extends Error {}

interface Options {
  itemCounts: number[];
  windowHours: number[];
  /** Whether the caller asked for every priced item. */
  all: boolean;
}

/** Read the value of a `--flag value` pair, or undefined. */
function flagValue(argv: string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  return value === undefined || value.startsWith('--') ? undefined : value;
}

function parseArgs(argv: string[]): Options {
  const rawItems = (flagValue(argv, '--items') ?? '30,100,all').split(',');
  const itemCounts: number[] = [];
  let all = false;
  for (const raw of rawItems) {
    const value = raw.trim();
    if (value === 'all') {
      all = true;
      continue;
    }
    const count = Number(value);
    if (!Number.isInteger(count) || count < 1) {
      throw new UsageError(`--items needs whole numbers or "all", not "${raw}"`);
    }
    itemCounts.push(count);
  }
  if (itemCounts.length === 0 && !all) throw new UsageError('--items needs at least one count');

  const rawWindows = (flagValue(argv, '--windows') ?? '24h,7d,30d').split(',');
  const windowHours: number[] = [];
  for (const raw of rawWindows) {
    const value = raw.trim();
    const match = /^(\d+)([hd])$/.exec(value);
    if (!match) throw new UsageError(`--windows needs "24h" or "7d", not "${raw}"`);
    const amount = Number(match[1]);
    windowHours.push(match[2] === 'd' ? amount * 24 : amount);
  }
  if (windowHours.length === 0) throw new UsageError('--windows needs at least one window');

  return { itemCounts, windowHours, all };
}

/**
 * The item ids that have a price inside the widest window asked for.
 *
 * The dispatch tick reads the items the servers actually watch, which are
 * items that traded; an id with no snapshot has no history to pull.
 */
async function liveItemIds(widestWindowHours: number): Promise<number[]> {
  const res = await query<{ item_id: number }>(
    `SELECT DISTINCT item_id FROM price_snapshots
     WHERE captured_at >= now() - ($1::int * interval '1 hour')
     ORDER BY item_id`,
    [widestWindowHours],
  );
  return res.rows.map((row) => row.item_id);
}

/** Measure one row of the table. */
async function measure(itemIds: number[], windowHours: number): Promise<Measurement> {
  const since = new Date(Date.now() - windowHours * 3_600_000);

  const heapBefore = process.memoryUsage().heapUsed;
  const historyStart = performance.now();
  const histories = await SnapshotStore.askHistories(itemIds, since);
  const historyMs = performance.now() - historyStart;

  const quotesStart = performance.now();
  await SnapshotStore.latestQuotesFor(itemIds);
  const quotesMs = performance.now() - quotesStart;

  let rows = 0;
  for (const prices of histories.values()) rows += prices.length;

  const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024;

  return {
    items: itemIds.length,
    windowHours,
    rows,
    historyMs,
    quotesMs,
    heapDeltaMb,
    rowsPerItem: itemIds.length === 0 ? 0 : rows / itemIds.length,
  };
}

function printTable(measurements: Measurement[]): void {
  const header = [
    'items'.padEnd(7),
    'window'.padEnd(8),
    'rows'.padStart(9),
    'history ms'.padStart(11),
    'ms/item'.padStart(9),
    'rows/item'.padStart(10),
    'quotes ms'.padStart(10),
    'heap MB'.padStart(8),
  ].join(' ');

  console.log(header);
  console.log('-'.repeat(header.length));

  for (const m of measurements) {
    const perItem = m.items === 0 ? 0 : m.historyMs / m.items;
    console.log(
      [
        String(m.items).padEnd(7),
        `${m.windowHours}h`.padEnd(8),
        String(m.rows).padStart(9),
        m.historyMs.toFixed(1).padStart(11),
        perItem.toFixed(2).padStart(9),
        m.rowsPerItem.toFixed(0).padStart(10),
        m.quotesMs.toFixed(1).padStart(10),
        m.heapDeltaMb.toFixed(1).padStart(8),
      ].join(' '),
    );
  }
}

async function main(): Promise<number> {
  let options: Options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(
        `${error.message}\nusage: npx tsx scripts/load-harness.ts [--items 30,100,all] ` +
          `[--windows 24h,7d,30d]`,
      );
      return 2;
    }
    throw error;
  }

  const widest = Math.max(...options.windowHours);
  const live = await liveItemIds(widest);
  if (live.length === 0) {
    console.error('no priced items in this database: the probe has nothing to measure');
    return 1;
  }

  const counts = [...options.itemCounts];
  if (options.all && !counts.includes(live.length)) counts.push(live.length);
  if (counts.length === 0) counts.push(live.length);

  console.log(
    `database: ${live.length} items priced inside ${widest}h; windows: ` +
      `${options.windowHours.map((h) => `${h}h`).join(', ')}`,
  );
  console.log('');

  const measurements: Measurement[] = [];
  for (const windowHours of options.windowHours) {
    for (const count of counts) {
      const ids = live.slice(0, Math.min(count, live.length));
      measurements.push(await measure(ids, windowHours));
    }
  }

  printTable(measurements);

  // The one query in the tick that follows the guild count.
  const listStart = performance.now();
  const watchlists = await WatchlistService.listAll();
  const listMs = performance.now() - listStart;
  console.log('');
  console.log(`watchlist rows: ${watchlists.length} in ${listMs.toFixed(1)} ms`);

  const registry = summarize();
  const sql = Object.entries(registry.durations).filter(([label]) => label.startsWith('sql.'));
  if (sql.length > 0) {
    console.log('');
    console.log('sql statements measured in this run:');
    for (const [label, summary] of sql) {
      console.log(
        `  ${label.slice(0, 68).padEnd(68)} max ${summary.maxMs.toFixed(1)} ms ` +
          `over ${summary.recorded} calls`,
      );
    }
  }

  return 0;
}

/** Run the measurement and leave the exit code to the shell. */
async function run(): Promise<void> {
  let code = 1;
  try {
    code = await main();
  } catch (error) {
    logger.error('the measurement stopped', {
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    try {
      await closePool();
    } catch (error) {
      logger.warn('the database connection did not close cleanly', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  process.exitCode = code;
}

void run();
