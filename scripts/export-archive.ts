/**
 * Export the public archive JSON from read-only price history.
 *
 * This is an operator command, not a runtime API:
 *
 *   npm run archive:export
 *   npm run archive:export -- --out site/assets/archive-data.json
 *
 * It reads only approved fields: daily sell-price closes in the 45 completed
 * UTC-day window, the latest raw snapshot per archived item, and the stored
 * daily market pulse. The output is static JSON for the site build; the bot
 * host never serves it and GitHub CI never receives database credentials.
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  archiveWindow,
  buildPublicArchive,
  PUBLIC_ARCHIVE_WINDOW_DAYS,
  type PublicArchive,
  type PublicArchiveIndexRow,
  type PublicArchivePriceRow,
  type PublicArchiveSnapshotRow,
} from '../src/domain/publicArchive.js';
import { closePool, query } from '../src/db/pool.js';

const DEFAULT_OUT = path.join('site', 'assets', 'archive-data.json');

function optionValue(argv: string[], flag: string): string | null {
  const at = argv.indexOf(flag);
  if (at === -1) return null;
  const value = argv[at + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a path`);
  return value;
}

function numberOrNull(value: string | number | null, label: string): number | null {
  if (value === null) return null;
  const number = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(number)) throw new Error(`Invalid ${label} from the database`);
  return number;
}

async function readArchive(generatedAt: Date): Promise<PublicArchive> {
  const window = archiveWindow(generatedAt);

  const prices = await query<{
    item_id: number;
    name: string | null;
    day: string;
    close: string | number | null;
  }>(
    `SELECT p.item_id, i.name, p.day::text AS day, p.close
     FROM price_daily p
     LEFT JOIN items i ON i.item_id = p.item_id
     WHERE p.close IS NOT NULL AND p.close > 0
       AND p.day >= $1::date AND p.day <= $2::date
     ORDER BY p.item_id, p.day`,
    [window.start, window.end],
  );

  const itemIds = [...new Set(prices.rows.map((row) => Number(row.item_id)))];
  const snapshots =
    itemIds.length === 0
      ? []
      : (
          await query<{
            item_id: number;
            captured_at: Date;
            ask: string | number | null;
            bid: string | number | null;
            ask_volume: string | number | null;
            bid_volume: string | number | null;
          }>(
            `SELECT DISTINCT ON (s.item_id)
                s.item_id, s.captured_at, s.ask, s.bid, s.ask_volume, s.bid_volume
             FROM price_snapshots s
             WHERE s.item_id = ANY($1::int[])
             ORDER BY s.item_id, s.captured_at DESC`,
            [itemIds],
          )
        ).rows;

  const index = await query<{
    day: string;
    value: string | number;
    items_count: number;
    method_version: string;
  }>(
    `SELECT day::text AS day, value, items_count, method_version
     FROM market_index_daily
     WHERE day >= $1::date AND day <= $2::date
     ORDER BY day`,
    [window.start, window.end],
  );

  const priceRows: PublicArchivePriceRow[] = prices.rows.map((row) => ({
    itemId: Number(row.item_id),
    name: row.name,
    day: row.day,
    close: numberOrNull(row.close, 'sell-price close'),
  }));

  const snapshotRows: PublicArchiveSnapshotRow[] = snapshots.map((row) => ({
    itemId: Number(row.item_id),
    capturedAt: row.captured_at,
    ask: numberOrNull(row.ask, 'sell price'),
    bid: numberOrNull(row.bid, 'buy order'),
    askVolume: numberOrNull(row.ask_volume, 'sell-price units'),
    bidVolume: numberOrNull(row.bid_volume, 'buy-order units'),
  }));

  const indexRows: PublicArchiveIndexRow[] = index.rows.map((row) => {
    const value = numberOrNull(row.value, 'market pulse value');
    if (value === null) throw new Error('Missing market pulse value');
    return {
      day: row.day,
      dailyMedianReturn: value,
      contributors: Number(row.items_count),
      methodVersion: row.method_version,
    };
  });

  const archive = buildPublicArchive({
    generatedAt,
    prices: priceRows,
    snapshots: snapshotRows,
    index: indexRows,
  });

  if (archive.items.length === 0) {
    throw new Error(
      `No eligible sell-price closes in the ${PUBLIC_ARCHIVE_WINDOW_DAYS}-day window`,
    );
  }
  if (Number.isNaN(generatedAt.getTime())) throw new Error('Invalid generation time');

  return archive;
}

async function main(): Promise<void> {
  const output = optionValue(process.argv.slice(2), '--out') ?? DEFAULT_OUT;
  const outPath = path.resolve(process.cwd(), output);
  const generatedAt = new Date();

  const archive = await readArchive(generatedAt);
  const json = JSON.stringify(archive);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${json}\n`, 'utf8');

  const days = archive.items.reduce((sum, item) => sum + item.storedDays, 0);
  console.log(
    `public archive written: ${outPath}\n` +
      `  items: ${archive.items.length} · sell-price days: ${days} · pulse days: ${archive.marketPulse.length}\n` +
      `  window: ${archive.window.start}..${archive.window.end} (${archive.window.days} UTC days) · bytes: ${Buffer.byteLength(json)}\n` +
      `  generatedAt: ${archive.generatedAt}`,
  );
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  .finally(() => closePool());
