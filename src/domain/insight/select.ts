/**
 * Which findings are worth a card.
 *
 * The patterns say what an item's history may claim; this module says which of
 * those claims reach a channel. It ranks a finding by how much it matters, keeps
 * one claim per item and one per pattern until every pattern has spoken, holds
 * each item to a cooldown, and drops a claim the daily digest already made.
 *
 * The module is pure: no clock, no database, no network. `now` is an argument
 * and `lastSentByItem` is a map the caller read from the delivery table.
 */
import { LEVEL_PATTERNS } from './patterns.js';
import type { Finding, PricePattern } from './patterns.js';

/** One hour in milliseconds -- the unit a cooldown is written in. */
const HOUR_MS = 3_600_000;

/**
 * How long an item is silent after a card, by the shape of its claim.
 *
 * A state that keeps being true may repeat sooner than a one-off move: a low
 * still sitting at the bottom of its range is the same fact tomorrow, while a
 * move that already happened is news only once.
 */
const COOLDOWN_MS = { state: 72 * HOUR_MS, event: 24 * HOUR_MS };

/** The patterns in queue order: the tie-break of a round and the order of its heads. */
const PATTERN_ORDER: PricePattern[] = [
  'history_position',
  'isolated_move',
  'volume_regime',
  'timeline_event',
];

/**
 * The shape of a claim: a level fact is a state, a one-off move is an event.
 *
 * The queue classifies with the same set (`LEVEL_PATTERNS`), so a claim cannot
 * wait one window in the picker and another in `insight_claims`.
 */
function cooldownClass(pattern: PricePattern): 'state' | 'event' {
  return LEVEL_PATTERNS.has(pattern) ? 'state' : 'event';
}

/** How long a claim of this pattern is held back after a card, in milliseconds. */
export function cooldownMs(pattern: PricePattern): number {
  return COOLDOWN_MS[cooldownClass(pattern)];
}

/**
 * How much a finding matters, between 0 and 1.
 *
 * A claim is worth more when it is significant and the item is heavily traded,
 * and worth less when the pattern fires on the item every day: a claim that
 * fires constantly is not news. A pattern that has never fired carries no
 * dampening, because its rate is unknown rather than infinite.
 */
export function score(input: {
  significance: number;
  volumePercentile: number;
  firingsPerDay: number;
}): number {
  const dampening = input.firingsPerDay > 0 ? Math.min(1, 3 / input.firingsPerDay) : 1;
  return input.significance * input.volumePercentile * dampening;
}

/** The UTC day a moment falls on, as a number that compares two days. */
function utcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** The direction a claim points, or null when it makes no directional claim. */
function directionOf(finding: Finding): 'up' | 'down' | null {
  switch (finding.claim.kind) {
    case 'range_low':
    case 'new_low':
    case 'percentile':
      return 'down';
    case 'range_high':
    case 'new_high':
      return 'up';
    case 'streak':
    case 'isolated':
      if (finding.claim.value > 0) return 'up';
      if (finding.claim.value < 0) return 'down';
      return null;
    case 'volume':
      return null;
  }
}

/**
 * The findings to post, in the order to post them.
 *
 * A finding inside its item's cooldown is dropped; the survivors collapse to
 * one per item, keeping the highest score; then each round offers the best
 * remaining finding of every pattern, best first, until `max` is reached. An
 * equal score is won by the earlier pattern in `PATTERN_ORDER`. The result is
 * the same for the same input, and nothing here reads the clock or draws a
 * random number.
 */
export function choose(
  findings: Finding[],
  max: number,
  lastSentByItem: Map<number, Date>,
  now: Date,
  cooldownMs: { state: number; event: number } = COOLDOWN_MS,
): Finding[] {
  if (max <= 0) return [];

  const eligible = findings.filter((finding) => {
    const lastSent = lastSentByItem.get(finding.itemId);
    if (lastSent === undefined) return true;
    return now.getTime() - lastSent.getTime() >= cooldownMs[cooldownClass(finding.pattern)];
  });

  const ranked = [...eligible].sort((a, b) => b.score - a.score || a.itemId - b.itemId);
  const seen = new Set<number>();
  const collapsed: Finding[] = [];
  for (const finding of ranked) {
    if (seen.has(finding.itemId)) continue;
    seen.add(finding.itemId);
    collapsed.push(finding);
  }

  const queues = new Map<PricePattern, Finding[]>();
  for (const finding of collapsed) {
    const queue = queues.get(finding.pattern) ?? [];
    queue.push(finding);
    queues.set(finding.pattern, queue);
  }
  for (const queue of queues.values()) {
    queue.sort((a, b) => b.score - a.score || a.itemId - b.itemId);
  }

  const picked: Finding[] = [];
  while (picked.length < max) {
    const round = [...queues.entries()]
      .filter(([, queue]) => queue.length > 0)
      .sort(
        ([aPattern, aQueue], [bPattern, bQueue]) =>
          bQueue[0].score - aQueue[0].score ||
          PATTERN_ORDER.indexOf(aPattern) - PATTERN_ORDER.indexOf(bPattern),
      );
    if (round.length === 0) break;

    for (const [, queue] of round) {
      if (picked.length >= max) break;
      const next = queue.shift();
      if (next !== undefined) picked.push(next);
    }
  }
  return picked;
}

/**
 * Drop a finding the daily digest already moved the same way, on the same day.
 *
 * The digest and the insight channel share a reader, so repeating one of its
 * moves teaches the reader to ignore both. A volume claim carries no price
 * direction and is never suppressed by a price echo.
 */
export function suppressEchoes(
  findings: Finding[],
  digest: Array<{ itemId: number; direction: 'up' | 'down'; day: Date }>,
): Finding[] {
  return findings.filter((finding) => {
    const direction = directionOf(finding);
    if (direction === null) return true;
    const day = utcDay(finding.foundAt);
    return !digest.some(
      (entry) =>
        entry.itemId === finding.itemId &&
        entry.direction === direction &&
        utcDay(entry.day) === day,
    );
  });
}
