import { describe, expect, it } from 'vitest';
import {
  archiveWindow,
  buildPublicArchive,
  PUBLIC_ARCHIVE_SOURCE,
  type PublicArchiveIndexRow,
  type PublicArchivePriceRow,
  type PublicArchiveSnapshotRow,
} from './publicArchive.js';

const GENERATED = new Date('2026-12-27T08:20:00Z');
const WINDOW_START = '2026-11-12';
const WINDOW_END = '2026-12-26';

function price(overrides: Partial<PublicArchivePriceRow> = {}): PublicArchivePriceRow {
  return {
    itemId: 8,
    name: 'Teak log',
    day: WINDOW_END,
    close: 108,
    ...overrides,
  };
}

function snapshot(overrides: Partial<PublicArchiveSnapshotRow> = {}): PublicArchiveSnapshotRow {
  return {
    itemId: 8,
    capturedAt: '2026-12-27T08:20:36Z',
    ask: 135,
    bid: 46,
    askVolume: 1_892_886,
    bidVolume: 9_518,
    ...overrides,
  };
}

function indexRow(overrides: Partial<PublicArchiveIndexRow> = {}): PublicArchiveIndexRow {
  return {
    day: '2026-12-26',
    dailyMedianReturn: 0,
    contributors: 108,
    methodVersion: 'v2',
    ...overrides,
  };
}

function build(
  prices: PublicArchivePriceRow[],
  snapshots: PublicArchiveSnapshotRow[] = [],
  index: PublicArchiveIndexRow[] = [],
) {
  return buildPublicArchive({ generatedAt: GENERATED, prices, snapshots, index });
}

describe('archiveWindow', () => {
  it('covers 45 completed UTC days ending the day before generation', () => {
    expect(archiveWindow(GENERATED)).toEqual({
      start: WINDOW_START,
      end: WINDOW_END,
      days: 45,
    });
  });

  it('is the same regardless of the time of day in UTC', () => {
    expect(archiveWindow(new Date('2026-12-27T00:00:00Z'))).toEqual({
      start: WINDOW_START,
      end: WINDOW_END,
      days: 45,
    });
    expect(archiveWindow(new Date('2026-12-27T23:59:59Z'))).toEqual({
      start: WINDOW_START,
      end: WINDOW_END,
      days: 45,
    });
  });

  it('crosses the UTC year boundary without shrinking the window', () => {
    expect(archiveWindow(new Date('2027-01-01T00:00:00Z'))).toEqual({
      start: '2026-11-17',
      end: '2026-12-31',
      days: 45,
    });
  });

  it('rejects an invalid generation time', () => {
    expect(() => archiveWindow(new Date('not-a-date'))).toThrow(/valid Date/);
  });
});

describe('buildPublicArchive — window and coverage', () => {
  it('includes rows on both window edges and excludes rows outside it', () => {
    const archive = build([
      price({ day: WINDOW_START, close: 110 }),
      price({ day: WINDOW_END, close: 108 }),
      price({ day: '2026-11-11', close: 999 }),
      price({ day: '2026-12-27', close: 999 }),
    ]);

    expect(archive.window).toEqual({ start: WINDOW_START, end: WINDOW_END, days: 45 });
    expect(archive.items[0]?.days).toEqual([
      { day: WINDOW_START, close: 110 },
      { day: WINDOW_END, close: 108 },
    ]);
    expect(archive.items[0]?.storedDays).toBe(2);
  });

  it('drops an item whose only rows are outside the window', () => {
    const archive = build([price({ day: '2026-11-11', close: 100 })]);

    expect(archive.items).toEqual([]);
  });

  it('preserves missing days as gaps instead of filling them', () => {
    const archive = build([
      price({ day: WINDOW_START, close: 110 }),
      price({ day: '2026-11-14', close: 106 }),
      price({ day: WINDOW_END, close: 108 }),
    ]);

    expect(archive.items[0]?.days.map((day) => day.day)).toEqual([
      WINDOW_START,
      '2026-11-14',
      WINDOW_END,
    ]);
    expect(archive.items[0]?.storedDays).toBe(3);
  });

  it('keeps item id 0 and groups its days', () => {
    const archive = build([price({ itemId: 0, name: 'Spruce log', close: 5 })]);

    expect(archive.items[0]?.id).toBe(0);
    expect(archive.items[0]?.name).toBe('Spruce log');
  });

  it('drops zero and null closes instead of turning them into a price', () => {
    const archive = build([
      price({ day: '2026-12-24', close: 0 }),
      price({ day: '2026-12-25', close: null }),
      price({ day: '2026-12-26', close: 108 }),
    ]);

    expect(archive.items[0]?.days).toEqual([{ day: '2026-12-26', close: 108 }]);
  });

  it('drops an item that has no offer on every day', () => {
    const archive = build([
      price({ day: '2026-12-24', close: 0 }),
      price({ day: '2026-12-26', close: null }),
    ]);

    expect(archive.items).toEqual([]);
  });
});

describe('buildPublicArchive — items and validation', () => {
  it('sorts items by display name and falls back to Unknown item', () => {
    const archive = build([
      price({ itemId: 8, name: 'Teak log' }),
      price({ itemId: 31, name: 'Coal ore' }),
      price({ itemId: 99, name: null }),
      price({ itemId: 100, name: '   ' }),
    ]);

    expect(archive.items.map((item) => [item.id, item.name])).toEqual([
      [31, 'Coal ore'],
      [8, 'Teak log'],
      [99, 'Unknown item'],
      [100, 'Unknown item'],
    ]);
  });

  it('rejects duplicate days and malformed rows instead of guessing', () => {
    expect(() => build([price(), price()])).toThrow(/Duplicate daily close/);
    expect(() => build([price({ day: '2026-02-31' })])).toThrow(/Invalid UTC day/);
    expect(() => build([price({ itemId: -1 })])).toThrow(/Invalid item id/);
    expect(() => build([price({ close: -1 })])).toThrow(/Invalid sell-price close/);
    expect(() => build([price({ close: 1.5 })])).toThrow(/Invalid sell-price close/);
  });

  it('emits no extra raw history fields', () => {
    const archive = build([price()]);
    const text = JSON.stringify(archive);

    for (const forbidden of [
      'bidClose',
      'bid_close',
      'bidOpen',
      'bid_open',
      'samples',
      'open',
      'high',
      'low',
      'tradeAverage',
      'avg1d',
    ]) {
      expect(text).not.toContain(forbidden);
    }
    expect(Object.keys(archive).sort()).toEqual([
      'generatedAt',
      'items',
      'marketPulse',
      'source',
      'window',
    ]);
    expect(Object.keys(archive.items[0] ?? {}).sort()).toEqual([
      'days',
      'id',
      'latest',
      'name',
      'storedDays',
    ]);
  });
});

describe('buildPublicArchive — latest snapshot', () => {
  it('keeps the newest snapshot per item, separate from the daily line', () => {
    const archive = build(
      [price()],
      [
        snapshot({ capturedAt: '2026-12-27T08:10:00Z', ask: 130 }),
        snapshot({ capturedAt: '2026-12-27T08:20:36Z', ask: 135, bid: 46 }),
      ],
    );

    expect(archive.items[0]?.days).toEqual([{ day: WINDOW_END, close: 108 }]);
    expect(archive.items[0]?.latest).toEqual({
      snapshotAt: '2026-12-27T08:20:36.000Z',
      sellPrice: 135,
      sellUnits: 1_892_886,
      buyOrder: 46,
      buyUnits: 9_518,
    });
  });

  it('turns a zero side into no offer while preserving the other side', () => {
    const archive = build([price()], [snapshot({ ask: 0, bid: 46, askVolume: 0, bidVolume: 7 })]);

    expect(archive.items[0]?.latest).toEqual({
      snapshotAt: '2026-12-27T08:20:36.000Z',
      sellPrice: null,
      sellUnits: 0,
      buyOrder: 46,
      buyUnits: 7,
    });
  });

  it('has no latest snapshot when the export has none for the item', () => {
    const archive = build([price()], [snapshot({ itemId: 999 })]);

    expect(archive.items[0]?.latest).toBeNull();
  });

  it('rejects an invalid snapshot value or capture time', () => {
    expect(() => build([price()], [snapshot({ ask: -1 })])).toThrow(/Invalid snapshot value/);
    expect(() => build([price()], [snapshot({ bidVolume: -5 })])).toThrow(/Invalid snapshot units/);
    expect(() => build([price()], [snapshot({ capturedAt: 'nope' })])).toThrow(
      /Invalid snapshot capture time/,
    );
  });
});

describe('buildPublicArchive — market pulse', () => {
  it('orders pulse days and keeps zero returns and contributor metadata', () => {
    const archive = build(
      [price()],
      [],
      [
        indexRow({ day: '2026-12-18', dailyMedianReturn: -0.0068, contributors: 110 }),
        indexRow({ day: '2026-12-14', dailyMedianReturn: 0.0121, contributors: 108 }),
        indexRow({ day: '2026-12-26', dailyMedianReturn: 0, contributors: 108 }),
      ],
    );

    expect(archive.marketPulse).toEqual([
      {
        day: '2026-12-14',
        dailyMedianReturn: 0.0121,
        contributors: 108,
        methodVersion: 'v2',
      },
      {
        day: '2026-12-18',
        dailyMedianReturn: -0.0068,
        contributors: 110,
        methodVersion: 'v2',
      },
      { day: '2026-12-26', dailyMedianReturn: 0, contributors: 108, methodVersion: 'v2' },
    ]);
  });

  it('keeps gaps in the pulse instead of filling missing days', () => {
    const archive = build(
      [price()],
      [],
      [
        indexRow({ day: '2026-12-14', dailyMedianReturn: 0.0121 }),
        indexRow({ day: '2026-12-26', dailyMedianReturn: 0 }),
      ],
    );

    expect(archive.marketPulse.map((day) => day.day)).toEqual(['2026-12-14', '2026-12-26']);
  });

  it('excludes pulse rows outside the window and rejects malformed metadata', () => {
    const archive = build(
      [price()],
      [],
      [indexRow({ day: '2026-11-11' }), indexRow({ day: '2026-12-27' })],
    );
    expect(archive.marketPulse).toEqual([]);

    expect(() => build([price()], [], [indexRow({ contributors: -1 })])).toThrow(
      /Invalid contributor count/,
    );
    expect(() => build([price()], [], [indexRow({ methodVersion: ' ' })])).toThrow(
      /Missing index method version/,
    );
    expect(() => build([price()], [], [indexRow(), indexRow()])).toThrow(/Duplicate index day/);
  });

  it('records no index level or extra pulse fields', () => {
    const archive = build([price()], [], [indexRow()]);

    expect(Object.keys(archive.marketPulse[0] ?? {}).sort()).toEqual([
      'contributors',
      'dailyMedianReturn',
      'day',
      'methodVersion',
    ]);
    expect(JSON.stringify(archive)).not.toMatch(/indexLevel|indexValue|cumulative/);
  });

  it('keeps the source constant and generated timestamp in the envelope', () => {
    const archive = build([price()]);

    expect(archive.source).toBe(PUBLIC_ARCHIVE_SOURCE);
    expect(archive.source).toBe('Idle Clans public market API');
    expect(archive.generatedAt).toBe('2026-12-27T08:20:00.000Z');
  });
});
