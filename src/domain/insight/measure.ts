/**
 * How often a claim still holds at the next observation.
 *
 * A pattern that fires on everything is not news, and a claim that is gone by
 * the next trade was never a fact about the item. This module answers the
 * second question: the same decile for a price claim, the same direction and at
 * least half the move for an event claim. The measurement tool reads the answer
 * per pattern and holds each one to the gate before it may post.
 *
 * The rest of the module asks what a claim leaves behind: whether it held at
 * each of the observations after it, how much of its move survived, and how
 * much of that move was given back.
 *
 * The module is pure: no clock, no database, no network. The window travels
 * with the sample because a decile has no meaning without it.
 */
import { LEVEL_PATTERNS, type Claim, type PricePattern } from './patterns.js';

/** The claims that are read as a position in the window's price range. */
const RANGE_KINDS: ReadonlySet<Claim['kind']> = new Set([
  'range_low',
  'range_high',
  'percentile',
  'new_low',
  'new_high',
]);

/** The direction an event claim points, or null when it points nowhere. */
function signOf(value: number): number {
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}

/**
 * The tenth of the window's price range a value falls in, from 0 to 9.
 *
 * A window without a range -- one value, or every value the same -- has no
 * tenths to divide into, so it answers 0. A value outside the range clamps to
 * the end it passed: a price below everything the window observed is at its
 * bottom, however far below.
 */
export function decileIn(window: number[], value: number): number {
  if (window.length === 0) return 0;

  let low = window[0];
  let high = window[0];
  for (const entry of window) {
    if (entry < low) low = entry;
    if (entry > high) high = entry;
  }

  const span = high - low;
  if (span === 0) return 0;

  const share = (value - low) / span;
  if (share <= 0) return 0;
  if (share >= 1) return 9;
  return Math.floor(share * 10);
}

/**
 * Whether a claim still holds at the next observation.
 *
 * A price claim holds while the price stays in the same tenth of the range it
 * was claimed from -- a low that climbs out of the bottom tenth has stopped
 * being the same low. An event claim holds while the move keeps its direction
 * and keeps at least half of its size: a residual of -4 still holds at -2, and
 * a volume rate that halves still describes the same regime. A claim whose
 * next observation never arrives is not verified, so it does not hold.
 */
export function stillHolds(
  kind: Claim['kind'],
  claimValue: number,
  nextValue: number | null,
  window: number[],
): boolean {
  if (nextValue === null) return false;

  if (RANGE_KINDS.has(kind)) {
    return decileIn(window, nextValue) === decileIn(window, claimValue);
  }

  if (claimValue === 0) return false;

  return (
    signOf(nextValue) === signOf(claimValue) && Math.abs(nextValue) >= Math.abs(claimValue) / 2
  );
}

/** One claim and what the next observation of the same item said. */
export interface PersistenceSample {
  kind: Claim['kind'];
  value: number;
  next: number | null;
  window: number[];
}

/**
 * The share of claims that still held at the next observation, 0 when none.
 *
 * A firing without a later observation counts against the pattern: a claim
 * that cannot be checked is not evidence that it is true.
 */
export function persistence(samples: PersistenceSample[]): number {
  if (samples.length === 0) return 0;

  let held = 0;
  for (const sample of samples) {
    if (stillHolds(sample.kind, sample.value, sample.next, sample.window)) held += 1;
  }
  return held / samples.length;
}

/**
 * Whether the claim still held at each later observation, in order; null where
 * the observation does not exist.
 *
 * The same question as `stillHolds`, asked of a whole series at once: each
 * later observation is read on its own terms, and the window the claim was
 * made about is the window every one of them is read against. An observation
 * that does not exist answers null rather than false -- history that has not
 * happened yet is not evidence against the claim, and a mean that counted it
 * as a failure would measure the calendar rather than the claim.
 */
export function heldAt(
  kind: Claim['kind'],
  claimValue: number,
  later: Array<number | null>,
  window: number[],
): Array<boolean | null> {
  return later.map((entry) =>
    entry === null ? null : stillHolds(kind, claimValue, entry, window),
  );
}

/**
 * The share of a move that survived, ignoring direction: |next| / |claim|.
 * Null when the claim is 0 or the observation is missing.
 *
 * The direction is dropped on purpose: a fall that keeps its size is as much a
 * surviving move as a rise that does, and the claim never said which way it
 * pointed. A claim of zero has no size to keep, so it answers null instead of
 * a number no observation could be compared with.
 */
export function retention(claimValue: number, nextValue: number | null): number | null {
  if (nextValue === null) return null;
  if (claimValue === 0) return null;

  return Math.abs(nextValue) / Math.abs(claimValue);
}

/**
 * The share of the move from `before` to `claim` that `after` gave back:
 * (claim - after) / (claim - before). Null when the move is 0 or `after` is
 * missing. Clamped to [0, 1].
 *
 * The answer is a share of a move, so it cannot leave [0, 1]: a price that
 * overshot the level it came from gave the whole move back and more, and it
 * counts as fully reverted rather than as more than fully reverted, while a
 * price that kept going the other way gave nothing back. A move of zero has no
 * share to give, so it answers null.
 */
export function reversion(before: number, claim: number, after: number | null): number | null {
  if (after === null) return null;

  const move = claim - before;
  if (move === 0) return null;

  const share = (claim - after) / move;
  return Math.min(Math.max(share, 0), 1);
}

/** The readings one pattern produced in a replay, each `null` when it had none. */
export interface Reading {
  findings: number;
  lift: number | null;
  heldAt3: number | null;
  reversion3: number | null;
  retention: number | null;
}

/**
 * The floors a claim must clear to be worth a reader's attention.
 *
 * Fixed on 2026-11-30 *before* the threshold sweep ran, so the bar cannot be
 * fitted to the numbers it judges. The single number they replace (0.80 state,
 * 0.70 event) asked a spike to repeat itself, which is the one thing a spike
 * does not do: it failed every pattern while saying nothing about whether the
 * claim was true.
 */
export const FLOORS = {
  lift: 2,
  heldAt3: 0.25,
  reversion3: 0.5,
  retention: 0.5,
  minFindings: 20,
} as const;

/** What the floors say about one pattern's readings. */
export type Verdict = 'pass' | 'fail' | 'unmeasured';

/**
 * Hold one pattern's readings to the floors.
 *
 * A level fact has to raise the odds of the claim holding tomorrow above the
 * pattern's own base rate and still hold three days later. A move has to give
 * more than half of itself back within three observations, or keep more than
 * half its size: a move that does neither is noise the reader should not be
 * told. Too few firings is not a verdict, it is an absence of one.
 */
export function verdict(pattern: PricePattern, reading: Reading): Verdict {
  if (reading.findings < FLOORS.minFindings) return 'unmeasured';

  if (LEVEL_PATTERNS.has(pattern)) {
    const lifts = reading.lift !== null && reading.lift >= FLOORS.lift;
    const holds = reading.heldAt3 !== null && reading.heldAt3 >= FLOORS.heldAt3;
    return lifts && holds ? 'pass' : 'fail';
  }

  const reverts = reading.reversion3 !== null && reading.reversion3 >= FLOORS.reversion3;
  const keeps = reading.retention !== null && reading.retention >= FLOORS.retention;
  return reverts || keeps ? 'pass' : 'fail';
}
