import { describe, it, expect } from 'vitest';

import {
  detect,
  DEFAULT_THRESHOLDS,
  EXTREME,
  MIN_BUCKETS_ANY,
  MULTIPLE_MIN,
  STREAK_MIN,
  TRUST_MIN,
  VOLUME_RATIO_MIN,
} from './patterns.js';
import type { FeatureRow } from './features.js';

/** The day the row was built for. */
const AS_OF = new Date('2026-12-01T00:00:00Z');

/** A feature row that claims nothing on its own. */
function row(overrides: Partial<FeatureRow> = {}): FeatureRow {
  return {
    itemId: 1,
    period: '30d',
    asOf: AS_OF,
    buckets: 14,
    price: 100,
    pctRank: 0.5,
    rangePos: 0.5,
    robustZ: 0.5,
    ret: 0.01,
    beta: 1,
    residual: 0.001,
    fluctuation: 0.01,
    multiple: null,
    unitsPerHour: 20,
    volumeRatio: null,
    scale: 0.5,
    spanDays: 13,
    trust: 1,
    events: {
      low: { value: 50, at: AS_OF },
      high: { value: 150, at: AS_OF },
      streak: 0,
    },
    methodVersion: 'v2',
    ...overrides,
  };
}

/** A row that fires all four patterns at once. */
function firingRow(overrides: Partial<FeatureRow> = {}): FeatureRow {
  return row({
    price: 100,
    rangePos: 0.05,
    pctRank: 0.5,
    multiple: 3,
    residual: 0.3,
    volumeRatio: 3.5,
    ret: 0.2,
    scale: 0.1,
    events: {
      low: { value: 100, at: AS_OF },
      high: { value: 200, at: AS_OF },
      streak: 0,
    },
    ...overrides,
  });
}

describe('detect', () => {
  describe('history_position', () => {
    it('claims the bottom of the range', () => {
      const findings = detect(row({ rangePos: 0.05, price: 100 }));

      expect(findings).toHaveLength(1);
      expect(findings[0].pattern).toBe('history_position');
      expect(findings[0].claim.kind).toBe('range_low');
      expect(findings[0].claim.value).toBe(100);
    });

    it('claims the top of the range', () => {
      const findings = detect(row({ rangePos: 0.95, price: 100 }));

      expect(findings).toHaveLength(1);
      expect(findings[0].claim.kind).toBe('range_high');
      expect(findings[0].claim.value).toBe(100);
    });

    it('claims the bottom percentile when the price sits in the middle of the range', () => {
      const findings = detect(row({ rangePos: 0.5, pctRank: 0.05, price: 100 }));

      expect(findings).toHaveLength(1);
      expect(findings[0].claim.kind).toBe('percentile');
      expect(findings[0].claim.value).toBe(100);
    });

    it('claims nothing just above the extreme bar', () => {
      expect(detect(row({ rangePos: EXTREME + 0.01, pctRank: 0.5 }))).toEqual([]);
    });

    it('claims nothing just below the top of the range', () => {
      expect(detect(row({ rangePos: 1 - EXTREME - 0.01, pctRank: 0.5 }))).toEqual([]);
    });

    it('claims nothing just above the percentile bar', () => {
      expect(detect(row({ rangePos: 0.5, pctRank: EXTREME + 0.01 }))).toEqual([]);
    });

    it('claims the top of the range before the percentile', () => {
      // The price is at the top of its range and at the bottom of its
      // percentiles: one row carries one claim, and it is the range that is read.
      const findings = detect(row({ rangePos: 0.95, pctRank: 0.05, price: 100 }));

      expect(findings).toHaveLength(1);
      expect(findings[0].claim.kind).toBe('range_high');
    });
  });

  describe('isolated_move', () => {
    it('claims a move that stands out from its own window', () => {
      const findings = detect(row({ multiple: MULTIPLE_MIN, residual: 0.02, fluctuation: 0.01 }));

      expect(findings).toHaveLength(1);
      expect(findings[0].pattern).toBe('isolated_move');
      expect(findings[0].claim.kind).toBe('isolated');
      expect(findings[0].claim.value).toBe(0.02);
    });

    it('claims nothing just below the bar', () => {
      // A large move in absolute terms is not a move of its own: the multiple
      // is what the window's own noise is measured against.
      const findings = detect(row({ multiple: MULTIPLE_MIN - 0.01, residual: 0.5 }));

      expect(findings).toEqual([]);
    });

    it('claims a tiny move with a large multiple', () => {
      const findings = detect(row({ multiple: 50, residual: 0.0001 }));

      expect(findings).toHaveLength(1);
      expect(findings[0].claim.kind).toBe('isolated');
      expect(findings[0].claim.value).toBe(0.0001);
    });
  });

  describe('volume_regime', () => {
    it('claims a volume three times the usual one', () => {
      const findings = detect(
        row({ volumeRatio: VOLUME_RATIO_MIN, ret: 0.2, scale: 0.1, unitsPerHour: 20 }),
      );

      expect(findings).toHaveLength(1);
      expect(findings[0].pattern).toBe('volume_regime');
      expect(findings[0].claim.kind).toBe('volume');
      expect(findings[0].claim.value).toBe(20);
    });

    it('claims nothing just below the bar', () => {
      expect(detect(row({ volumeRatio: VOLUME_RATIO_MIN - 0.1, ret: 0.2, scale: 0.1 }))).toEqual(
        [],
      );
    });

    it('claims nothing when the move is smaller than the scale', () => {
      // The volume changed, but the price did not move further than the window
      // normally moves.
      expect(detect(row({ volumeRatio: 4, ret: 0.05, scale: 0.1 }))).toEqual([]);
    });

    it('claims nothing when the volume is below the bar', () => {
      expect(detect(row({ volumeRatio: 2, ret: 0.2, scale: 0.1 }))).toEqual([]);
    });
  });

  describe('timeline_event', () => {
    it('claims the low of the window', () => {
      const findings = detect(row({ price: 50 }));

      expect(findings).toHaveLength(1);
      expect(findings[0].pattern).toBe('timeline_event');
      expect(findings[0].claim.kind).toBe('new_low');
      expect(findings[0].claim.value).toBe(50);
    });

    it('claims the high of the window', () => {
      const findings = detect(row({ price: 150 }));

      expect(findings).toHaveLength(1);
      expect(findings[0].claim.kind).toBe('new_high');
      expect(findings[0].claim.value).toBe(150);
    });

    it('claims a run of three moves', () => {
      const findings = detect(row({ events: { low: null, high: null, streak: 3 } }));

      expect(findings).toHaveLength(1);
      expect(findings[0].claim.kind).toBe('streak');
      expect(findings[0].claim.value).toBe(3);
    });

    it('claims a run of three falls with its sign', () => {
      const findings = detect(row({ events: { low: null, high: null, streak: -3 } }));

      expect(findings).toHaveLength(1);
      expect(findings[0].claim.kind).toBe('streak');
      expect(findings[0].claim.value).toBe(-3);
    });

    it('claims nothing on a run of two moves', () => {
      expect(detect(row({ events: { low: null, high: null, streak: 2 } }))).toEqual([]);
    });

    it('claims the low of the window before the run', () => {
      const findings = detect(
        row({ price: 50, events: { low: { value: 50, at: AS_OF }, high: null, streak: -5 } }),
      );

      expect(findings).toHaveLength(1);
      expect(findings[0].claim.kind).toBe('new_low');
    });
  });

  describe('the guards', () => {
    it('claims nothing when the item is not trusted', () => {
      expect(detect(firingRow({ trust: TRUST_MIN - 0.01 }))).toEqual([]);
    });

    it('claims nothing when the window is too short', () => {
      expect(detect(firingRow({ buckets: MIN_BUCKETS_ANY - 1 }))).toEqual([]);
    });

    it('claims nothing when the row carries no price', () => {
      expect(detect(firingRow({ price: null }))).toEqual([]);
    });
  });

  describe('the window a claim is made about', () => {
    it('reports the real span of a weekly window', () => {
      const findings = detect(row({ period: '1y', buckets: 14, spanDays: 84, rangePos: 0.05 }));

      expect(findings).toHaveLength(1);
      expect(findings[0].claim.windowBuckets).toBe(14);
      expect(findings[0].claim.windowDays).toBe(84);
      expect(findings[0].claim.windowDays).not.toBe(90);
    });

    it('reports whole days', () => {
      const findings = detect(row({ spanDays: 30.7, rangePos: 0.05 }));

      expect(findings[0].claim.windowDays).toBe(31);
    });

    it('claims nothing on a weekly window of thirteen buckets', () => {
      expect(detect(row({ period: '1y', buckets: 13, spanDays: 84, rangePos: 0.05 }))).toEqual([]);
    });
  });

  describe('the thresholds', () => {
    it('builds the default set from the constants of this module', () => {
      expect(DEFAULT_THRESHOLDS.extreme).toBe(EXTREME);
      expect(DEFAULT_THRESHOLDS.multipleMin).toBe(MULTIPLE_MIN);
      expect(DEFAULT_THRESHOLDS.volumeRatioMin).toBe(VOLUME_RATIO_MIN);
      expect(DEFAULT_THRESHOLDS.streakMin).toBe(STREAK_MIN);
    });

    it('reads the same claims with and without the default set', () => {
      expect(detect(firingRow())).toEqual(detect(firingRow(), DEFAULT_THRESHOLDS));
    });

    it('drops the history claim when the extreme bar is below it', () => {
      const huge = row({ rangePos: 0.05, pctRank: 0.5, price: 100 });

      expect(detect(huge).map((finding) => finding.pattern)).toContain('history_position');
      expect(detect(huge, { ...DEFAULT_THRESHOLDS, extreme: 0.01 })).toEqual([]);
    });

    it('claims the history when the extreme bar is above it', () => {
      const middling = row({ rangePos: 0.3, pctRank: 0.3, price: 100 });

      expect(detect(middling)).toEqual([]);
      expect(detect(middling, { ...DEFAULT_THRESHOLDS, extreme: 0.5 })).toHaveLength(1);
      expect(detect(middling, { ...DEFAULT_THRESHOLDS, extreme: 0.5 })[0].pattern).toBe(
        'history_position',
      );
    });

    it('drops the isolated move when the multiple bar is above it', () => {
      const moved = row({ multiple: 3, residual: 0.02, fluctuation: 0.01 });

      expect(detect(moved).map((finding) => finding.pattern)).toContain('isolated_move');
      expect(detect(moved, { ...DEFAULT_THRESHOLDS, multipleMin: 99 })).toEqual([]);
    });

    it('drops the volume regime when the ratio bar is above it', () => {
      const loud = row({ volumeRatio: 3.5, ret: 0.2, scale: 0.1, unitsPerHour: 20 });

      expect(detect(loud).map((finding) => finding.pattern)).toContain('volume_regime');
      expect(detect(loud, { ...DEFAULT_THRESHOLDS, volumeRatioMin: 99 })).toEqual([]);
    });

    it('drops the streak when the run bar is above it', () => {
      const run = row({ events: { low: null, high: null, streak: 3 } });

      expect(detect(run)[0].claim.kind).toBe('streak');
      expect(detect(run, { ...DEFAULT_THRESHOLDS, streakMin: 99 })).toEqual([]);
    });

    it('keeps the other patterns when one bar moves', () => {
      const findings = detect(firingRow(), { ...DEFAULT_THRESHOLDS, extreme: 0.01 });

      expect(findings.map((finding) => finding.pattern)).toEqual([
        'isolated_move',
        'volume_regime',
        'timeline_event',
      ]);
    });
  });

  describe('the findings of one row', () => {
    it('carries one claim per pattern, in the order of the rules', () => {
      const findings = detect(firingRow());

      expect(findings.map((finding) => finding.pattern)).toEqual([
        'history_position',
        'isolated_move',
        'volume_regime',
        'timeline_event',
      ]);
      expect(findings.every((finding) => finding.itemId === 1)).toBe(true);
    });

    it('reads the significance of an isolated move on its multiple', () => {
      const findings = detect(row({ multiple: 100, residual: 1 }));

      expect(findings[0].significance).toBe(1);
    });

    it('reads the significance of the other claims on the robust z-score', () => {
      const findings = detect(row({ robustZ: -4, rangePos: 0.05 }));

      expect(findings[0].significance).toBe(1);
    });
  });
});
