/**
 * Measure the hot patterns against the real sell-price history, before anything posts.
 *
 * A dev-only tool, run from the repo root with the dev database exported:
 *
 *   npx tsx scripts/insight-hot-measure.ts [--days 28]
 *
 * Read-only by construction: one `SELECT` of the bucketed ask series,
 * no transaction, no lock, no write. The repo `.env` points at production, so
 * `DATABASE_URL` must be exported by the caller before this runs.
 *
 * The replay walks every 15-minute bucket boundary (sampled every second one)
 * and, at each tick, builds the same statistics the production detector reads:
 * the newest bucket's return beside the median and IQR half-width of the
 * trailing 48-hour returns. A cell is judged by the floors fixed before this sweep ran (private
 * plan `tasks/market-insights-live`): at least 20 firings, lift@1 at least 2
 * against the base rate of all eligible item-ticks, and a median retention@1
 * of at least 0.5 (the price level kept at least half the claimed move one
 * bucket later, measured from the bucket before the move). A breakout cell was
 * measured the same way in the first run and failed lift (1.00x on 834
 * firings), so it is not shipped; see the private plan outcome.
 */
import { closePool, pool } from '../src/db/pool.js';
import { median } from '../src/domain/insight/stats.js';
import {
  HOT_BUCKET_MINUTES,
  detectHotMoves,
  type HotMoveStat,
} from '../src/domain/insight/hotPatterns.js';

/** One 15-minute bucket of one item: the last sell price of the bucket. */
interface BucketPoint {
  bk: number;
  ask: number;
}

/** One item's whole bucketed series, oldest first. */
interface Series {
  itemId: number;
  points: BucketPoint[];
  /** returns[i] is the return ending at points[i]; index 0 is null. */
  rets: Array<number | null>;
}

/** How often the replay samples ticks: every second 15-minute bucket. */
const TICK_STRIDE = 2;

/** The trailing baseline a move is read against, in milliseconds (48 hours). */
const BASELINE_MS = 48 * 3_600_000;

/** The move threshold combinations the sweep reads, around the shipped (8, 5). */
const MOVE_COMBOS: Array<{ moveZMin: number; crossZMin: number }> = [
  { moveZMin: 6, crossZMin: 4 },
  { moveZMin: 8, crossZMin: 4 },
  { moveZMin: 8, crossZMin: 5 },
  { moveZMin: 10, crossZMin: 5 },
  { moveZMin: 6, crossZMin: 5 },
  { moveZMin: 10, crossZMin: 4 },
  { moveZMin: 8, crossZMin: 6 },
  { moveZMin: 10, crossZMin: 6 },
  { moveZMin: 12, crossZMin: 6 },
];

/** What one threshold combination left behind. */
interface MoveAgg {
  findings: number;
  held: [number, number, number];
  heldN: [number, number, number];
  retentions: number[];
}

/** Half the interquartile range, interpolated as Postgres `percentile_cont` does. */
function iqrHalf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const pct = (q: number): number => {
    const rank = q * (sorted.length - 1);
    const lo = Math.floor(rank);
    const hi = Math.ceil(rank);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
  };
  return (pct(0.75) - pct(0.25)) / 2;
}

/** Ahead one observed bucket: does the claimed move keep half its size? */
function retainsHalf(from: number, to: number, claimedRet: number): boolean {
  if (claimedRet === 0) return false;
  const cum = to / from - 1;
  return Math.sign(cum) === Math.sign(claimedRet) && Math.abs(cum) >= Math.abs(claimedRet) / 2;
}

/** The days a `--days` argument names, or the default window. */
function daysArg(argv: string[]): number {
  const flag = argv.indexOf('--days');
  const value = flag >= 0 ? Number(argv[flag + 1]) : 28;
  return Number.isFinite(value) && value > 0 ? value : 28;
}

/**
 * Load the bucketed ask series of the last `days` days, one SELECT.
 *
 * The pool's 15-second statement timeout guards the bot, not a measurement:
 * this dev-only process raises it for its own session and exits after.
 */
async function loadSeries(days: number): Promise<Series[]> {
  const client = await pool.connect();
  let res;
  try {
    await client.query("SET statement_timeout = '600s'");
    res = await client.query<{ item_id: number; bk: Date | string; ask: string | number }>(
      `SELECT item_id, bk, ask FROM (
         SELECT DISTINCT ON (item_id, date_bin(make_interval(secs => $2 * 60), captured_at, TIMESTAMPTZ '2000-01-01'))
                item_id,
                date_bin(make_interval(secs => $2 * 60), captured_at, TIMESTAMPTZ '2000-01-01') AS bk,
                ask
         FROM price_snapshots
         WHERE captured_at >= NOW() - ($1 * INTERVAL '1 day') AND ask > 0
         ORDER BY item_id, bk, captured_at DESC
       ) s
       ORDER BY item_id, bk`,
      [days, HOT_BUCKET_MINUTES],
    );
  } finally {
    client.release();
  }

  const byItem = new Map<number, Series>();
  for (const row of res.rows) {
    let series = byItem.get(row.item_id);
    if (!series) {
      series = { itemId: row.item_id, points: [], rets: [] };
      byItem.set(row.item_id, series);
    }
    const bk = row.bk instanceof Date ? row.bk.getTime() : new Date(row.bk).getTime();
    series.points.push({ bk, ask: Number(row.ask) });
  }
  for (const series of byItem.values()) {
    series.rets = series.points.map((point, index) =>
      index === 0 ? null : point.ask / series.points[index - 1].ask - 1,
    );
  }
  return [...byItem.values()];
}

/** The index of the last point at or before `tick`, or -1. */
function pointerAt(series: Series, tick: number): number {
  const points = series.points;
  let lo = 0;
  let hi = points.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (points[mid].bk <= tick) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** The first point index whose bucket is after `tick - span`. */
function windowStart(series: Series, tick: number, spanMs: number): number {
  const points = series.points;
  const from = tick - spanMs;
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (points[mid].bk <= from) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Replay the whole window and print the sweep. */
async function main(): Promise<void> {
  const days = daysArg(process.argv);
  const all = await loadSeries(days);
  const ticks = [...new Set(all.flatMap((series) => series.points.map((point) => point.bk)))].sort(
    (a, b) => a - b,
  );
  const sampled = ticks.filter((_, index) => index % TICK_STRIDE === 0);
  const spanDays = ticks.length > 0 ? (ticks[ticks.length - 1] - ticks[0]) / 86_400_000 : 0;

  const moveAggs = MOVE_COMBOS.map((): MoveAgg => ({
    findings: 0,
    held: [0, 0, 0],
    heldN: [0, 0, 0],
    retentions: [],
  }));
  let eligible = 0;
  let baseHeld1 = 0;

  for (let tickIndex = 0; tickIndex < sampled.length; tickIndex += 1) {
    const tick = sampled[tickIndex];
    const stats: HotMoveStat[] = [];
    const pointers = new Map<number, number>();

    for (const series of all) {
      const pointer = pointerAt(series, tick);
      if (pointer < 1) continue;
      pointers.set(series.itemId, pointer);

      const start = windowStart(series, tick, BASELINE_MS);
      const trailing: number[] = [];
      for (let index = Math.max(start, 1); index <= pointer; index += 1) {
        const ret = series.rets[index];
        if (ret !== null) trailing.push(ret);
      }
      const measured = trailing.length >= 20;
      stats.push({
        itemId: series.itemId,
        lastAsk: series.points[pointer].ask,
        prevAsk: series.points[pointer - 1].ask,
        lastAt: new Date(series.points[pointer].bk),
        lastRet: series.rets[pointer],
        samples: trailing.length,
        medianRet: measured ? median(trailing) : 0,
        scaleHalf: measured ? iqrHalf(trailing) : 0,
      });

      if (measured && series.rets[pointer] !== null && pointer + 1 < series.points.length) {
        eligible += 1;
        const ret = series.rets[pointer] as number;
        // Level retention: did the price keep at least half of the move that
        // ended at this bucket, measured from the bucket before the move?
        if (retainsHalf(series.points[pointer - 1].ask, series.points[pointer + 1].ask, ret)) {
          baseHeld1 += 1;
        }
      }
    }

    for (let combo = 0; combo < MOVE_COMBOS.length; combo += 1) {
      const agg = moveAggs[combo];
      const thresholds = MOVE_COMBOS[combo];
      const findings = detectHotMoves(stats, {
        moveZMin: thresholds.moveZMin,
        crossZMin: thresholds.crossZMin,
        minSamples: 20,
      });
      for (const finding of findings) {
        const series = all.find((entry) => entry.itemId === finding.itemId);
        const pointer = pointers.get(finding.itemId);
        if (!series || pointer === undefined || finding.claim.kind !== 'sell_move') continue;
        agg.findings += 1;
        const from = series.points[pointer - 1].ask;
        for (const [slot, ahead] of [1, 2, 4].entries()) {
          const target = series.points[pointer + ahead];
          if (!target) continue;
          agg.heldN[slot] += 1;
          if (retainsHalf(from, target.ask, finding.claim.ret)) agg.held[slot] += 1;
          if (ahead === 1)
            agg.retentions.push(Math.abs(target.ask / from - 1) / Math.abs(finding.claim.ret));
        }
      }
    }
  }

  const daysMeasured = Math.max(spanDays, 1);
  const baseRate = eligible > 0 ? baseHeld1 / eligible : 0;
  console.log(
    `items ${all.length} · ticks ${sampled.length} (every ${TICK_STRIDE * 15} min) · span ${spanDays.toFixed(1)} days · eligible item-ticks ${eligible}`,
  );
  console.log('');
  console.log('moveZ crossZ  fires/day  held@1  held@2  held@4  lift@1  retention@1  gate');
  for (let combo = 0; combo < MOVE_COMBOS.length; combo += 1) {
    const agg = moveAggs[combo];
    const thresholds = MOVE_COMBOS[combo];
    const share = (held: number, total: number): string =>
      total > 0 ? `${Math.round((held / total) * 100)}%` : 'n/a';
    const held1 = agg.heldN[0] > 0 ? agg.held[0] / agg.heldN[0] : 0;
    const lift = baseRate > 0 ? held1 / baseRate : 0;
    const retention = agg.retentions.length > 0 ? median(agg.retentions) : 0;
    const pass = agg.findings >= 20 && lift >= 2 && retention >= 0.5 ? 'PASS' : 'FAIL';
    console.log(
      `${thresholds.moveZMin}    ${thresholds.crossZMin}    ${(agg.findings / daysMeasured).toFixed(2)}      ${share(agg.held[0], agg.heldN[0])}   ${share(agg.held[1], agg.heldN[1])}   ${share(agg.held[2], agg.heldN[2])}   ${lift.toFixed(2)}x    ${retention.toFixed(2)}        ${pass} (${agg.findings} firings)`,
    );
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
