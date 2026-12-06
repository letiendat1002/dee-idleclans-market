/**
 * In-process performance counters, summarised into one log line per window.
 *
 * The bot had no request profiler, so a performance claim had nothing to stand
 * on: the numbers in the docs came from a `psql` session or a timer on a
 * laptop. This module is the other half of "measure first" — every hot path
 * records its own duration and the report says what the process actually did
 * during the window.
 *
 * Three rules keep it free of surprises:
 *
 * - Nothing here throws. A broken measurement must not break a command.
 * - Every collection is bounded: a label keeps at most `SAMPLE_CAP` samples and
 *   the registry keeps at most `LABEL_CAP` labels, so a process that runs for
 *   months cannot grow a map it never prunes.
 * - The window resets on every report, so a number always describes the time
 *   since the last line, not all of history.
 */

import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';

import { createLogger } from './logger.js';

const logger = createLogger('PERF');

/** How many samples one label keeps, so a percentile describes recent history. */
const SAMPLE_CAP = 512;

/** How many labels the registry keeps; a new label past the cap is dropped. */
const LABEL_CAP = 64;

/** How many characters one SQL statement's text becomes a label. */
const SQL_LABEL_CHARS = 64;

/** Reads a clock. Tests inject one so no assertion depends on wall time. */
export type Clock = () => number;

interface DurationState {
  samples: number[];
  recorded: number;
  totalMs: number;
  maxMs: number;
}

const durations = new Map<string, DurationState>();
const counters = new Map<string, number>();
let droppedLabels = 0;
let loopDelay: IntervalHistogram | null = null;

/**
 * One measured duration, as the report shows it.
 */
export interface DurationSummary {
  /** How many times the label was recorded in this window. */
  recorded: number;
  /** How many samples the percentile figures were computed from. */
  kept: number;
  totalMs: number;
  maxMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
}

/**
 * Everything one window holds.
 */
export interface MetricsSnapshot {
  durations: Record<string, DurationSummary>;
  counters: Record<string, number>;
  droppedLabels: number;
}

/**
 * The nearest-rank percentile of an ascending list.
 *
 * Nearest rank, not interpolation: a percentile of a handful of samples is a
 * sample that really happened, and the report says how many were kept.
 */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  const index = Math.min(Math.max(rank - 1, 0), sorted.length - 1);
  return sorted[index];
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Record how long one operation took.
 *
 * A negative or non-finite duration is ignored: it means a clock went
 * backwards, and a nonsense number is worse than no number.
 */
export function recordDuration(label: string, ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return;

  let state = durations.get(label);
  if (!state) {
    if (durations.size >= LABEL_CAP) {
      droppedLabels += 1;
      return;
    }
    state = { samples: [], recorded: 0, totalMs: 0, maxMs: 0 };
    durations.set(label, state);
  }

  state.recorded += 1;
  state.totalMs += ms;
  if (ms > state.maxMs) state.maxMs = ms;
  state.samples.push(ms);
  if (state.samples.length > SAMPLE_CAP) state.samples.shift();
}

/**
 * Count one event.
 */
export function recordCount(label: string, by = 1): void {
  if (!Number.isFinite(by)) return;

  const current = counters.get(label);
  if (current === undefined) {
    if (counters.size >= LABEL_CAP) {
      droppedLabels += 1;
      return;
    }
    counters.set(label, by);
    return;
  }
  counters.set(label, current + by);
}

/**
 * The window as the report shows it.
 */
export function summarize(): MetricsSnapshot {
  const snapshot: MetricsSnapshot = { durations: {}, counters: {}, droppedLabels };

  for (const [label, state] of durations) {
    const sorted = [...state.samples].sort((a, b) => a - b);
    snapshot.durations[label] = {
      recorded: state.recorded,
      kept: sorted.length,
      totalMs: round(state.totalMs),
      maxMs: round(state.maxMs),
      p50Ms: round(percentile(sorted, 50)),
      p95Ms: round(percentile(sorted, 95)),
      p99Ms: round(percentile(sorted, 99)),
    };
  }

  for (const [label, value] of counters) {
    snapshot.counters[label] = value;
  }

  return snapshot;
}

/**
 * Empty the window. The next report describes only what happens after this.
 */
export function resetWindow(): void {
  durations.clear();
  counters.clear();
  droppedLabels = 0;
}

/**
 * A short, stable name for one SQL statement.
 *
 * The text is the only label available at the one place every query passes
 * through, so it is normalised here instead of making every call site name
 * its own statement.
 */
export function sqlLabel(sql: string): string {
  const flat = sql.replace(/\s+/g, ' ').trim();
  return flat.length <= SQL_LABEL_CHARS ? flat : flat.slice(0, SQL_LABEL_CHARS);
}

/**
 * A stable name for one upstream path.
 *
 * The numbers in a path are item ids, so they become one placeholder: without
 * it every item would be its own label and the registry would fill with noise.
 */
export function pathLabel(path: string): string {
  return path.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

/**
 * The response methods this module measures.
 *
 * A structural type with every member optional: a chat command answers with
 * `reply`, an autocomplete answers with `respond`, and a modal answers with
 * `editReply`. The measurement never looks at the arguments.
 */
export interface Measurable {
  deferReply?: (...args: never[]) => Promise<unknown>;
  reply?: (...args: never[]) => Promise<unknown>;
  editReply?: (...args: never[]) => Promise<unknown>;
  followUp?: (...args: never[]) => Promise<unknown>;
  respond?: (...args: never[]) => Promise<unknown>;
}

/**
 * Wrap one method so the report knows how long it took.
 *
 * The cast keeps the original signature: the wrapper forwards the arguments
 * untouched and resolves with the original result, so the call sites cannot
 * tell the difference.
 */
function timed<F extends (...args: never[]) => Promise<unknown>>(
  method: F,
  kind: string,
  onDone: (elapsedMs: number) => void,
  now: Clock,
): F {
  const wrapped = async (...args: Parameters<F>): Promise<Awaited<ReturnType<F>>> => {
    const started = now();
    try {
      // The constraint erases the return type, so the result is asserted back
      // to the type the wrapped method already had.
      return (await method(...args)) as Awaited<ReturnType<F>>;
    } finally {
      const elapsed = now() - started;
      recordDuration(`rest.${kind}`, elapsed);
      onDone(elapsed);
    }
  };
  return wrapped as F;
}

/**
 * Measure how long an interaction took to be answered.
 *
 * Two clocks, because Discord measures two: the first response is the
 * acknowledgement, which has a three second deadline, and the last one is the
 * answer the player reads. The wrapper keeps the original methods in place and
 * only adds the measurement.
 *
 * @param interaction - the interaction whose response methods are wrapped
 * @param label - the command or component name the report groups by
 * @param startedAt - the clock reading when the interaction arrived
 * @param now - the clock to read; injected so a test can drive it
 */
export function instrumentInteraction(
  interaction: Measurable,
  label: string,
  startedAt: number,
  now: Clock = () => performance.now(),
): void {
  let answered = false;

  const answer = (kind: 'ack' | 'final'): void => {
    recordDuration(`${kind}.${label}`, now() - startedAt);
  };

  const acknowledge = (): void => {
    if (answered) return;
    answered = true;
    answer('ack');
  };

  const complete = (): void => {
    if (!answered) {
      answered = true;
      answer('ack');
    }
    answer('final');
  };

  if (interaction.deferReply) {
    const original = interaction.deferReply.bind(interaction);
    interaction.deferReply = timed(original, 'defer', acknowledge, now);
  }

  if (interaction.reply) {
    const original = interaction.reply.bind(interaction);
    interaction.reply = timed(original, 'reply', complete, now);
  }

  if (interaction.editReply) {
    const original = interaction.editReply.bind(interaction);
    interaction.editReply = timed(original, 'edit', complete, now);
  }

  if (interaction.followUp) {
    const original = interaction.followUp.bind(interaction);
    interaction.followUp = timed(original, 'follow', complete, now);
  }

  if (interaction.respond) {
    const original = interaction.respond.bind(interaction);
    interaction.respond = timed(original, 'respond', acknowledge, now);
  }
}

/**
 * What the process itself is using.
 */
export interface ProcessReport {
  rssMb: number;
  heapUsedMb: number;
  externalMb: number;
  arrayBuffersMb: number;
  eventLoopP99Ms: number | null;
}

/**
 * The process footprint and how late the event loop ran.
 *
 * The histogram is created on first use, because `monitorEventLoopDelay` keeps
 * a timer of its own.
 */
export function processReport(): ProcessReport {
  if (!loopDelay) {
    loopDelay = monitorEventLoopDelay({ resolution: 20 });
    loopDelay.enable();
  }

  const usage = process.memoryUsage();
  return {
    rssMb: round(usage.rss / 1024 / 1024),
    heapUsedMb: round(usage.heapUsed / 1024 / 1024),
    externalMb: round(usage.external / 1024 / 1024),
    arrayBuffersMb: round(usage.arrayBuffers / 1024 / 1024),
    eventLoopP99Ms: round(loopDelay.percentile(99) / 1e6),
  };
}

/**
 * How the report is written out.
 */
export interface ReportOptions {
  intervalMs?: number;
  log?: (summary: Record<string, unknown>) => void;
}

/**
 * Log one summary line per window.
 *
 * The returned function stops the reporting; the caller wires it to the same
 * shutdown path that closes the pool and the client, so a stopping process
 * does not keep a timer alive.
 */
export function startReporter(options: ReportOptions = {}): () => void {
  const configured = options.intervalMs ?? Number(process.env.PERF_REPORT_MS ?? 5 * 60_000);
  // A broken interval must not turn the report into a busy loop.
  const intervalMs = Number.isFinite(configured) && configured >= 1_000 ? configured : 5 * 60_000;
  const log =
    options.log ??
    ((summary: Record<string, unknown>) => {
      logger.info('performance summary', summary);
    });

  const timer = setInterval(() => {
    log({ windowMs: intervalMs, ...summarize(), process: processReport() });
    resetWindow();
  }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();

  return () => {
    clearInterval(timer);
  };
}
