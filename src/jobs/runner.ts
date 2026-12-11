/**
 * The one runner of every periodic job.
 *
 * A job that runs every minute must not run twice: a second replica of the
 * bot would send every DM, post every digest and every card twice. The runner
 * takes one Postgres advisory lock per job, so only one process of the
 * deployment works on a job at a time, and it keeps an in-process slot so a
 * slow round cannot overlap the next one.
 *
 * The runner knows nothing about Postgres: the lock arrives through the port,
 * so `src/jobs/` stays free of `src/db/`.
 */
import type { JobLock, JobLockProvider } from '../ports/jobLock.js';
import { errorMessage } from '../utils/errors.js';
import { createLogger } from '../utils/logger.js';
import { recordCount } from '../utils/metrics.js';

const logger = createLogger('JOBS');

/** How long a job may run before the runner stops waiting for it. */
const DEFAULT_TIMEOUT_MS = 10 * 60_000;

/** What one run of a job did. */
export type JobOutcome = 'ran' | 'skipped' | 'failed' | 'timeout';

/** The knobs one job may override. */
export interface JobOptions {
  /** How long the work may take before the runner gives up waiting for it. */
  timeoutMs?: number;
}

/** What one run of a job did, and how long it took. */
export interface JobResult {
  outcome: JobOutcome;
  durationMs: number;
}

/** The jobs that are running right now, so a slow round cannot overlap. */
const inFlight = new Set<string>();

/** The lock provider; the composition root sets it before the jobs start. */
let lockProvider: JobLockProvider | null = null;
let warnedNoProvider = false;

/** The lock a job runs with when no provider is configured. */
const NO_LOCK: JobLock = { release: async () => {} };

/** The error the runner raises when a job runs past its budget. */
class JobTimeoutError extends Error {
  constructor(jobName: string) {
    super(`job "${jobName}" ran past its budget`);
    this.name = 'JobTimeoutError';
  }
}

/**
 * Give the runner its lock provider.
 *
 * The composition root calls this once, before the jobs start: the runner
 * itself must not import `src/db/`, or the layer rule "jobs do not know the
 * database" would be broken by the one file every job goes through.
 */
export function setJobLockProvider(provider: JobLockProvider | null): void {
  lockProvider = provider;
  warnedNoProvider = false;
}

/**
 * The lock of one job.
 *
 * Returns null when another process holds it: the caller skips this round.
 * Without a configured provider the job runs with an empty lock.
 */
async function acquireLock(name: string): Promise<JobLock | null> {
  if (lockProvider === null) {
    if (!warnedNoProvider) {
      warnedNoProvider = true;
      logger.warn('job runs without a lock, no provider is configured', { job: name });
    }
    return NO_LOCK;
  }

  return lockProvider.acquire(name);
}

/**
 * Run one job under its lock.
 *
 * The job is skipped when it is already running in this process or when
 * another process holds its lock. The work itself is never re-thrown at the
 * scheduler: a failing job is reported here, so the scheduler only ever sees
 * a settled promise.
 */
export async function runJob(
  name: string,
  work: () => Promise<void>,
  options: JobOptions = {},
): Promise<JobResult> {
  if (inFlight.has(name)) {
    logger.warn('job skipped, the previous run is still going', { job: name });
    recordCount(`job.${name}.skipped`);
    return { outcome: 'skipped', durationMs: 0 };
  }

  inFlight.add(name);

  let lock: JobLock;
  try {
    const taken = await acquireLock(name);
    if (taken === null) {
      logger.warn('job skipped, another process holds the lock', { job: name });
      recordCount(`job.${name}.skipped`);
      inFlight.delete(name);
      return { outcome: 'skipped', durationMs: 0 };
    }
    lock = taken;
  } catch (err) {
    logger.error('job lock could not be taken', { job: name, error: errorMessage(err) });
    recordCount(`job.${name}.failed`);
    inFlight.delete(name);
    return { outcome: 'failed', durationMs: 0 };
  }

  const release = async (): Promise<void> => {
    inFlight.delete(name);
    try {
      await lock.release();
    } catch (err) {
      logger.error('job lock could not be released', { job: name, error: errorMessage(err) });
    }
  };

  const started = performance.now();
  const workPromise = (async () => work())();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let timer: NodeJS.Timeout | undefined;
  let outcome: JobOutcome;
  try {
    await Promise.race([
      workPromise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new JobTimeoutError(name)), timeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
    outcome = 'ran';
  } catch (err) {
    if (err instanceof JobTimeoutError) {
      outcome = 'timeout';
      logger.error('job timed out', { job: name, timeoutMs });
    } else {
      outcome = 'failed';
      logger.error('job failed', { job: name, error: errorMessage(err) });
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  const durationMs = performance.now() - started;
  recordCount(`job.${name}.${outcome === 'ran' ? 'ok' : outcome}`);
  // The duration registry is full of SQL labels, so the wall time of a job
  // rides in the counter registry, which has room for it.
  recordCount(`job.${name}.duration_ms`, durationMs);

  if (outcome === 'timeout') {
    // The work is still running: the lock and the slot stay until it settles,
    // so the next round cannot start the same job a second time.
    void workPromise
      .catch((err: unknown) => {
        logger.error('job failed after its timeout', { job: name, error: errorMessage(err) });
      })
      .finally(release);
  } else {
    await release();
  }

  return { outcome, durationMs };
}
