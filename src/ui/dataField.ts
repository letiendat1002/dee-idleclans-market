/**
 * T01 — the Data field on populated market cards.
 *
 * The field is provenance, not a definition: it names the source, observation
 * time or window, coverage and unit of figures already shown on the card.
 * Shared footer helpers stay with the surfaces that still use them.
 */
import { formatNumber, formatUtcClock } from './theme.js';

/** The embed field name shared by the populated market cards. */
export const DATA_FIELD_NAME = 'Data';

const LIVE_QUOTE_SOURCE = 'Idle Clans public market API';
const TRADE_HISTORY_SOURCE = 'Idle Clans trade history';
const TRADE_SUMMARY_SOURCE = 'Idle Clans trade summary';

/** The facts behind the populated `/price` card. */
export interface PriceDataFieldInput {
  /** Our snapshot time for the live quote; `null` when the store knows none. */
  snapshotAt: Date | null;
  /** Whether the card shows at least one trade average. */
  hasTradeAverages: boolean;
}

/**
 * The `/price` Data field: live quote, optional trade average, and order-book coverage.
 *
 * The trade-average line is omitted when the card shows no average, so the field
 * never claims a figure the card does not carry. The two-minute poll describes
 * the live quote only; trade history is its own source and window.
 */
export function priceDataField(input: PriceDataFieldInput): string {
  const snapshot =
    input.snapshotAt === null
      ? 'snapshot time unavailable'
      : `snapshot ${formatUtcClock(input.snapshotAt)} UTC`;
  const lines = [
    `Live quote · sell price & buy order in g · ${LIVE_QUOTE_SOURCE} · ${snapshot} · 2-min poll`,
  ];
  if (input.hasTradeAverages) {
    lines.push(`Trade avg · completed trades in g · ${TRADE_HISTORY_SOURCE} · 1d / 7d / 30d`);
  }
  lines.push('Sell & buy orders · top 10 rows per side, on request');
  return lines.join('\n');
}

/** The facts behind the populated `/trades` card. */
export interface TradesDataFieldInput {
  /** The card's display range, e.g. `24 hours`, `7 days`, `1 year`. */
  rangeLabel: string;
  /** When our trade summary snapshot was fetched. */
  fetchedAt: Date;
  /** How many items have trades in the window. */
  itemsTraded: number;
  /** How many items each top list shows. */
  topCount: number;
}

/** The `/trades` Data field: source, window, fetch time, unit and coverage. */
export function tradesDataField(input: TradesDataFieldInput): string {
  return [
    `Trade summary · ${TRADE_SUMMARY_SOURCE} · last ${input.rangeLabel} · fetched ${formatUtcClock(input.fetchedAt)} UTC`,
    'Units · completed trades',
    `Coverage · ${formatNumber(input.itemsTraded)} items with trades · top ${input.topCount} most traded · top ${input.topCount} highest-priced single trades`,
  ].join('\n');
}
