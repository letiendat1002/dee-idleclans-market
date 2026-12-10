/**
 * Whether the market feed is fresh enough to act on.
 *
 * Five missed two-minute polls mean the feed is broken; a card built from it
 * would present a past market as the current one. Both the alert dispatcher
 * and the digest read this same cap so they cannot drift apart.
 */
export const MAX_STALE_MS = 10 * 60_000;

/** True when there is no snapshot, or the newest one is older than the cap. */
export function isSnapshotStale(now: Date, snapshotAt: Date | null): boolean {
  return snapshotAt === null || now.getTime() - snapshotAt.getTime() > MAX_STALE_MS;
}
