import { describe, it, expect } from 'vitest';

import { choose, score, suppressEchoes } from './select.js';
import type { Claim, Finding, PricePattern } from './patterns.js';

/** The moment the picker reads as "now". */
const NOW = new Date('2026-12-01T12:00:00Z');

const HOUR_MS = 3_600_000;

/** A claim about an item, in the shape a finding carries it. */
function claim(overrides: Partial<Claim> = {}): Claim {
  return { kind: 'range_low', value: 100, windowBuckets: 30, windowDays: 30, ...overrides };
}

/** A finding, defaulting to a `history_position` claim about item 1. */
function finding(overrides: Partial<Finding> & Pick<Finding, 'itemId' | 'pattern'>): Finding {
  return {
    significance: 0.5,
    claim: claim(),
    foundAt: NOW,
    score: 0.5,
    ...overrides,
  };
}

/** A finding of one pattern with its own score, for the picker tests. */
function scored(itemId: number, pattern: PricePattern, value: number): Finding {
  return finding({ itemId, pattern, score: value });
}

describe('score', () => {
  it('dampens a pattern that fires six times a day by half', () => {
    expect(score({ significance: 0.8, volumePercentile: 0.5, firingsPerDay: 6 })).toBeCloseTo(
      0.8 * 0.5 * (3 / 6),
      10,
    );
  });

  it('does not dampen a pattern that fires once a day', () => {
    expect(score({ significance: 0.8, volumePercentile: 0.5, firingsPerDay: 1 })).toBeCloseTo(
      0.8 * 0.5,
      10,
    );
  });

  it('treats a pattern that never fired as undampened rather than infinite', () => {
    const value = score({ significance: 0.8, volumePercentile: 0.5, firingsPerDay: 0 });
    expect(value).toBeCloseTo(0.8 * 0.5, 10);
    expect(Number.isFinite(value)).toBe(true);
  });

  it('treats a pattern that fires half a time a day as undampened', () => {
    expect(score({ significance: 0.8, volumePercentile: 0.5, firingsPerDay: 0.5 })).toBeCloseTo(
      0.8 * 0.5,
      10,
    );
  });
});

describe('choose', () => {
  it('returns nothing for no findings', () => {
    expect(choose([], 5, new Map(), NOW)).toEqual([]);
  });

  it('returns nothing when the cap is zero', () => {
    expect(choose([scored(1, 'history_position', 0.9)], 0, new Map(), NOW)).toEqual([]);
  });

  it('takes exactly the cap, highest scores first', () => {
    const picked = choose(
      [
        scored(1, 'history_position', 0.1),
        scored(2, 'history_position', 0.9),
        scored(3, 'history_position', 0.5),
      ],
      2,
      new Map(),
      NOW,
    );

    expect(picked.map((item) => item.score)).toEqual([0.9, 0.5]);
  });

  it('keeps one finding per item, the higher score', () => {
    const picked = choose(
      [scored(1, 'history_position', 0.3), scored(1, 'history_position', 0.7)],
      5,
      new Map(),
      NOW,
    );

    expect(picked).toHaveLength(1);
    expect(picked[0].score).toBe(0.7);
  });

  it('keeps one finding per item on a tie', () => {
    const picked = choose(
      [scored(1, 'history_position', 0.5), scored(1, 'history_position', 0.5)],
      5,
      new Map(),
      NOW,
    );

    expect(picked).toHaveLength(1);
  });

  it('takes the global-best pattern finding at max one, not the first pattern in the order', () => {
    const picked = choose(
      [scored(1, 'history_position', 0.5), scored(2, 'timeline_event', 0.9)],
      1,
      new Map(),
      NOW,
    );

    expect(picked.map((item) => item.pattern)).toEqual(['timeline_event']);
  });

  it('breaks an equal score at max one toward the earlier pattern in the order', () => {
    const picked = choose(
      [scored(2, 'timeline_event', 0.5), scored(1, 'history_position', 0.5)],
      1,
      new Map(),
      NOW,
    );

    expect(picked.map((item) => item.pattern)).toEqual(['history_position']);
  });

  it('takes one of each pattern before a second of either', () => {
    const history = Array.from({ length: 10 }, (_, index) =>
      scored(index + 1, 'history_position', 0.9),
    );
    const event = scored(100, 'timeline_event', 0.1);

    const picked = choose([...history, event], 2, new Map(), NOW);

    expect(picked).toHaveLength(2);
    expect(picked.map((item) => item.pattern)).toEqual(['history_position', 'timeline_event']);
  });

  describe('cooldown', () => {
    const sentAt = new Date('2026-12-01T00:00:00Z');

    function hoursAfter(hours: number): Date {
      return new Date(sentAt.getTime() + hours * HOUR_MS);
    }

    it('drops a state claim 71 hours after a send', () => {
      const state = finding({ itemId: 1, pattern: 'history_position' });
      expect(choose([state], 5, new Map([[1, sentAt]]), hoursAfter(71))).toEqual([]);
    });

    it('keeps a state claim 73 hours after a send', () => {
      const state = finding({ itemId: 1, pattern: 'history_position' });
      expect(choose([state], 5, new Map([[1, sentAt]]), hoursAfter(73))).toHaveLength(1);
    });

    it('drops an event claim 23 hours after a send', () => {
      const event = finding({ itemId: 1, pattern: 'isolated_move' });
      expect(choose([event], 5, new Map([[1, sentAt]]), hoursAfter(23))).toEqual([]);
    });

    it('keeps an event claim 25 hours after a send', () => {
      const event = finding({ itemId: 1, pattern: 'isolated_move' });
      expect(choose([event], 5, new Map([[1, sentAt]]), hoursAfter(25))).toHaveLength(1);
    });

    it('holds a timeline_event like the level fact it is', () => {
      const event = finding({ itemId: 1, pattern: 'timeline_event' });

      expect(choose([event], 5, new Map([[1, sentAt]]), hoursAfter(48))).toEqual([]);
      expect(choose([event], 5, new Map([[1, sentAt]]), hoursAfter(73))).toHaveLength(1);
    });

    it('keeps a claim inside its window when the cooldown is overridden to zero', () => {
      const state = finding({ itemId: 1, pattern: 'history_position' });
      const picked = choose([state], 5, new Map([[1, sentAt]]), hoursAfter(1), {
        state: 0,
        event: 0,
      });
      expect(picked).toHaveLength(1);
    });
  });

  it('returns the same order for the same input', () => {
    const input = [
      scored(3, 'history_position', 0.4),
      scored(1, 'isolated_move', 0.8),
      scored(2, 'volume_regime', 0.6),
      scored(4, 'timeline_event', 0.7),
      scored(5, 'history_position', 0.9),
    ];

    const first = choose(input, 4, new Map(), NOW).map((item) => item.itemId);
    const second = choose(input, 4, new Map(), NOW).map((item) => item.itemId);

    expect(first).toEqual(second);
  });
});

describe('suppressEchoes', () => {
  const day = new Date('2026-12-01T00:00:00Z');

  it('drops a finding the digest moved the same way on the same day', () => {
    const low = finding({ itemId: 1, pattern: 'history_position', claim: claim() });
    const digest = [{ itemId: 1, direction: 'down' as const, day }];

    expect(suppressEchoes([low], digest)).toEqual([]);
  });

  it('keeps a finding the digest moved the same way on another day', () => {
    const low = finding({ itemId: 1, pattern: 'history_position', claim: claim() });
    const digest = [
      { itemId: 1, direction: 'down' as const, day: new Date('2026-11-30T00:00:00Z') },
    ];

    expect(suppressEchoes([low], digest)).toHaveLength(1);
  });

  it('keeps a finding the digest moved the opposite way', () => {
    const low = finding({ itemId: 1, pattern: 'history_position', claim: claim() });
    const digest = [{ itemId: 1, direction: 'up' as const, day }];

    expect(suppressEchoes([low], digest)).toHaveLength(1);
  });

  it('keeps a volume finding even when the item is in the digest', () => {
    const volume = finding({
      itemId: 1,
      pattern: 'volume_regime',
      claim: claim({ kind: 'volume', value: 500 }),
    });
    const digest = [{ itemId: 1, direction: 'down' as const, day }];

    expect(suppressEchoes([volume], digest)).toHaveLength(1);
  });

  it('matches a down streak against a down echo and not an up echo', () => {
    const streak = finding({
      itemId: 1,
      pattern: 'timeline_event',
      claim: claim({ kind: 'streak', value: -3 }),
    });

    expect(suppressEchoes([streak], [{ itemId: 1, direction: 'down' as const, day }])).toEqual([]);
    expect(suppressEchoes([streak], [{ itemId: 1, direction: 'up' as const, day }])).toHaveLength(
      1,
    );
  });
});
