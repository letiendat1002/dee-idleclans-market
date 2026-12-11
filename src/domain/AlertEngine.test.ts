import { describe, it, expect } from 'vitest';

import {
  detectSignals,
  SIGNAL_CONFIG,
  type AskAggregate,
  type PriceSignal,
  type SignalInput,
} from './AlertEngine.js';

/** The ask history the matrix cases share: 24 points around 100. */
const HISTORY: number[] = [
  95, 100, 105, 100, 95, 100, 105, 100, 95, 100, 105, 100, 95, 100, 105, 100, 95, 100, 105, 100, 95,
  100, 105, 100,
];

/**
 * The facts the matrix reads from `HISTORY`: 24 points, six rounds of 400.
 *
 * Written out instead of derived, so a change to the arithmetic below is a
 * failure here and not a fixture that follows the code.
 */
const HISTORY_AGGREGATE: AskAggregate = { count: 24, sum: 2400, lo: 95, hi: 105 };

/**
 * Case (k)'s history: nineteen observations at 100 and one at 200.
 *
 * The skewed mean (105) inflates the deviation while the current ask stays
 * inside the range, so the position gate has to suppress the signal.
 */
const SKEWED_HISTORY: number[] = [...Array.from({ length: 19 }, () => 100), 200];

/** The facts of `SKEWED_HISTORY`: nineteen 100s and one 200. */
const SKEWED_AGGREGATE: AskAggregate = { count: 20, sum: 2100, lo: 100, hi: 200 };

/**
 * The expected signal of case (f).
 *
 * Case (n) asserts against these values instead of a second hand-written set.
 */
const EXPECTED_UP_SIGNAL: PriceSignal = {
  itemId: 1,
  direction: 'up',
  dev: 0.08,
  currentAsk: 108,
  avgAsk: 100,
  lo: 95,
  hi: 105,
  position: 1.3,
  askVolume: 5000,
};

/**
 * The facts the signal used to derive from a series of ask prices.
 *
 * The engine reads the aggregate now, so this is the pre-refactor computation
 * -- the zero asks dropped, the sum and the two ends of the range -- kept as
 * the oracle the aggregate has to agree with.
 */
function summarise(history: number[]): AskAggregate {
  const prices = history.filter((ask) => ask > 0);

  return {
    count: prices.length,
    sum: prices.reduce((sum, ask) => sum + ask, 0),
    lo: Math.min(...prices),
    hi: Math.max(...prices),
  };
}

/**
 * A matrix input built from the shared window aggregate.
 *
 * The cases differ only in the fields the matrix names, so the baseline
 * lives here instead of in every fixture.
 */
function makeInput(
  currentAsk: number | null,
  askVolume: number | null = 5000,
  askAggregate: AskAggregate = HISTORY_AGGREGATE,
  itemId = 1,
): SignalInput {
  return { itemId, currentAsk, askVolume, askAggregate };
}

describe('detectSignals', () => {
  it('(a) ignores an item without a current ask', () => {
    const signals = detectSignals([makeInput(null)]);

    expect(signals).toHaveLength(0);
  });

  it('(b) ignores an ask volume below the minimum', () => {
    const signals = detectSignals([makeInput(108, SIGNAL_CONFIG.minAskVolume - 1)]);

    expect(signals).toHaveLength(0);
  });

  it('(c) ignores an item without an ask volume', () => {
    const signals = detectSignals([makeInput(108, null)]);

    expect(signals).toHaveLength(0);
  });

  it('(d) ignores a window with fewer points than the minimum', () => {
    const tooShort = summarise(HISTORY.slice(0, SIGNAL_CONFIG.minHistoryPoints - 1));

    const signals = detectSignals([makeInput(108, 5000, tooShort)]);

    expect(signals).toHaveLength(0);
  });

  it('(e) ignores a flat window whose low equals its high', () => {
    // A deviating current ask passes the 8% gate, so this case reaches the
    // `lo === hi` guard instead of stopping at the deviation gate.
    const flat: AskAggregate = {
      count: SIGNAL_CONFIG.minHistoryPoints,
      sum: 100 * SIGNAL_CONFIG.minHistoryPoints,
      lo: 100,
      hi: 100,
    };

    const signals = detectSignals([makeInput(108, 5000, flat)]);

    expect(signals).toHaveLength(0);
  });

  it('(f) signals an ask that rose above the mean', () => {
    const signals = detectSignals([makeInput(108)]);

    expect(signals).toHaveLength(1);
    const signal = signals[0];
    expect(signal.itemId).toBe(EXPECTED_UP_SIGNAL.itemId);
    expect(signal.direction).toBe(EXPECTED_UP_SIGNAL.direction);
    expect(signal.dev).toBeCloseTo(EXPECTED_UP_SIGNAL.dev, 10);
    expect(signal.currentAsk).toBe(EXPECTED_UP_SIGNAL.currentAsk);
    expect(signal.avgAsk).toBe(EXPECTED_UP_SIGNAL.avgAsk);
    expect(signal.lo).toBe(EXPECTED_UP_SIGNAL.lo);
    expect(signal.hi).toBe(EXPECTED_UP_SIGNAL.hi);
    expect(signal.position).toBe(EXPECTED_UP_SIGNAL.position);
    expect(signal.askVolume).toBe(EXPECTED_UP_SIGNAL.askVolume);
  });

  it('(g) signals an ask that fell below the mean', () => {
    const signals = detectSignals([makeInput(92)]);

    expect(signals).toHaveLength(1);
    const signal = signals[0];
    expect(signal.direction).toBe('down');
    expect(signal.dev).toBeCloseTo(-0.08, 10);
    expect(signal.position).toBe(-0.3);
  });

  it('(h) ignores an ask that barely moved inside the range', () => {
    const signals = detectSignals([makeInput(101)]);

    expect(signals).toHaveLength(0);
  });

  it('(i) signals an ask that broke below the 24h low', () => {
    const signals = detectSignals([makeInput(88)]);

    expect(signals).toHaveLength(1);
    const signal = signals[0];
    expect(signal.direction).toBe('down');
    expect(signal.dev).toBeCloseTo(-0.12, 10);
    expect(signal.position).toBe(-0.7);
  });

  it('(j) signals an ask that broke above the 24h high', () => {
    const signals = detectSignals([makeInput(112)]);

    expect(signals).toHaveLength(1);
    const signal = signals[0];
    expect(signal.direction).toBe('up');
    expect(signal.dev).toBeCloseTo(0.12, 10);
    expect(signal.position).toBe(1.7);
  });

  it('(k) suppresses a skewed mean whose ask sits inside the 24h range', () => {
    expect(summarise(SKEWED_HISTORY)).toEqual(SKEWED_AGGREGATE);

    const signals = detectSignals([makeInput(190, 5000, SKEWED_AGGREGATE)]);

    expect(signals).toHaveLength(0);

    // The deviation gate alone must not be what suppressed it: the same
    // skewed window signals once the ask leaves the range.
    const outside = detectSignals([makeInput(205, 5000, SKEWED_AGGREGATE)]);

    expect(outside).toHaveLength(1);
    expect(outside[0].direction).toBe('up');
  });

  it('(l) returns a signal only for the qualifying input', () => {
    const signals = detectSignals([
      makeInput(100, 5000, HISTORY_AGGREGATE, 41),
      makeInput(108, 5000, HISTORY_AGGREGATE, 42),
    ]);

    expect(signals).toHaveLength(1);
    expect(signals[0].itemId).toBe(42);

    // Signals keep the input order; the caller sorts them by deviation.
    const ordered = detectSignals([
      makeInput(92, 5000, HISTORY_AGGREGATE, 61),
      makeInput(112, 5000, HISTORY_AGGREGATE, 62),
    ]);

    expect(ordered.map((signal) => signal.itemId)).toEqual([61, 62]);
  });

  it('(m) treats a zero ask as no sell order', () => {
    const signals = detectSignals([makeInput(0)]);

    expect(signals).toHaveLength(0);
  });

  it('(n) reads the same window when the raw prices carry a zero ask', () => {
    const withZero = summarise([0, ...HISTORY]);

    expect(withZero).toEqual(HISTORY_AGGREGATE);

    const signals = detectSignals([makeInput(108, 5000, withZero)]);

    expect(signals).toHaveLength(1);
    const signal = signals[0];
    expect(signal.direction).toBe(EXPECTED_UP_SIGNAL.direction);
    expect(signal.dev).toBeCloseTo(EXPECTED_UP_SIGNAL.dev, 10);
    expect(signal.avgAsk).toBe(EXPECTED_UP_SIGNAL.avgAsk);
    expect(signal.lo).toBe(EXPECTED_UP_SIGNAL.lo);
    expect(signal.hi).toBe(EXPECTED_UP_SIGNAL.hi);
    expect(signal.position).toBe(EXPECTED_UP_SIGNAL.position);
  });

  it('(o) gives the same signal from the ask prices and from their aggregate', () => {
    const fromPrices = detectSignals([makeInput(130, 5000, summarise([...HISTORY, 0, 130]))]);
    const fromAggregate = detectSignals([
      makeInput(130, 5000, { count: 25, sum: 2530, lo: 95, hi: 130 }),
    ]);

    expect(fromPrices).toEqual(fromAggregate);
    expect(fromPrices).toHaveLength(1);
  });
});
