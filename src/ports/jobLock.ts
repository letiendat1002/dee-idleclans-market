/**
 * The lock a periodic job takes before it does its work.
 *
 * A port, not an implementation: the runner asks for a lock and never learns
 * that Postgres is what grants it. That is what keeps `src/jobs/` free of
 * `src/db/`, so the layer rule "jobs do not know the database" holds for the
 * one file every job goes through.
 */
export interface JobLock {
  /** Give the lock back, and end the session that held it. */
  release(): Promise<void>;
}

/** Grants one lock per job, across every process of a deployment. */
export interface JobLockProvider {
  /**
   * Take the lock of one job.
   *
   * Returns null when another process already holds it: the caller skips this
   * round instead of waiting for it.
   */
  acquire(jobName: string): Promise<JobLock | null>;
}
