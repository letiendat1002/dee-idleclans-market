/**
 * How long the market stayed silent before this boot.
 *
 * The bot and the collector are separate processes: a watchdog restart of a
 * wedged bot leaves the collector polling, so the gap since the newest
 * snapshot stays at the poll cadence and the watchdog's own notices already
 * explain it. Only a gap past the threshold — the host or the whole pipeline
 * was down — earns a line in the updates channel saying so.
 */

/** The shortest silence worth explaining, in minutes. */
export const BOOT_NOTICE_MIN_GAP_MINUTES = 10;

/** The reading of one boot: how long the silence was, and whether to say so. */
export interface BootGap {
  /** Whole minutes between the newest snapshot and now; 0 when there is none. */
  gapMinutes: number;
  shouldNotify: boolean;
  /** The line for the updates channel; empty unless shouldNotify. */
  line: string;
}

/**
 * Work out the silence before this boot.
 *
 * A series with no snapshot at all has no silence to report. The clock is
 * handed in so the decision stays pure.
 */
export function assessBootGap(
  lastSnapshotAt: Date | null,
  now: Date,
  minGapMinutes: number = BOOT_NOTICE_MIN_GAP_MINUTES,
): BootGap {
  if (lastSnapshotAt === null) {
    return { gapMinutes: 0, shouldNotify: false, line: '' };
  }

  const gapMinutes = Math.max(0, Math.floor((now.getTime() - lastSnapshotAt.getTime()) / 60_000));
  if (gapMinutes < minGapMinutes) {
    return { gapMinutes, shouldNotify: false, line: '' };
  }

  const gap =
    gapMinutes < 60 ? `${gapMinutes} min` : `${Math.floor(gapMinutes / 60)}h ${gapMinutes % 60}m`;
  const hh = String(lastSnapshotAt.getUTCHours()).padStart(2, '0');
  const mm = String(lastSnapshotAt.getUTCMinutes()).padStart(2, '0');
  return {
    gapMinutes,
    shouldNotify: true,
    line: `Back online · offline ${gap} · snapshot cuối ${hh}:${mm}Z`,
  };
}
