import { describe, it, expect } from 'vitest';

import {
  detectSignals,
  SIGNAL_CONFIG,
  type AskAggregate,
  type PriceSignal,
  type SignalInput,
} from './AlertEngine.js';

/**
 * A small deterministic generator, so a failure is reproducible from its seed
 * without adding a property-testing dependency.
 */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The pre-Phase-2 facts, kept as the oracle. */
function summarise(history: number[]): AskAggregate {
  const prices = history.filter((ask) => ask > 0);
  if (prices.length === 0) return { count: 0, sum: 0, lo: 0, hi: 0 };
  return {
    count: prices.length,
    sum: prices.reduce((sum, ask) => sum + ask, 0),
    lo: Math.min(...prices),
    hi: Math.max(...prices),
  };
}

/** The pre-Phase-2 signal function, kept as the oracle. */
function oldDetectSignals(input: {
  itemId: number;
  currentAsk: number | null;
  askVolume: number | null;
  history: number[];
}): PriceSignal[] {
  const { count, sum, lo, hi } = summarise(input.history);
  if (input.currentAsk === null || input.currentAsk === 0) return [];
  if (input.askVolume === null || input.askVolume < SIGNAL_CONFIG.minAskVolume) return [];
  if (count < SIGNAL_CONFIG.minHistoryPoints) return [];

  const avgAsk = sum / count;
  const dev = (input.currentAsk - avgAsk) / avgAsk;
  if (Math.abs(dev) < SIGNAL_CONFIG.devThreshold) return [];
  if (lo === hi) return [];

  const position = (input.currentAsk - lo) / (hi - lo);
  if (!(position <= SIGNAL_CONFIG.positionEdge || position >= 1 - SIGNAL_CONFIG.positionEdge))
    return [];

  return [
    {
      itemId: input.itemId,
      direction: dev < 0 ? 'down' : 'up',
      dev,
      currentAsk: input.currentAsk,
      avgAsk,
      lo,
      hi,
      position,
      askVolume: input.askVolume,
    },
  ];
}

function pick<T>(random: () => number, values: T[]): T {
  return values[Math.floor(random() * values.length)];
}

function makeHistory(random: () => number): number[] {
  const length = Math.floor(random() * 31);
  const values = [0, 0, 1, 95, 100, 105, 130, 1_000, 2 ** 31, 10 ** 12, -5];
  return Array.from({ length }, () => pick(random, values));
}

describe('detectSignals property', () => {
  it('matches the series oracle for 1 200 generated histories', () => {
    const random = mulberry32(0x5eed);
    const cases = 1_200;

    for (let index = 0; index < cases; index += 1) {
      const history = makeHistory(random);
      const aggregate = summarise(history);
      const currentAsk = pick(random, [
        null,
        0,
        -1,
        1,
        95,
        100,
        105,
        108,
        130,
        1_000,
        2 ** 31,
        10 ** 12,
      ]);
      const askVolume = pick(random, [
        null,
        0,
        1,
        SIGNAL_CONFIG.minAskVolume - 1,
        SIGNAL_CONFIG.minAskVolume,
        5_000,
      ]);
      const oldInput = { itemId: index, currentAsk, askVolume, history };
      const newInput: SignalInput = {
        itemId: index,
        currentAsk,
        askVolume,
        askAggregate: aggregate,
      };

      const context = JSON.stringify({ seedCase: index, history, currentAsk, askVolume });
      expect(detectSignals([newInput]), context).toEqual(oldDetectSignals(oldInput));
      expect(aggregate, context).toEqual(summarise(history));
    }
  });
});
