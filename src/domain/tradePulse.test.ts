import { describe, expect, it } from 'vitest';
import {
  TRADE_PULSE_SCHEMA_VERSION,
  isTradePulseSnapshot,
  parseTradePulseSummary,
  type TradePulseSnapshot,
} from './tradePulse.js';

const AT = '2026-12-26T07:30:00Z';

function item(
  itemId: number,
  tradeVolume: number,
  maxTradePrice: number,
  lastTradeTimestamp = AT,
): Record<string, unknown> {
  return { itemId, tradeVolume, maxTradePrice, lastTradeTimestamp };
}

/** A payload in the vendor's keyed-by-item-id shape, with optional extras. */
function summary(items: Array<Record<string, unknown>>): Record<string, Record<string, unknown>> {
  return Object.fromEntries(items.map((row) => [String(row.itemId), row]));
}

function snapshot(overrides: Record<string, unknown> = {}): TradePulseSnapshot {
  return {
    schemaVersion: TRADE_PULSE_SCHEMA_VERSION,
    mostTraded: [
      { itemId: 1, tradeVolume: 100, maxTradePrice: 50 },
      { itemId: 2, tradeVolume: 10, maxTradePrice: 500 },
    ],
    highestPriced: [
      { itemId: 2, tradeVolume: 10, maxTradePrice: 500 },
      { itemId: 1, tradeVolume: 100, maxTradePrice: 50 },
    ],
    itemsTraded: 2,
    totalUnits: 110,
    latestTradeAt: Date.parse(AT),
    fetchedAt: Date.parse(AT),
    ...overrides,
  } as TradePulseSnapshot;
}

describe('parseTradePulseSummary', () => {
  it('ranks both lists, keeps item 0 and derives totals and the latest window', () => {
    const parsed = parseTradePulseSummary(
      summary([
        item(0, 300, 90, '2026-12-26T07:30:00Z'),
        item(10, 500, 50, '2026-12-26T07:00:00Z'),
        item(11, 500, 100, '2026-12-26T07:30:00Z'),
        item(12, 100, 500, '2026-12-26T06:30:00Z'),
        item(13, 50, 300, '2026-12-26T08:00:00Z'),
        item(14, 20, 200, '2026-12-26T05:00:00Z'),
        item(15, 10, 150, '2026-12-26T04:00:00Z'),
        item(16, 5, 100, '2026-12-26T03:00:00Z'),
      ]),
    );

    expect(parsed).toEqual({
      mostTraded: [
        { itemId: 10, tradeVolume: 500, maxTradePrice: 50 },
        { itemId: 11, tradeVolume: 500, maxTradePrice: 100 },
        { itemId: 0, tradeVolume: 300, maxTradePrice: 90 },
        { itemId: 12, tradeVolume: 100, maxTradePrice: 500 },
        { itemId: 13, tradeVolume: 50, maxTradePrice: 300 },
      ],
      highestPriced: [
        { itemId: 12, tradeVolume: 100, maxTradePrice: 500 },
        { itemId: 13, tradeVolume: 50, maxTradePrice: 300 },
        { itemId: 14, tradeVolume: 20, maxTradePrice: 200 },
        { itemId: 15, tradeVolume: 10, maxTradePrice: 150 },
        { itemId: 11, tradeVolume: 500, maxTradePrice: 100 },
      ],
      itemsTraded: 8,
      totalUnits: 1485,
      latestTradeAt: Date.parse('2026-12-26T08:00:00Z'),
    });
  });

  it('sorts equal prices by item id and caps each list at five', () => {
    const parsed = parseTradePulseSummary(
      summary([
        item(7, 1, 500),
        item(3, 1, 500),
        item(5, 1, 500),
        item(9, 1, 500),
        item(2, 1, 500),
        item(4, 1, 500),
        item(6, 1, 100),
      ]),
    );

    expect(parsed?.highestPriced.map((row) => row.itemId)).toEqual([2, 3, 4, 5, 7]);
    expect(parsed?.mostTraded.map((row) => row.itemId)).toEqual([2, 3, 4, 5, 6]);
  });

  it('breaks equal-value ties by item id even when non-numeric keys arrive in reverse order', () => {
    const parsed = parseTradePulseSummary({
      zeta: item(9, 50, 100),
      beta: item(8, 50, 100),
      alpha: item(7, 50, 100),
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.mostTraded.map((row) => row.itemId)).toEqual([7, 8, 9]);
    expect(parsed?.highestPriced.map((row) => row.itemId)).toEqual([7, 8, 9]);
  });

  it('accepts an empty summary as an empty result', () => {
    expect(parseTradePulseSummary({})).toEqual({
      mostTraded: [],
      highestPriced: [],
      itemsTraded: 0,
      totalUnits: 0,
      latestTradeAt: null,
    });
  });

  it('drops zero-volume items from most traded and zero-priced items from highest priced', () => {
    const parsed = parseTradePulseSummary(
      summary([item(1, 0, 50), item(2, 500, 0), item(3, 10, 100)]),
    );

    expect(parsed?.mostTraded.map((row) => row.itemId)).toEqual([2, 3]);
    expect(parsed?.highestPriced.map((row) => row.itemId)).toEqual([3]);
    expect(parsed?.itemsTraded).toBe(2);
    expect(parsed?.totalUnits).toBe(510);
  });

  it('round-trips an all-zero-volume summary as an empty valid snapshot', () => {
    const parsed = parseTradePulseSummary(summary([item(1, 0, 50), item(2, 0, 10)]));

    expect(parsed).not.toBeNull();
    expect(parsed).toEqual({
      mostTraded: [],
      highestPriced: [],
      itemsTraded: 0,
      totalUnits: 0,
      latestTradeAt: null,
    });
    expect(
      isTradePulseSnapshot({
        schemaVersion: TRADE_PULSE_SCHEMA_VERSION,
        ...(parsed as NonNullable<typeof parsed>),
        fetchedAt: Date.parse(AT),
      }),
    ).toBe(true);
  });

  it('ignores bucket arrays and averages, and mutating them cannot change the result', () => {
    const payload = summary([
      {
        ...item(0, 300, 90),
        prices: [10, 20],
        volumes: [1.5, 2.5],
        averagePrice: 15,
      },
      item(1, 100, 50),
    ]);
    const first = parseTradePulseSummary(payload);
    expect(first).not.toBeNull();
    const payloadAgain = structuredClone(payload);
    payloadAgain['0'].prices = [999999];
    payloadAgain['0'].volumes = [888888];
    payloadAgain['0'].averagePrice = 777777;

    expect(parseTradePulseSummary(payloadAgain)).toEqual(first);
  });

  it('fails closed for a malformed payload or an invalid item row', () => {
    const cases: unknown[] = [
      null,
      'not-an-object',
      [],
      { bad: 'row' },
      { dupA: item(1, 1, 1), dupB: item(1, 2, 2) },
      { nope: { ...item(1, 1, 1), itemId: -1 } },
      { nope: { ...item(1, 1, 1), itemId: 1.5 } },
      { nope: { ...item(1, 1, 1), itemId: '1' } },
      { nope: { ...item(1, 1, 1), tradeVolume: -1 } },
      { nope: { ...item(1, 1, 1), tradeVolume: 1.5 } },
      { nope: { ...item(1, 1, 1), maxTradePrice: '1' } },
      { nope: { ...item(1, 1, 1), lastTradeTimestamp: 'not-a-date' } },
      { nope: { ...item(1, 1, 1), lastTradeTimestamp: '2026-02-30T00:00:00Z' } },
      { nope: { ...item(1, 1, 1), lastTradeTimestamp: '2026-12-26T07:30:00+00:00' } },
      { nope: new Date('2026-12-26T07:30:00Z') },
      { nope: { ...item(1, 1, 1), lastTradeTimestamp: undefined } },
    ];

    for (const payload of cases) {
      expect(parseTradePulseSummary(payload), JSON.stringify(payload)).toBeNull();
    }
  });

  it('fails closed when a numeric field is missing, so totals cannot undercount', () => {
    const { tradeVolume: _tradeVolume, ...noVolume } = item(1, 100, 50);
    const { maxTradePrice: _maxTradePrice, ...noPrice } = item(2, 100, 50);

    expect(parseTradePulseSummary({ one: noVolume })).toBeNull();
    expect(parseTradePulseSummary({ one: noPrice })).toBeNull();
    expect(parseTradePulseSummary({ one: { ...item(1, 100, 50), tradeVolume: null } })).toBeNull();
  });

  it('fails closed when the summed volume is not a safe integer', () => {
    const payload = summary([item(1, Number.MAX_SAFE_INTEGER, 1), item(2, 1, 1)]);

    expect(parseTradePulseSummary(payload)).toBeNull();
  });
});

describe('isTradePulseSnapshot', () => {
  it('accepts a valid snapshot and a fully empty snapshot', () => {
    expect(isTradePulseSnapshot(snapshot())).toBe(true);
    expect(
      isTradePulseSnapshot(
        snapshot({
          mostTraded: [],
          highestPriced: [],
          itemsTraded: 0,
          totalUnits: 0,
          latestTradeAt: null,
        }),
      ),
    ).toBe(true);
  });

  it('rejects the wrong schema or an invalid fetched timestamp', () => {
    expect(isTradePulseSnapshot(snapshot({ schemaVersion: 2 }))).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ fetchedAt: 0 }))).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ fetchedAt: Number.NaN }))).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ fetchedAt: 8_640_000_000_000_001 }))).toBe(false);
  });

  it('rejects malformed, oversized, duplicate or unsorted ranked lists', () => {
    expect(isTradePulseSnapshot(snapshot({ mostTraded: [] }))).toBe(false);
    expect(
      isTradePulseSnapshot(
        snapshot({
          mostTraded: Array.from({ length: 6 }, (_, index) => ({
            itemId: index,
            tradeVolume: 100 - index,
            maxTradePrice: 1,
          })),
        }),
      ),
    ).toBe(false);
    expect(
      isTradePulseSnapshot(
        snapshot({
          mostTraded: [
            { itemId: 2, tradeVolume: 2, maxTradePrice: 1 },
            { itemId: 1, tradeVolume: 2, maxTradePrice: 1 },
          ],
        }),
      ),
    ).toBe(false);
    expect(
      isTradePulseSnapshot(
        snapshot({
          highestPriced: [
            { itemId: 1, tradeVolume: 1, maxTradePrice: 1 },
            { itemId: 1, tradeVolume: 1, maxTradePrice: 2 },
          ],
        }),
      ),
    ).toBe(false);
    expect(
      isTradePulseSnapshot(
        snapshot({
          mostTraded: [{ itemId: 1, tradeVolume: '100', maxTradePrice: 1 }],
        }),
      ),
    ).toBe(false);
  });

  it('rejects non-plain records, zero winners and inconsistent aggregates', () => {
    const nonPlain = Object.assign(Object.create({ inherited: true }), snapshot());
    expect(isTradePulseSnapshot(nonPlain)).toBe(false);
    expect(
      isTradePulseSnapshot(
        snapshot({ highestPriced: [{ itemId: 2, tradeVolume: 10, maxTradePrice: 0 }] }),
      ),
    ).toBe(false);
    expect(
      isTradePulseSnapshot(
        snapshot({
          mostTraded: [{ itemId: 1, tradeVolume: 100, maxTradePrice: 50 }],
          highestPriced: [],
          itemsTraded: 2,
          totalUnits: 1,
        }),
      ),
    ).toBe(false);
    expect(
      isTradePulseSnapshot(
        snapshot({
          mostTraded: [],
          highestPriced: [],
          itemsTraded: 1,
          totalUnits: 100,
        }),
      ),
    ).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ latestTradeAt: null }))).toBe(false);
    expect(
      isTradePulseSnapshot(
        snapshot({
          mostTraded: [],
          highestPriced: [],
          itemsTraded: 0,
          totalUnits: 10,
          latestTradeAt: null,
        }),
      ),
    ).toBe(false);
  });

  it('rejects invalid aggregate and latest-window fields', () => {
    expect(isTradePulseSnapshot(snapshot({ itemsTraded: -1 }))).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ itemsTraded: 1.5 }))).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ totalUnits: -1 }))).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ latestTradeAt: 0 }))).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ latestTradeAt: 'yesterday' }))).toBe(false);
    expect(isTradePulseSnapshot({ ...snapshot(), extra: true })).toBe(true);
    expect(
      isTradePulseSnapshot(
        snapshot({
          mostTraded: [{ itemId: 1, tradeVolume: 100, maxTradePrice: 50 }],
          highestPriced: [{ itemId: 2, tradeVolume: 10, maxTradePrice: 500 }],
          itemsTraded: 1,
          totalUnits: 110,
        }),
      ),
    ).toBe(false);
  });

  it('rejects truncated, incomplete-total and cross-ranking-inconsistent snapshots', () => {
    expect(
      isTradePulseSnapshot(
        snapshot({
          mostTraded: [{ itemId: 1, tradeVolume: 100, maxTradePrice: 50 }],
          highestPriced: [{ itemId: 2, tradeVolume: 10, maxTradePrice: 500 }],
          itemsTraded: 548,
          totalUnits: 1_000_000,
        }),
      ),
    ).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ totalUnits: 111 }))).toBe(false);
    expect(isTradePulseSnapshot(snapshot({ highestPriced: [] }))).toBe(false);
    expect(
      isTradePulseSnapshot(
        snapshot({
          highestPriced: [
            { itemId: 2, tradeVolume: 10, maxTradePrice: 500 },
            { itemId: 1, tradeVolume: 99, maxTradePrice: 50 },
          ],
        }),
      ),
    ).toBe(false);
  });

  it('accepts a six-item snapshot with only the top five ranked, bounded by the fifth volume', () => {
    const sixItem = snapshot({
      mostTraded: [
        { itemId: 6, tradeVolume: 26, maxTradePrice: 600 },
        { itemId: 5, tradeVolume: 25, maxTradePrice: 500 },
        { itemId: 4, tradeVolume: 24, maxTradePrice: 400 },
        { itemId: 3, tradeVolume: 23, maxTradePrice: 300 },
        { itemId: 2, tradeVolume: 22, maxTradePrice: 200 },
      ],
      highestPriced: [
        { itemId: 6, tradeVolume: 26, maxTradePrice: 600 },
        { itemId: 5, tradeVolume: 25, maxTradePrice: 500 },
        { itemId: 4, tradeVolume: 24, maxTradePrice: 400 },
        { itemId: 3, tradeVolume: 23, maxTradePrice: 300 },
        { itemId: 2, tradeVolume: 22, maxTradePrice: 200 },
      ],
      itemsTraded: 6,
      totalUnits: 121,
    });
    expect(isTradePulseSnapshot(sixItem)).toBe(true);
    expect(isTradePulseSnapshot({ ...sixItem, totalUnits: 143 })).toBe(false);
  });

  it('counts known unranked winners in the residual volume', () => {
    const knownSix = snapshot({
      mostTraded: [
        { itemId: 6, tradeVolume: 26, maxTradePrice: 600 },
        { itemId: 5, tradeVolume: 25, maxTradePrice: 500 },
        { itemId: 4, tradeVolume: 24, maxTradePrice: 400 },
        { itemId: 3, tradeVolume: 23, maxTradePrice: 300 },
        { itemId: 2, tradeVolume: 22, maxTradePrice: 0 },
      ],
      highestPriced: [
        { itemId: 1, tradeVolume: 10, maxTradePrice: 999 },
        { itemId: 6, tradeVolume: 26, maxTradePrice: 600 },
        { itemId: 5, tradeVolume: 25, maxTradePrice: 500 },
        { itemId: 4, tradeVolume: 24, maxTradePrice: 400 },
        { itemId: 3, tradeVolume: 23, maxTradePrice: 300 },
      ],
      itemsTraded: 6,
      totalUnits: 130,
    });
    expect(isTradePulseSnapshot(knownSix)).toBe(true);
    expect(isTradePulseSnapshot({ ...knownSix, totalUnits: 131 })).toBe(false);
    for (const maxTradePrice of [300, 301]) {
      expect(
        isTradePulseSnapshot({
          ...knownSix,
          mostTraded: knownSix.mostTraded.map((row) =>
            row.itemId === 2 ? { ...row, maxTradePrice } : row,
          ),
        }),
      ).toBe(false);
    }
    expect(
      isTradePulseSnapshot({
        ...knownSix,
        mostTraded: knownSix.mostTraded.map((row) =>
          row.itemId === 2 ? { ...row, maxTradePrice: 300 } : row,
        ),
        highestPriced: knownSix.highestPriced.map((row) =>
          row.itemId === 3 ? { itemId: 2, tradeVolume: 22, maxTradePrice: 300 } : row,
        ),
      }),
    ).toBe(true);
  });
});
