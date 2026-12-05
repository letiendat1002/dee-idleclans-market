import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  instrumentInteraction,
  pathLabel,
  percentile,
  processReport,
  recordCount,
  recordDuration,
  resetWindow,
  sqlLabel,
  startReporter,
  summarize,
} from './metrics.js';

/**
 * A stand-in for an interaction: the response methods, and the calls they
 * received. The module under test is the real one; only Discord is missing.
 */
type FakeInteraction = {
  deferReply: (...args: unknown[]) => Promise<unknown>;
  reply: (...args: unknown[]) => Promise<unknown>;
  editReply: (...args: unknown[]) => Promise<unknown>;
  followUp: (...args: unknown[]) => Promise<unknown>;
};

function fakeInteraction(behaviour?: {
  deferReply?: () => Promise<unknown>;
  reply?: () => Promise<unknown>;
  editReply?: () => Promise<unknown>;
  followUp?: () => Promise<unknown>;
}): { interaction: FakeInteraction; calls: string[] } {
  const calls: string[] = [];
  const make =
    (name: string, custom?: () => Promise<unknown>) =>
    async (...args: unknown[]): Promise<unknown> => {
      calls.push(`${name}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
      if (custom) return custom();
      return `${name}-result`;
    };

  return {
    interaction: {
      deferReply: make('deferReply', behaviour?.deferReply),
      reply: make('reply', behaviour?.reply),
      editReply: make('editReply', behaviour?.editReply),
      followUp: make('followUp', behaviour?.followUp),
    },
    calls,
  };
}

/**
 * A clock a test drives by hand, so no assertion depends on wall time.
 *
 * The last reading repeats once the list runs out, which is what a clock that
 * stopped moving looks like.
 */
function fakeClock(readings: number[]): () => number {
  let index = 0;
  return () => {
    const reading = readings[Math.min(index, readings.length - 1)];
    index += 1;
    return reading;
  };
}

beforeEach(() => {
  resetWindow();
});

afterEach(() => {
  resetWindow();
  vi.useRealTimers();
});

describe('percentile', () => {
  it('returns 0 for an empty list', () => {
    expect(percentile([], 50)).toBe(0);
  });

  it('returns the only value for a single sample', () => {
    expect(percentile([42], 99)).toBe(42);
  });

  it('takes the nearest rank, not an interpolation', () => {
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentile(sorted, 50)).toBe(5);
    expect(percentile(sorted, 90)).toBe(9);
    expect(percentile(sorted, 95)).toBe(10);
    expect(percentile(sorted, 99)).toBe(10);
  });

  it('clamps a rank outside the list to its ends', () => {
    const sorted = [1, 2, 3];
    expect(percentile(sorted, 0)).toBe(1);
    expect(percentile(sorted, 100)).toBe(3);
  });
});

describe('recordDuration', () => {
  it('counts, sums and finds the maximum', () => {
    recordDuration('sql.select', 10);
    recordDuration('sql.select', 30);
    recordDuration('sql.select', 20);

    const summary = summarize().durations['sql.select'];
    expect(summary.recorded).toBe(3);
    expect(summary.totalMs).toBe(60);
    expect(summary.maxMs).toBe(30);
    expect(summary.p50Ms).toBe(20);
  });

  it('ignores a negative duration', () => {
    recordDuration('sql.select', -5);
    expect(summarize().durations['sql.select']).toBeUndefined();
  });

  it('ignores a non-finite duration', () => {
    recordDuration('sql.select', Number.NaN);
    recordDuration('sql.select', Number.POSITIVE_INFINITY);
    expect(summarize().durations['sql.select']).toBeUndefined();
  });

  it('keeps the last 512 samples but counts every record', () => {
    for (let i = 1; i <= 600; i += 1) recordDuration('sql.select', i);

    const summary = summarize().durations['sql.select'];
    expect(summary.recorded).toBe(600);
    expect(summary.kept).toBe(512);
    // The kept window is 89..600, so its median by nearest rank is 344.
    expect(summary.p50Ms).toBe(344);
    expect(summary.maxMs).toBe(600);
  });

  it('drops a label past the registry cap and says so', () => {
    for (let i = 0; i < 64; i += 1) recordDuration(`label-${i}`, 1);
    recordDuration('label-64', 1);

    const snapshot = summarize();
    expect(Object.keys(snapshot.durations)).toHaveLength(64);
    expect(snapshot.durations['label-64']).toBeUndefined();
    expect(snapshot.droppedLabels).toBe(1);
  });
});

describe('recordCount', () => {
  it('counts one by default', () => {
    recordCount('upstream.requests');
    expect(summarize().counters['upstream.requests']).toBe(1);
  });

  it('adds to what is already there', () => {
    recordCount('sql.rows', 630);
    recordCount('sql.rows', 12);
    expect(summarize().counters['sql.rows']).toBe(642);
  });

  it('ignores a non-finite amount', () => {
    recordCount('sql.rows', Number.NaN);
    expect(summarize().counters['sql.rows']).toBeUndefined();
  });

  it('drops a label past the registry cap and says so', () => {
    for (let i = 0; i < 64; i += 1) recordCount(`counter-${i}`);
    recordCount('counter-64');

    const snapshot = summarize();
    expect(Object.keys(snapshot.counters)).toHaveLength(64);
    expect(snapshot.droppedLabels).toBe(1);
  });
});

describe('resetWindow', () => {
  it('empties durations and counters', () => {
    recordDuration('sql.select', 10);
    recordCount('upstream.requests');
    resetWindow();

    const snapshot = summarize();
    expect(snapshot.durations).toEqual({});
    expect(snapshot.counters).toEqual({});
  });
});

describe('sqlLabel', () => {
  it('collapses the whitespace of a statement', () => {
    expect(sqlLabel('  SELECT item_id\n  FROM price_snapshots\n  WHERE x = 1 ')).toBe(
      'SELECT item_id FROM price_snapshots WHERE x = 1',
    );
  });

  it('cuts a long statement to 64 characters', () => {
    const label = sqlLabel(`SELECT ${'a'.repeat(200)}`);
    expect(label).toHaveLength(64);
  });
});

describe('pathLabel', () => {
  it('replaces the item ids in a path', () => {
    expect(pathLabel('/PlayerMarket/items/prices/history/275?period=1d')).toBe(
      '/PlayerMarket/items/prices/history/#?period=#d',
    );
  });
});

describe('instrumentInteraction', () => {
  it('records the acknowledgement and the final answer of a deferred interaction', async () => {
    const { interaction, calls } = fakeInteraction();
    // The clock is read when the call starts, when it ends, and when the
    // answer is recorded.
    instrumentInteraction(interaction, 'price', 100, fakeClock([100, 130, 140, 200, 260, 300]));

    await interaction.deferReply({ content: 'working' });
    await interaction.editReply({ content: 'answer' });

    const snapshot = summarize();
    expect(snapshot.durations['ack.price'].maxMs).toBe(40);
    expect(snapshot.durations['final.price'].maxMs).toBe(200);
    expect(snapshot.durations['rest.defer'].maxMs).toBe(30);
    expect(snapshot.durations['rest.edit'].maxMs).toBe(60);
    expect(calls).toEqual(['deferReply({"content":"working"})', 'editReply({"content":"answer"})']);
  });

  it('records one answer as both the acknowledgement and the final answer', async () => {
    const { interaction } = fakeInteraction();
    instrumentInteraction(interaction, 'help', 0, fakeClock([0, 40]));

    await interaction.reply({ content: 'answer' });

    const snapshot = summarize();
    expect(snapshot.durations['ack.help'].maxMs).toBe(40);
    expect(snapshot.durations['final.help'].maxMs).toBe(40);
  });

  it('records the duration of a follow-up as the final answer', async () => {
    const { interaction } = fakeInteraction();
    instrumentInteraction(interaction, 'digest', 0, fakeClock([0, 10, 10, 25, 40, 40]));

    await interaction.deferReply({ content: 'working' });
    await interaction.followUp({ content: 'extra' });

    const snapshot = summarize();
    expect(snapshot.durations['ack.digest'].maxMs).toBe(10);
    expect(snapshot.durations['final.digest'].maxMs).toBe(40);
    expect(snapshot.durations['rest.follow'].maxMs).toBe(15);
  });

  it('still records the duration when the original method fails', async () => {
    const { interaction } = fakeInteraction({
      editReply: () => Promise.reject(new Error('expired')),
    });
    instrumentInteraction(interaction, 'price', 0, fakeClock([0, 12, 12, 12]));

    await expect(interaction.editReply({ content: 'answer' })).rejects.toThrow('expired');
    expect(summarize().durations['rest.edit'].maxMs).toBe(12);
  });

  it('passes the original result through', async () => {
    const { interaction } = fakeInteraction();
    instrumentInteraction(interaction, 'price', 0, fakeClock([0, 1]));

    await expect(interaction.reply({ content: 'answer' })).resolves.toBe('reply-result');
  });
});

describe('processReport', () => {
  it('reports the process footprint and the event loop delay', () => {
    const report = processReport();
    expect(report.rssMb).toBeGreaterThan(0);
    expect(report.heapUsedMb).toBeGreaterThan(0);
    expect(report.eventLoopP99Ms).not.toBeNull();
  });
});

describe('startReporter', () => {
  it('writes one summary per window and empties the window afterwards', async () => {
    vi.useFakeTimers();
    const summaries: Record<string, unknown>[] = [];
    const stop = startReporter({ intervalMs: 1_000, log: (summary) => summaries.push(summary) });

    recordDuration('ack.price', 12);
    recordCount('upstream.requests');
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    stop();

    expect(summaries).toHaveLength(2);
    const first = summaries[0] as {
      durations: Record<string, { maxMs: number }>;
      counters: Record<string, number>;
      process: { rssMb: number };
    };
    expect(first.durations['ack.price'].maxMs).toBe(12);
    expect(first.counters['upstream.requests']).toBe(1);
    expect(first.process.rssMb).toBeGreaterThan(0);

    const second = summaries[1] as {
      durations: Record<string, { maxMs: number }>;
      counters: Record<string, number>;
    };
    expect(second.durations['ack.price']).toBeUndefined();
    expect(second.counters['upstream.requests']).toBeUndefined();
  });

  it('falls back to the default interval when the configured one is broken', async () => {
    vi.useFakeTimers();
    const summaries: Record<string, unknown>[] = [];
    const stop = startReporter({
      intervalMs: Number.NaN,
      log: (summary) => summaries.push(summary),
    });

    await vi.advanceTimersByTimeAsync(1_000);
    stop();

    expect(summaries).toHaveLength(0);
  });
});
