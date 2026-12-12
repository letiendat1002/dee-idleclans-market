import { describe, it, expect } from 'vitest';

import { findingsOf, POSTABLE_PATTERNS } from './scan.js';
import { verdict, type Reading } from './measure.js';
import type { FeatureRow } from './features.js';
import type { PricePattern } from './patterns.js';

/** The day the row was built for. */
const AS_OF = new Date('2026-12-01T00:00:00Z');

/** A feature row that fires all four patterns at once. */
function firingRow(overrides: Partial<FeatureRow> = {}): FeatureRow {
  return {
    itemId: 1,
    period: '30d',
    asOf: AS_OF,
    buckets: 40,
    price: 50,
    pctRank: 0.5,
    rangePos: 0.05,
    robustZ: 0.5,
    ret: 0.2,
    beta: 1,
    residual: 0.3,
    fluctuation: 0.01,
    multiple: 3,
    unitsPerHour: 20,
    volumeRatio: 3.5,
    scale: 0.1,
    spanDays: 39,
    trust: 1,
    events: {
      low: { value: 50, at: AS_OF },
      high: { value: 150, at: AS_OF },
      streak: 0,
    },
    methodVersion: 'v3',
    ...overrides,
  };
}

describe('findingsOf', () => {
  it('drops the patterns the measurement does not support', () => {
    const patterns = findingsOf([{ feature: firingRow(), name: 'Fake item' }])
      .map((finding) => finding.pattern)
      .sort();

    expect(patterns).toEqual(['history_position', 'isolated_move', 'timeline_event']);
  });

  it('keeps a level claim the measurement supports', () => {
    const found = findingsOf([
      {
        feature: firingRow({
          price: 100,
          multiple: null,
          volumeRatio: null,
          events: { low: { value: 50, at: AS_OF }, high: { value: 150, at: AS_OF }, streak: 0 },
        }),
        name: 'Fake item',
      },
    ]);

    expect(found.map((finding) => finding.pattern)).toEqual(['history_position']);
  });

  /*
   * The readings the replay of 2026-12-12 produced (42-day window, per-day
   * fluctuation). The set and the measurement must agree: a pattern may only
   * join it on a measured pass, and a pattern the measurement fails may not be
   * posted by argument.
   */
  it('posts exactly the patterns the recorded measurement passes', () => {
    const measured: Record<PricePattern, Reading> = {
      history_position: {
        findings: 2414,
        lift: 4.48,
        heldAt3: 0.63,
        reversion3: 0,
        retention: 1,
      },
      isolated_move: {
        findings: 20,
        lift: 94.45,
        heldAt3: 0.2,
        reversion3: 0.88,
        retention: 0.47,
      },
      volume_regime: {
        findings: 3,
        lift: 5037.33,
        heldAt3: 1,
        reversion3: 0.24,
        retention: 1.04,
      },
      timeline_event: {
        findings: 1770,
        lift: 5.45,
        heldAt3: 0.58,
        reversion3: 0.16,
        retention: 1,
      },
    };

    for (const [pattern, reading] of Object.entries(measured) as Array<[PricePattern, Reading]>) {
      expect(POSTABLE_PATTERNS.has(pattern)).toBe(verdict(pattern, reading) === 'pass');
    }
  });
});
