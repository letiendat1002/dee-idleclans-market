import { describe, it, expect } from 'vitest';

import { detectHotMoves, type HotMoveStat } from './hotPatterns.js';

/** The moment every stat claims to be read at. */
const AT = new Date('2026-12-12T14:30:00.000Z');

/** One item's trailing statistics, with the parts every case shares. */
function stat(overrides: Partial<HotMoveStat> = {}): HotMoveStat {
  return {
    itemId: 1,
    lastAsk: 108,
    prevAsk: 100,
    lastAt: AT,
    lastRet: 0,
    samples: 100,
    medianRet: 0,
    madRet: 0.01,
    ...overrides,
  };
}

/** Ten flat items around zero, so the cross-section has a scale to read. */
function flatMarket(): HotMoveStat[] {
  const rets = [-0.004, -0.003, -0.002, -0.001, 0, 0.001, 0.002, 0.003, 0.004, 0.005];
  return rets.map((ret, index) => stat({ itemId: index + 2, lastRet: ret }));
}

describe('detectHotMoves', () => {
  it('claims a move that is unusual for the item and against the market', () => {
    const target = stat({ itemId: 1, lastRet: 0.08 });

    const findings = detectHotMoves([target, ...flatMarket()]);

    expect(findings).toHaveLength(1);
    expect(findings[0].pattern).toBe('sell_move');
    expect(findings[0].claim.kind).toBe('sell_move');
    if (findings[0].claim.kind === 'sell_move') {
      expect(findings[0].claim.ret).toBeCloseTo(0.08, 10);
      expect(findings[0].claim.robustZ).toBeCloseTo(0.08 / (1.4826 * 0.01), 6);
      expect(Math.abs(findings[0].claim.crossZ)).toBeGreaterThanOrEqual(3);
    }
    expect(findings[0].significance).toBe(1);
  });

  it('claims nothing when the whole market moved the same way', () => {
    // Every item rose about 8%: unusual for each item alone, ordinary together.
    const rets = [0.072, 0.074, 0.076, 0.078, 0.08, 0.082, 0.084, 0.086, 0.088, 0.09];
    const market = rets.map((ret, index) => stat({ itemId: index + 2, lastRet: ret }));
    const target = stat({ itemId: 1, lastRet: 0.08 });

    expect(detectHotMoves([target, ...market])).toEqual([]);
  });

  it('claims nothing when the two lenses point opposite ways', () => {
    // The item usually rises 10% a bucket and rose only 2%: a fall against its
    // own habit, but a rise against a market that fell 5%.
    const market = flatMarket().map((entry) =>
      stat({ itemId: entry.itemId, lastRet: -0.05 + entry.lastRet! * 0.1 }),
    );
    const target = stat({ itemId: 1, lastRet: 0.02, medianRet: 0.1, madRet: 0.005 });

    expect(detectHotMoves([target, ...market])).toEqual([]);
  });

  it('claims nothing without a baseline, a return, or a scale', () => {
    const thin = stat({ itemId: 1, lastRet: 0.08, samples: 19 });
    const flat = stat({ itemId: 1, lastRet: 0.08, madRet: 0 });
    const missing = stat({ itemId: 1, lastRet: null });

    expect(detectHotMoves([thin, ...flatMarket()])).toEqual([]);
    expect(detectHotMoves([flat, ...flatMarket()])).toEqual([]);
    expect(detectHotMoves([missing, ...flatMarket()])).toEqual([]);
  });

  it('claims nothing when too few items moved to read a cross-section', () => {
    const target = stat({ itemId: 1, lastRet: 0.08 });
    const few = flatMarket().slice(0, 5);

    expect(detectHotMoves([target, ...few])).toEqual([]);
  });
});
