/**
 * Prove the Phase 2 aggregate path returns exactly what the old series path did.
 *
 * Read-only. It reads the dev database, compares every priced item in every
 * window between the per-item series and the grouped aggregate, compares the
 * signal lists, and finally checks the aggregate query plan.
 *
 *   npx tsx scripts/verify-equivalence.ts [--windows 24h,7d,30d] [--out file]
 *
 * One mismatch exits non-zero; the JSON report is written to --out.
 */
import { writeFileSync } from 'node:fs';
import { closePool, query } from '../src/db/pool.js';
import {
  EMPTY_ASK_AGGREGATE,
  SIGNAL_CONFIG,
  detectSignals,
  type AskAggregate,
  type PriceSignal,
} from '../src/services/AlertEngine.js';
import { SnapshotStore } from '../src/services/SnapshotStore.js';
import { createLogger } from '../src/utils/logger.js';

const logger = createLogger('VERIFY-EQUIVALENCE');

interface Options {
  windows: number[];
  out: string | null;
}

interface Facts {
  count: number;
  sum: number;
  avg: number;
  lo: number;
  hi: number;
}

interface WindowReport {
  windowHours: number;
  items: number;
  seriesRows: number;
  aggregateRows: number;
  statsMismatches: number;
  signalMismatches: number;
  firstMismatch: string | null;
}

function flagValue(argv: string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  return value === undefined || value.startsWith('--') ? undefined : value;
}

function parseOptions(argv: string[]): Options {
  const raw = (flagValue(argv, '--windows') ?? '24h,7d,30d').split(',');
  const windows: number[] = [];
  for (const entry of raw) {
    const match = /^(\d+)([hd])$/.exec(entry.trim());
    if (!match) throw new Error(`--windows needs "24h" or "7d", not "${entry}"`);
    const amount = Number(match[1]);
    windows.push(match[2] === 'd' ? amount * 24 : amount);
  }
  return { windows, out: flagValue(argv, '--out') ?? null };
}

/** The facts the old JS path produced, kept here as the oracle. */
function factsOf(series: number[]): Facts {
  const asks = series.filter((ask) => ask > 0);
  if (asks.length === 0) return { count: 0, sum: 0, avg: 0, lo: 0, hi: 0 };
  let sum = 0;
  let lo = asks[0];
  let hi = asks[0];
  for (const ask of asks) {
    sum += ask;
    if (ask < lo) lo = ask;
    if (ask > hi) hi = ask;
  }
  return { count: asks.length, sum, avg: sum / asks.length, lo, hi };
}

function factsOfAggregate(aggregate: AskAggregate | undefined): Facts {
  if (aggregate === undefined || aggregate.count === 0) return factsOf([]);
  return {
    count: aggregate.count,
    sum: aggregate.sum,
    avg: aggregate.sum / aggregate.count,
    lo: aggregate.lo,
    hi: aggregate.hi,
  };
}

/** The pre-Phase-2 signal function, kept here as the oracle. */
function oldDetectSignals(
  inputs: Array<{
    itemId: number;
    currentAsk: number | null;
    askVolume: number | null;
    series: number[];
  }>,
): PriceSignal[] {
  const signals: PriceSignal[] = [];
  for (const input of inputs) {
    const { count, sum, lo, hi } = factsOf(input.series);
    if (input.currentAsk === null || input.currentAsk === 0) continue;
    if (input.askVolume === null || input.askVolume < SIGNAL_CONFIG.minAskVolume) continue;
    if (count < SIGNAL_CONFIG.minHistoryPoints) continue;
    const avgAsk = sum / count;
    const dev = (input.currentAsk - avgAsk) / avgAsk;
    if (Math.abs(dev) < SIGNAL_CONFIG.devThreshold) continue;
    if (lo === hi) continue;
    const position = (input.currentAsk - lo) / (hi - lo);
    if (!(position <= SIGNAL_CONFIG.positionEdge || position >= 1 - SIGNAL_CONFIG.positionEdge))
      continue;
    signals.push({
      itemId: input.itemId,
      direction: dev < 0 ? 'down' : 'up',
      dev,
      currentAsk: input.currentAsk,
      avgAsk,
      lo,
      hi,
      position,
      askVolume: input.askVolume,
    });
  }
  return signals;
}

function sameFacts(left: Facts, right: Facts): boolean {
  return (
    left.count === right.count &&
    Object.is(left.sum, right.sum) &&
    Object.is(left.avg, right.avg) &&
    Object.is(left.lo, right.lo) &&
    Object.is(left.hi, right.hi)
  );
}

function describeMismatch(itemId: number, oldFacts: Facts, newFacts: Facts): string {
  return `item ${itemId}: old=${JSON.stringify(oldFacts)} new=${JSON.stringify(newFacts)}`;
}

async function pricedItemIds(since: Date): Promise<number[]> {
  const res = await query<{ item_id: number }>(
    `SELECT DISTINCT item_id FROM price_snapshots
     WHERE captured_at >= $1 AND ask IS NOT NULL AND ask > 0
     ORDER BY item_id`,
    [since],
  );
  return res.rows.map((row) => row.item_id);
}

/**
 * Assert the grouped query still walks the time index, and report its actual
 * time. The aggregate query is repeated verbatim so a change in SnapshotStore
 * without a change here is itself visible in review.
 */
async function checkPlan(
  itemIds: number[],
  since: Date,
): Promise<{ indexScan: boolean; seqScan: boolean; executionMs: number | null; plan: string }> {
  const res = await query<{ 'QUERY PLAN': string }>(
    `EXPLAIN (ANALYZE, BUFFERS)
     SELECT item_id,
            COUNT(*)::int AS count,
            SUM(ask) AS sum,
            MIN(ask) AS lo,
            MAX(ask) AS hi
     FROM price_snapshots
     WHERE item_id = ANY($1) AND captured_at >= $2 AND ask IS NOT NULL AND ask > 0
     GROUP BY item_id`,
    [itemIds, since],
  );
  const plan = res.rows.map((row) => row['QUERY PLAN']).join('\n');
  const execution = /Execution Time: ([\d.]+) ms/.exec(plan);
  return {
    indexScan: /Index (Only )?Scan using idx_snapshots_time/.test(plan),
    seqScan: /Seq Scan on price_snapshots/.test(plan),
    executionMs: execution ? Number(execution[1]) : null,
    plan,
  };
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const maxHours = Math.max(...options.windows);
  const itemIds = await pricedItemIds(new Date(Date.now() - maxHours * 3_600_000));
  const quotes = await SnapshotStore.latestQuotesFor(itemIds);
  logger.info('equivalence run', { items: itemIds.length, windows: options.windows });

  const reports: WindowReport[] = [];
  let totalStatsMismatches = 0;
  let totalSignalMismatches = 0;
  let plan: Awaited<ReturnType<typeof checkPlan>> | null = null;

  for (const windowHours of options.windows) {
    const since = new Date(Date.now() - windowHours * 3_600_000);
    const seriesMap = await SnapshotStore.askHistories(itemIds, since);
    const aggregateMap = await SnapshotStore.askAggregates(itemIds, since);

    let statsMismatches = 0;
    let signalMismatches = 0;
    let firstMismatch: string | null = null;
    let seriesRows = 0;
    let aggregateRows = 0;

    const oldInputs: Array<{
      itemId: number;
      currentAsk: number | null;
      askVolume: number | null;
      series: number[];
    }> = [];
    const newInputs = [];

    for (const itemId of itemIds) {
      const series = seriesMap.get(itemId) ?? [];
      const aggregate = aggregateMap.get(itemId);
      seriesRows += series.length;
      aggregateRows += aggregate?.count ?? 0;

      const oldFacts = factsOf(series);
      const newFacts = factsOfAggregate(aggregate);
      if (!sameFacts(oldFacts, newFacts)) {
        statsMismatches += 1;
        firstMismatch ??= describeMismatch(itemId, oldFacts, newFacts);
      }

      const quote = quotes.get(itemId);
      oldInputs.push({
        itemId,
        currentAsk: quote?.ask ?? null,
        askVolume: quote?.askVolume ?? null,
        series,
      });
      newInputs.push({
        itemId,
        currentAsk: quote?.ask ?? null,
        askVolume: quote?.askVolume ?? null,
        askAggregate: aggregate ?? EMPTY_ASK_AGGREGATE,
      });
    }

    const oldSignals = oldDetectSignals(oldInputs);
    const newSignals = detectSignals(newInputs);
    if (JSON.stringify(oldSignals) !== JSON.stringify(newSignals)) {
      signalMismatches = 1;
      const oldIds = oldSignals.map((signal) => signal.itemId);
      const newIds = newSignals.map((signal) => signal.itemId);
      firstMismatch ??= `signals differ: old=${JSON.stringify(oldIds)} new=${JSON.stringify(newIds)}`;
    }

    const report: WindowReport = {
      windowHours,
      items: itemIds.length,
      seriesRows,
      aggregateRows,
      statsMismatches,
      signalMismatches,
      firstMismatch,
    };
    reports.push(report);
    totalStatsMismatches += statsMismatches;
    totalSignalMismatches += signalMismatches;
    logger.info('window compared', report);
  }

  if (options.windows.includes(24)) {
    const since = new Date(Date.now() - 24 * 3_600_000);
    plan = await checkPlan(itemIds, since);
    logger.info('aggregate plan', {
      indexScan: plan.indexScan,
      seqScan: plan.seqScan,
      executionMs: plan.executionMs,
    });
  }

  const report = {
    generatedAt: new Date().toISOString(),
    items: itemIds.length,
    reports,
    plan,
    verdict:
      totalStatsMismatches === 0 &&
      totalSignalMismatches === 0 &&
      plan !== null &&
      plan.indexScan &&
      !plan.seqScan
        ? 'PASS'
        : 'FAIL',
  };
  console.log(JSON.stringify(report, null, 2));
  if (options.out) writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`);
  if (report.verdict !== 'PASS') process.exitCode = 1;
}

main()
  .catch((err) => {
    logger.error('equivalence run failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exitCode = 1;
  })
  .finally(() => closePool());
