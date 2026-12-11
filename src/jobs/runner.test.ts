import { describe, it, expect, vi, beforeEach } from 'vitest';

const { logger, recordCount } = vi.hoisted(() => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  recordCount: vi.fn(),
}));

vi.mock('../utils/logger.js', () => ({
  createLogger: () => logger,
}));

vi.mock('../utils/metrics.js', () => ({
  recordCount,
  recordDuration: vi.fn(),
}));

import { runJob, setJobLockProvider } from './runner.js';
import type { JobLock } from '../ports/jobLock.js';

/** A lock that counts how often it was given back. */
function fakeLock(): JobLock & { releases: number } {
  const lock: JobLock & { releases: number } = {
    releases: 0,
    async release() {
      lock.releases += 1;
    },
  };
  return lock;
}

/** A promise that only ends when the test says so. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

beforeEach(() => {
  vi.clearAllMocks();
  setJobLockProvider(null);
});

describe('runJob', () => {
  it('runs the work, takes the lock of the job and gives it back', async () => {
    const lock = fakeLock();
    const acquire = vi.fn(async () => lock);
    setJobLockProvider({ acquire });

    const work = vi.fn(async () => {});
    const result = await runJob('demo', work);

    expect(result.outcome).toBe('ran');
    expect(work).toHaveBeenCalledTimes(1);
    expect(acquire).toHaveBeenCalledWith('demo');
    expect(lock.releases).toBe(1);
    expect(recordCount).toHaveBeenCalledWith('job.demo.ok');
  });

  it('skips a job whose previous run is still going', async () => {
    setJobLockProvider({ acquire: vi.fn(async () => fakeLock()) });
    const held = gate();

    const first = runJob('demo', async () => {
      await held.wait;
    });
    const second = await runJob('demo', async () => {});

    expect(second.outcome).toBe('skipped');
    expect(logger.warn).toHaveBeenCalled();
    expect(recordCount).toHaveBeenCalledWith('job.demo.skipped');

    held.open();
    await first;
  });

  it('skips a job whose lock another process holds', async () => {
    setJobLockProvider({ acquire: vi.fn(async () => null) });
    const work = vi.fn(async () => {});

    const result = await runJob('demo', work);

    expect(result.outcome).toBe('skipped');
    expect(work).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
    expect(recordCount).toHaveBeenCalledWith('job.demo.skipped');
  });

  it('reports a failing job instead of letting the error reach the scheduler', async () => {
    const lock = fakeLock();
    setJobLockProvider({ acquire: vi.fn(async () => lock) });

    const result = await runJob('demo', async () => {
      throw new Error('db down');
    });

    expect(result.outcome).toBe('failed');
    expect(logger.error).toHaveBeenCalled();
    expect(recordCount).toHaveBeenCalledWith('job.demo.failed');
    expect(lock.releases).toBe(1);
  });

  it('gives up on a job that runs past its budget and holds the lock until it settles', async () => {
    const lock = fakeLock();
    setJobLockProvider({ acquire: vi.fn(async () => lock) });
    const held = gate();

    const result = await runJob(
      'demo',
      async () => {
        await held.wait;
      },
      { timeoutMs: 20 },
    );

    expect(result.outcome).toBe('timeout');
    expect(recordCount).toHaveBeenCalledWith('job.demo.timeout');
    // the work is still running, so the lock must stay
    expect(lock.releases).toBe(0);

    const second = await runJob('demo', async () => {});
    expect(second.outcome).toBe('skipped');

    held.open();
    await vi.waitFor(() => {
      expect(lock.releases).toBe(1);
    });
  });

  it('runs the work without a lock when no provider is configured', async () => {
    const work = vi.fn(async () => {});

    const result = await runJob('demo', work);

    expect(result.outcome).toBe('ran');
    expect(work).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('reports a job whose lock could not be taken', async () => {
    setJobLockProvider({
      acquire: vi.fn(async () => {
        throw new Error('db down');
      }),
    });
    const work = vi.fn(async () => {});

    const result = await runJob('demo', work);

    expect(result.outcome).toBe('failed');
    expect(work).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalled();
    expect(recordCount).toHaveBeenCalledWith('job.demo.failed');
  });

  it('reports a lock that could not be released', async () => {
    setJobLockProvider({
      acquire: vi.fn(async () => ({
        release: async () => {
          throw new Error('connection lost');
        },
      })),
    });

    const result = await runJob('demo', async () => {});

    expect(result.outcome).toBe('ran');
    expect(logger.error).toHaveBeenCalled();
  });

  it('reports a job that fails after its timeout', async () => {
    const lock = fakeLock();
    setJobLockProvider({ acquire: vi.fn(async () => lock) });

    const result = await runJob(
      'demo',
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        throw new Error('db down');
      },
      { timeoutMs: 10 },
    );

    expect(result.outcome).toBe('timeout');

    await vi.waitFor(() => {
      expect(lock.releases).toBe(1);
    });
    expect(logger.error).toHaveBeenCalled();
  });
});
