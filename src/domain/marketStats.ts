/**
 * The market-wide reading of an item's volume.
 *
 * Two units an hour is the floor: below it an item is not a market at all.
 * Twenty units an hour is the ceiling: from there the volume is no longer what
 * holds the item back. The answer is between 0 and 1.
 */
const TRUST_FLOOR = 2;
const TRUST_SPAN = 18;

/** How much an item's volume makes its return worth reading. */
export function trust(unitsPerHour: number): number {
  const raw = (unitsPerHour - TRUST_FLOOR) / TRUST_SPAN;
  return Math.min(Math.max(raw, 0), 1);
}
