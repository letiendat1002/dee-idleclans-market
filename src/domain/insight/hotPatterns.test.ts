import { describe, it, expect } from 'vitest';

import { DEFAULT_HOT_THRESHOLDS, detectHotMoves, type HotMoveStat } from './hotPatterns.js';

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

/** Deterministic PRNG, so a property failure reproduces from the seed alone. */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('detectHotMoves properties', () => {
  it('claims only finite, same-sign, over-bar moves under generated markets', () => {
    const random = mulberry32(0xc0ffee);
    for (let iter = 0; iter < 1500; iter++) {
      const count = 5 + Math.floor(random() * 26);
      const stats: HotMoveStat[] = Array.from({ length: count }, (_, index) => {
        const kind = random();
        const lastRet =
          kind < 0.1
            ? null
            : kind < 0.25
              ? 0
              : (random() * 2 - 1) * (random() < 0.08 ? 0.35 : 0.06);
        return stat({
          itemId: index + 1,
          lastRet,
          samples: Math.floor(random() * 45),
          medianRet: (random() * 2 - 1) * 0.02,
          madRet: random() < 0.15 ? 0 : 0.0005 + random() * 0.02,
        });
      });

      for (const finding of detectHotMoves(stats)) {
        const source = stats.find((entry) => entry.itemId === finding.itemId);
        if (!source) throw new Error(`finding for unknown item ${finding.itemId}`);
        expect(source.lastRet).not.toBeNull();
        expect(source.lastRet).not.toBe(0);
        expect(source.samples).toBeGreaterThanOrEqual(DEFAULT_HOT_THRESHOLDS.minSamples);
        expect(source.madRet).toBeGreaterThan(0);
        if (finding.claim.kind === 'sell_move') {
          expect(Number.isFinite(finding.claim.robustZ)).toBe(true);
          expect(Number.isFinite(finding.claim.crossZ)).toBe(true);
          expect(Math.abs(finding.claim.robustZ)).toBeGreaterThanOrEqual(
            DEFAULT_HOT_THRESHOLDS.moveZMin,
          );
          expect(Math.abs(finding.claim.crossZ)).toBeGreaterThanOrEqual(
            DEFAULT_HOT_THRESHOLDS.crossZMin,
          );
          expect(Math.sign(finding.claim.robustZ)).toBe(Math.sign(finding.claim.crossZ));
        }
        expect(finding.significance).toBeGreaterThanOrEqual(0);
        expect(finding.significance).toBeLessThanOrEqual(1);
      }
    }
  });

  it('claims nothing when every mover moved by exactly the same return', () => {
    const stats = Array.from({ length: 12 }, (_, index) =>
      stat({ itemId: index + 1, lastRet: 0.08 }),
    );

    expect(detectHotMoves(stats)).toEqual([]);
  });
});
