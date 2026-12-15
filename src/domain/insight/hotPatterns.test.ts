import { describe, it, expect } from 'vitest';

import {
  DEFAULT_HOT_THRESHOLDS,
  detectHotMoves,
  evaluateHotMoves,
  type HotMoveStat,
} from './hotPatterns.js';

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
    scaleHalf: 0.01,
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
    const target = stat({ itemId: 1, lastRet: 0.08, scaleHalf: 0.002 });

    const findings = detectHotMoves([target, ...flatMarket()]);

    expect(findings).toHaveLength(1);
    expect(findings[0].pattern).toBe('sell_move');
    expect(findings[0].claim.kind).toBe('sell_move');
    if (findings[0].claim.kind === 'sell_move') {
      expect(findings[0].claim.ret).toBeCloseTo(0.08, 10);
      expect(findings[0].claim.robustZ).toBeCloseTo(0.08 / (1.4826 * 0.002), 6);
      expect(Math.abs(findings[0].claim.crossZ)).toBeGreaterThanOrEqual(5);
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
    const target = stat({ itemId: 1, lastRet: 0.02, medianRet: 0.1, scaleHalf: 0.005 });

    expect(detectHotMoves([target, ...market])).toEqual([]);
  });

  it('claims nothing without a baseline, a return, or a scale', () => {
    const thin = stat({ itemId: 1, lastRet: 0.08, samples: 19 });
    const flat = stat({ itemId: 1, lastRet: 0.08, scaleHalf: 0 });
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

  it('claims a move of exactly 3% in either direction when both lenses pass', () => {
    for (const ret of [0.03, -0.03]) {
      const target = stat({ itemId: 1, lastRet: ret, scaleHalf: 0.0005 });

      expect(detectHotMoves([target, ...flatMarket()]).map((finding) => finding.itemId)).toEqual([
        1,
      ]);
    }
  });

  it('claims nothing for a move just under 3%, however extreme its z-scores', () => {
    for (const ret of [0.0299, -0.0299]) {
      const target = stat({ itemId: 1, lastRet: ret, scaleHalf: 0.0005 });

      const { findings, diagnostics } = evaluateHotMoves([target, ...flatMarket()]);

      expect(findings).toEqual([]);
      expect(diagnostics.moveFloorFail).toBe(1);
    }
  });
});

describe('evaluateHotMoves diagnostics', () => {
  it('counts the movers and the move-bar rejections around a claim', () => {
    const target = stat({ itemId: 1, lastRet: 0.08, scaleHalf: 0.002 });
    const market = flatMarket();

    const { findings, diagnostics } = evaluateHotMoves([target, ...market]);

    expect(findings).toEqual(detectHotMoves([target, ...market]));
    expect(findings).toHaveLength(1);
    expect(diagnostics).toEqual({
      movers: 10,
      crossSectionUnreadable: false,
      thinBaseline: 0,
      flatBaseline: 0,
      moveZFail: 9,
      moveFloorFail: 0,
      crossZFail: 0,
      signMismatch: 0,
    });
  });

  it('counts a mover with a flat own baseline under flatBaseline, not claimable', () => {
    const target = stat({ itemId: 1, lastRet: 0.08, scaleHalf: 0 });

    const { findings, diagnostics } = evaluateHotMoves([target, ...flatMarket()]);

    expect(findings).toEqual([]);
    expect(diagnostics.flatBaseline).toBe(1);
    expect(diagnostics.moveZFail).toBe(9);
  });

  it('counts a mover under the sample floor under thinBaseline', () => {
    const target = stat({ itemId: 1, lastRet: 0.08, samples: 19 });

    const { findings, diagnostics } = evaluateHotMoves([target, ...flatMarket()]);

    expect(findings).toEqual([]);
    expect(diagnostics.thinBaseline).toBe(1);
  });

  it('counts a market-wide move under crossZFail once moveZ passes', () => {
    const rets = [0.072, 0.074, 0.076, 0.078, 0.08, 0.082, 0.084, 0.086, 0.088, 0.09];
    const market = rets.map((ret, index) =>
      stat({ itemId: index + 2, lastRet: ret, scaleHalf: 0.002 }),
    );
    const target = stat({ itemId: 1, lastRet: 0.08, scaleHalf: 0.002 });

    const { findings, diagnostics } = evaluateHotMoves([target, ...market]);

    expect(findings).toEqual([]);
    expect(diagnostics.movers).toBe(11);
    expect(diagnostics.crossZFail).toBe(11);
    expect(diagnostics.moveZFail).toBe(0);
  });

  it('counts opposite lenses under signMismatch', () => {
    const market = flatMarket().map((entry) =>
      stat({ itemId: entry.itemId, lastRet: -0.05 + entry.lastRet! * 0.1 }),
    );
    const target = stat({ itemId: 1, lastRet: 0.02, medianRet: 0.1, scaleHalf: 0.005 });

    const { findings, diagnostics } = evaluateHotMoves([target, ...market]);

    expect(findings).toEqual([]);
    expect(diagnostics.signMismatch).toBe(1);
    expect(diagnostics.moveZFail).toBe(10);
  });

  it('counts only the movers when the cross-section is too thin to read', () => {
    const target = stat({ itemId: 1, lastRet: 0.08 });

    const { findings, diagnostics } = evaluateHotMoves([target, ...flatMarket().slice(0, 5)]);

    expect(findings).toEqual([]);
    expect(diagnostics).toEqual({
      movers: 5,
      crossSectionUnreadable: true,
      thinBaseline: 0,
      flatBaseline: 0,
      moveZFail: 0,
      moveFloorFail: 0,
      crossZFail: 0,
      signMismatch: 0,
    });
  });

  it('counts only the movers when the cross-section is flat', () => {
    const stats = Array.from({ length: 12 }, (_, index) =>
      stat({ itemId: index + 1, lastRet: 0.08 }),
    );

    const { findings, diagnostics } = evaluateHotMoves(stats);

    expect(findings).toEqual([]);
    expect(diagnostics.movers).toBe(12);
    expect(diagnostics.crossSectionUnreadable).toBe(true);
    expect(diagnostics.moveZFail).toBe(0);
    expect(diagnostics.crossZFail).toBe(0);
  });

  it('never claims a zero return, however far both baselines sit from it', () => {
    const rets = [0.096, 0.097, 0.098, 0.099, 0.1, 0.101, 0.102, 0.103, 0.104, 0.105];
    const market = rets.map((ret, index) => stat({ itemId: index + 2, lastRet: ret }));
    const target = stat({ itemId: 1, lastRet: 0, medianRet: 0.1, scaleHalf: 0.005 });

    const { findings, diagnostics } = evaluateHotMoves([target, ...market]);

    expect(findings).toEqual([]);
    expect(diagnostics.movers).toBe(10);
    expect(diagnostics.moveZFail).toBe(10);
    expect(diagnostics.crossZFail).toBe(0);
    expect(diagnostics.signMismatch).toBe(0);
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
          scaleHalf: random() < 0.15 ? 0 : 0.0005 + random() * 0.02,
        });
      });

      for (const finding of detectHotMoves(stats)) {
        const source = stats.find((entry) => entry.itemId === finding.itemId);
        if (!source) throw new Error(`finding for unknown item ${finding.itemId}`);
        expect(source.lastRet).not.toBeNull();
        expect(source.lastRet).not.toBe(0);
        expect(source.samples).toBeGreaterThanOrEqual(DEFAULT_HOT_THRESHOLDS.minSamples);
        expect(source.scaleHalf).toBeGreaterThan(0);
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
