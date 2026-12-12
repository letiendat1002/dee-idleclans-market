import { describe, it, expect } from 'vitest';
import { assessBootGap } from './bootGap.js';

describe('assessBootGap', () => {
  it('reports nothing when no snapshot exists yet', () => {
    expect(assessBootGap(null, new Date('2026-12-12T05:02:00Z'))).toEqual({
      gapMinutes: 0,
      shouldNotify: false,
      line: '',
    });
  });

  it('stays quiet through a restart-sized gap', () => {
    // A watchdog-restarted bot boots minutes after the collector's last poll.
    const gap = assessBootGap(new Date('2026-12-12T04:59:00Z'), new Date('2026-12-12T05:02:00Z'));

    expect(gap).toEqual({ gapMinutes: 3, shouldNotify: false, line: '' });
  });

  it('names a half-hour silence with the last snapshot clock', () => {
    const gap = assessBootGap(new Date('2026-12-12T04:28:00Z'), new Date('2026-12-12T05:02:00Z'));

    expect(gap).toEqual({
      gapMinutes: 34,
      shouldNotify: true,
      line: 'Back online · offline 34 min · snapshot cuối 04:28Z',
    });
  });

  it('pads the snapshot clock and rolls hours into the gap', () => {
    const gap = assessBootGap(new Date('2026-12-12T04:05:00Z'), new Date('2026-12-12T06:10:00Z'));

    expect(gap.line).toBe('Back online · offline 2h 5m · snapshot cuối 04:05Z');
    expect(gap.gapMinutes).toBe(125);
  });

  it('notifies at exactly the threshold, not below it', () => {
    const atTen = assessBootGap(new Date('2026-12-12T04:52:00Z'), new Date('2026-12-12T05:02:00Z'));
    const atNine = assessBootGap(
      new Date('2026-12-12T04:53:00Z'),
      new Date('2026-12-12T05:02:00Z'),
    );

    expect(atTen.shouldNotify).toBe(true);
    expect(atNine.shouldNotify).toBe(false);
  });

  it('takes the threshold from the caller', () => {
    const gap = assessBootGap(
      new Date('2026-12-12T05:01:00Z'),
      new Date('2026-12-12T05:02:00Z'),
      0,
    );

    expect(gap.shouldNotify).toBe(true);
    expect(gap.line).toBe('Back online · offline 1 min · snapshot cuối 05:01Z');
  });
});
