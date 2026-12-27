import { describe, expect, it } from 'vitest';
import { DATA_FIELD_NAME, priceDataField, tradesDataField } from './dataField.js';

const SNAPSHOT = new Date(Date.UTC(2026, 11, 27, 6, 30));
const FETCHED = new Date(Date.UTC(2026, 11, 27, 6, 29));

describe('priceDataField', () => {
  it('carries the source, snapshot, poll and units on every populated price card', () => {
    const value = priceDataField({ snapshotAt: SNAPSHOT, hasTradeAverages: true });

    expect(value).toBe(
      [
        'Live quote · sell price & buy order in g · Idle Clans public market API · snapshot 06:30 UTC · 2-min poll',
        'Trade avg · completed trades in g · Idle Clans trade history · 1d / 7d / 30d',
        'Sell & buy orders · top 10 rows per side, on request',
      ].join('\n'),
    );
    expect(DATA_FIELD_NAME).toBe('Data');
  });

  it('omits the trade average line when the card shows no average', () => {
    const value = priceDataField({ snapshotAt: SNAPSHOT, hasTradeAverages: false });

    expect(value).not.toContain('Trade avg');
    expect(value).toContain('Live quote');
    expect(value).toContain('Sell & buy orders');
  });

  it('does not invent a snapshot time when the store has none', () => {
    const value = priceDataField({ snapshotAt: null, hasTradeAverages: false });

    expect(value).toContain('snapshot time unavailable');
    expect(value).not.toMatch(/snapshot \d{2}:\d{2} UTC/);
  });

  it('never uses the API field names or an order-book boundary as a definition', () => {
    const value = priceDataField({ snapshotAt: SNAPSHOT, hasTradeAverages: true });

    expect(value).not.toMatch(/\bask\b/i);
    expect(value).not.toMatch(/\bbid\b/i);
    expect(value).not.toMatch(/offer book|depth|cumulative/i);
  });
});

describe('tradesDataField', () => {
  it('carries the source, window, fetch time, unit and coverage', () => {
    const value = tradesDataField({
      rangeLabel: '24 hours',
      fetchedAt: FETCHED,
      itemsTraded: 549,
      topCount: 5,
    });

    expect(value).toBe(
      [
        'Trade summary · Idle Clans trade summary · last 24 hours · fetched 06:29 UTC',
        'Units · completed trades',
        'Coverage · 549 items with trades · top 5 most traded · top 5 highest-priced single trades',
      ].join('\n'),
    );
  });

  it('uses the selected range and a grouped item count', () => {
    const value = tradesDataField({
      rangeLabel: '1 year',
      fetchedAt: FETCHED,
      itemsTraded: 1209,
      topCount: 5,
    });

    expect(value).toContain('last 1 year');
    expect(value).toContain('Coverage · 1,209 items with trades');
  });

  it('names completed trades, not listed depth', () => {
    const value = tradesDataField({
      rangeLabel: '7 days',
      fetchedAt: FETCHED,
      itemsTraded: 1,
      topCount: 1,
    });

    expect(value).toContain('Units · completed trades');
    expect(value).not.toMatch(/listed depth|order book|sell price|ask|bid/i);
  });
});
