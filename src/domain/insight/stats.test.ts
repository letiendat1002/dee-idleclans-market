import { describe, it, expect } from 'vitest';

import { mad, median, percentileRank, rangePos, scaleOf, shrinkBeta } from './stats.js';
import { trust } from '../marketStats.js';

describe('median', () => {
  it('takes the middle value of an odd count', () => {
    expect(median([3, 1, 5])).toBeCloseTo(3, 10);
  });

  it('takes the mean of the two middle values of an even count', () => {
    // Sorted: 1, 2, 3, 4 -- the middle pair is 2 and 3.
    expect(median([1, 2, 3, 4])).toBeCloseTo((2 + 3) / 2, 10);
  });

  it('answers the only value of a single-point series', () => {
    expect(median([7])).toBeCloseTo(7, 10);
  });

  it('answers 0 for an empty series', () => {
    expect(median([])).toBe(0);
  });

  it('does not change the array it is given', () => {
    const input = [3, 1, 2];

    median(input);

    expect(input).toEqual([3, 1, 2]);
  });
});

describe('mad', () => {
  it('takes the middle deviation from the middle value', () => {
    // Middle 3, deviations 2, 1, 0, 1, 2 -- the middle deviation is 1.
    expect(mad([1, 2, 3, 4, 5])).toBeCloseTo(1, 10);
  });

  it('answers 0 for a series that never moves', () => {
    expect(mad([5, 5, 5])).toBeCloseTo(0, 10);
  });

  it('answers 0 for an empty series', () => {
    expect(mad([])).toBe(0);
  });
});

describe('percentileRank', () => {
  it('counts the values at or below the value, not the ones below it', () => {
    // 1, 2, 3 are at or below 3 -- three of the four values.
    expect(percentileRank([1, 2, 3, 4], 3)).toBeCloseTo(3 / 4, 10);
  });

  it('answers 0 for a value below the series', () => {
    expect(percentileRank([1, 2, 3, 4], 0)).toBeCloseTo(0, 10);
  });

  it('answers 1 for a value above the series', () => {
    expect(percentileRank([1, 2, 3, 4], 5)).toBeCloseTo(1, 10);
  });

  it('answers 0 for an empty series', () => {
    expect(percentileRank([], 3)).toBe(0);
  });
});

describe('rangePos', () => {
  it('puts the middle of the range at the middle of the scale', () => {
    expect(rangePos([10, 20, 30], 20)).toBeCloseTo(0.5, 10);
  });

  it('puts the bottom of the range at 0', () => {
    expect(rangePos([10, 20, 30], 10)).toBeCloseTo(0, 10);
  });

  it('puts the top of the range at 1', () => {
    expect(rangePos([10, 20, 30], 30)).toBeCloseTo(1, 10);
  });

  it('answers 0.5 for a series without a range', () => {
    expect(rangePos([5, 5, 5], 5)).toBeCloseTo(0.5, 10);
  });

  it('answers 0.5 for an empty series', () => {
    expect(rangePos([], 5)).toBe(0.5);
  });
});

describe('scaleOf', () => {
  it('scales a moving series by 1.4826 times its mad', () => {
    // mad([1,2,3,4,5]) is 1.
    expect(scaleOf([1, 2, 3, 4, 5])).toBeCloseTo(1.4826 * 1, 10);
  });

  it('falls back to 1% of the middle value when the mad is 0', () => {
    // A flat series has no deviation to measure; the scale is 1% of 50.
    expect(scaleOf([50, 50, 50])).toBeCloseTo(0.01 * 50, 10);
  });

  it('answers 1 when the series and its middle value are both zero', () => {
    expect(scaleOf([0, 0, 0])).toBe(1);
  });

  it('falls back to 1% of the only value of a single-point series', () => {
    expect(scaleOf([5])).toBeCloseTo(0.01 * 5, 10);
  });
});

describe('shrinkBeta', () => {
  it('pulls a raw beta towards 1 by the weight of the buckets', () => {
    // (8 x 2 + 8 x 1) / (8 + 8).
    expect(shrinkBeta(2, 8)).toBeCloseTo((8 * 2 + 8) / (8 + 8), 10);
  });

  it('answers the neutral beta when there are no buckets to weigh', () => {
    // Only the weight of the neutral beta of 1 is left: 8 / 8.
    expect(shrinkBeta(2, 0)).toBeCloseTo(8 / 8, 10);
  });

  it('keeps the raw beta when the weight is zero', () => {
    // Nothing pulls the raw beta back: (8 x 2) / 8.
    expect(shrinkBeta(2, 8, 0)).toBeCloseTo((8 * 2) / 8, 10);
  });

  it('uses the weight it is given', () => {
    // A raw beta of zero is pulled all the way to the weight of the neutral
    // beta: 5 / 15.
    expect(shrinkBeta(0, 10, 5)).toBeCloseTo(5 / 15, 10);
  });
});

describe('trust', () => {
  it('answers 0 at the floor of two units an hour', () => {
    expect(trust(2)).toBeCloseTo(0, 10);
  });

  it('answers 0.5 in the middle of the span', () => {
    expect(trust(11)).toBeCloseTo((11 - 2) / 18, 10);
  });

  it('answers 1 at the ceiling of twenty units an hour', () => {
    expect(trust(20)).toBeCloseTo(1, 10);
  });

  it('stays at 1 above the ceiling', () => {
    expect(trust(100)).toBe(1);
  });

  it('stays at 0 below the floor', () => {
    expect(trust(0)).toBe(0);
  });
});
