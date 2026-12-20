import { describe, expect, it } from 'vitest';
import { isComprehensiveSnapshot, parseOfferBook } from './market.js';

describe('parseOfferBook', () => {
  it('parses both sides and sorts sell prices up, buy orders down', () => {
    const payload = {
      lowestSellPricesWithVolume: [
        { key: 139, value: 10 },
        { key: 138, value: 5 },
      ],
      highestBuyPricesWithVolume: [
        { key: 133, value: 7 },
        { key: 134, value: 2 },
      ],
    };

    expect(parseOfferBook(payload)).toEqual({
      asks: [
        { price: 138, units: 5 },
        { price: 139, units: 10 },
      ],
      bids: [
        { price: 134, units: 2 },
        { price: 133, units: 7 },
      ],
    });
  });

  it('keeps only the ten best levels of a side after sorting', () => {
    const asks = Array.from({ length: 12 }, (_, index) => ({
      key: 150 - index,
      value: index + 1,
    }));
    const bids = Array.from({ length: 12 }, (_, index) => ({
      key: 100 + index,
      value: index + 1,
    }));

    const book = parseOfferBook({
      lowestSellPricesWithVolume: asks,
      highestBuyPricesWithVolume: bids,
    });

    expect(book?.asks).toHaveLength(10);
    expect(book?.asks[0]).toEqual({ price: 139, units: 12 });
    expect(book?.asks[9]).toEqual({ price: 148, units: 3 });
    expect(book?.bids).toHaveLength(10);
    expect(book?.bids[0]).toEqual({ price: 111, units: 12 });
    expect(book?.bids[9]).toEqual({ price: 102, units: 3 });
  });

  it('accepts an empty side', () => {
    expect(
      parseOfferBook({
        lowestSellPricesWithVolume: [],
        highestBuyPricesWithVolume: [{ key: 134, value: 2 }],
      }),
    ).toEqual({
      asks: [],
      bids: [{ price: 134, units: 2 }],
    });
  });

  it('drops a zero-price sentinel and a zero-unit row without failing the book', () => {
    expect(
      parseOfferBook({
        lowestSellPricesWithVolume: [
          { key: 0, value: 99 },
          { key: 138, value: 1 },
          { key: 139, value: 0 },
          { key: 140, value: 4 },
        ],
        highestBuyPricesWithVolume: [],
      }),
    ).toEqual({
      asks: [
        { price: 138, units: 1 },
        { price: 140, units: 4 },
      ],
      bids: [],
    });
  });

  it.each([
    ['a missing sell array', { highestBuyPricesWithVolume: [] }],
    ['a missing buy array', { lowestSellPricesWithVolume: [] }],
    ['a non-array sell side', { lowestSellPricesWithVolume: {}, highestBuyPricesWithVolume: [] }],
    ['a non-array buy side', { lowestSellPricesWithVolume: [], highestBuyPricesWithVolume: 'x' }],
  ])('fails closed for %s', (_label, payload) => {
    expect(parseOfferBook(payload)).toBeNull();
  });

  it.each([
    ['a null row', null],
    ['a non-object row', 7],
    ['a string row', 'x'],
    ['a missing price', { value: 2 }],
    ['a non-numeric price', { key: '138', value: 2 }],
    ['a non-finite price', { key: Number.NaN, value: 2 }],
    ['a negative price', { key: -1, value: 2 }],
    ['a missing units value', { key: 138 }],
    ['a non-numeric units value', { key: 138, value: '2' }],
    ['a non-finite units value', { key: 138, value: Number.POSITIVE_INFINITY }],
    ['a negative units value', { key: 138, value: -1 }],
  ])('fails closed for %s', (_label, row) => {
    expect(
      parseOfferBook({
        lowestSellPricesWithVolume: [{ key: 137, value: 1 }, row],
        highestBuyPricesWithVolume: [],
      }),
    ).toBeNull();
  });

  it('rejects a payload that is not an object', () => {
    expect(parseOfferBook(null)).toBeNull();
    expect(parseOfferBook([])).toBeNull();
    expect(parseOfferBook('no')).toBeNull();
  });
});

describe('parseOfferBook numeric integrity', () => {
  it.each([
    ['a fractional price', { key: 138.5, value: 2 }],
    ['an unsafe price', { key: Number.MAX_SAFE_INTEGER + 1, value: 2 }],
    ['fractional units', { key: 138, value: 1.5 }],
    ['unsafe units', { key: 138, value: Number.MAX_SAFE_INTEGER + 1 }],
  ])('fails closed for %s', (_label, row) => {
    expect(
      parseOfferBook({
        lowestSellPricesWithVolume: [row],
        highestBuyPricesWithVolume: [],
      }),
    ).toBeNull();
  });

  it('fails closed on duplicate prices within a side', () => {
    expect(
      parseOfferBook({
        lowestSellPricesWithVolume: [
          { key: 138, value: 1 },
          { key: 138, value: 2 },
        ],
        highestBuyPricesWithVolume: [],
      }),
    ).toBeNull();
    expect(
      parseOfferBook({
        lowestSellPricesWithVolume: [],
        highestBuyPricesWithVolume: [
          { key: 134, value: 1 },
          { key: 134, value: 2 },
        ],
      }),
    ).toBeNull();
  });

  it('fails closed when the displayed cumulative exceeds safe numbers', () => {
    expect(
      parseOfferBook({
        lowestSellPricesWithVolume: [
          { key: 138, value: Number.MAX_SAFE_INTEGER },
          { key: 139, value: 1 },
        ],
        highestBuyPricesWithVolume: [],
      }),
    ).toBeNull();
  });
});

describe('isComprehensiveSnapshot', () => {
  const valid = {
    schemaVersion: 2,
    averages: { avg1d: 100, avg7d: 110, avg30d: 120, tradeVolume1d: 5 },
    book: { asks: [{ price: 138, units: 2 }], bids: [{ price: 134, units: 1 }] },
    fetchedAt: 1_700_000_000_000,
  };

  it('accepts a valid snapshot and null halves', () => {
    expect(isComprehensiveSnapshot(valid)).toBe(true);
    expect(isComprehensiveSnapshot({ ...valid, averages: null, book: null })).toBe(true);
    expect(isComprehensiveSnapshot({ ...valid, fetchedAt: 8_640_000_000_000_000 })).toBe(true);
  });

  it.each([
    ['a different schema version', { ...valid, schemaVersion: 1 }],
    ['a zero fetched time', { ...valid, fetchedAt: 0 }],
    ['a fractional fetched time', { ...valid, fetchedAt: 1.5 }],
    ['a string fetched time', { ...valid, fetchedAt: 'noon' }],
    ['a fetched time past the Date range', { ...valid, fetchedAt: Number.MAX_SAFE_INTEGER }],
    [
      'one millisecond past the maximum Date timestamp',
      { ...valid, fetchedAt: 8_640_000_000_000_001 },
    ],
    ['a malformed average field', { ...valid, averages: { ...valid.averages, avg1d: '100' } }],
    ['a malformed book side', { ...valid, book: { asks: [], bids: 'none' } }],
    ['an unsafe book level', { ...valid, book: { asks: [{ price: 138, units: 1.5 }], bids: [] } }],
    [
      'a duplicate price in a side',
      {
        ...valid,
        book: {
          asks: [
            { price: 138, units: 1 },
            { price: 138, units: 2 },
          ],
          bids: [],
        },
      },
    ],
    [
      'an unsorted side',
      {
        ...valid,
        book: {
          asks: [
            { price: 139, units: 1 },
            { price: 138, units: 1 },
          ],
          bids: [],
        },
      },
    ],
    [
      'a book over ten levels',
      {
        ...valid,
        book: {
          asks: Array.from({ length: 11 }, (_, index) => ({ price: 138 + index, units: 1 })),
          bids: [],
        },
      },
    ],
    ['a missing book', { schemaVersion: 2, averages: valid.averages, fetchedAt: valid.fetchedAt }],
  ])('rejects %s', (_label, snapshot) => {
    expect(isComprehensiveSnapshot(snapshot)).toBe(false);
  });
});
