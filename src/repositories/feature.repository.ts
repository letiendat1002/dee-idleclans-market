/**
 * The `item_features` table: the daily features of every tradeable item.
 *
 * The repository owns the layout of the table -- the columns, their order, the
 * JSON of the events and the upsert that keeps one row per item, period and
 * day -- so the use case that builds the features never writes a statement
 * itself.
 */
import { query } from '../db/pool.js';

/** The columns of `item_features`, in the order the INSERT lists them. */
const COLUMNS = [
  'item_id',
  'period',
  'as_of',
  'buckets',
  'price',
  'pct_rank',
  'range_pos',
  'robust_z',
  'ret',
  'beta',
  'residual',
  'fluctuation',
  'multiple',
  'units_per_hour',
  'volume_ratio',
  'scale',
  'span_days',
  'trust',
  'events',
  'method_version',
] as const;

/** The values of one feature row, keyed by the column they are stored in. */
export type FeatureRowValues = Record<(typeof COLUMNS)[number], unknown>;

/** The tradeable items of the catalogue, ascending. */
export async function tradeableItemIds(): Promise<number[]> {
  const res = await query<{ item_id: number }>(
    'SELECT item_id FROM items WHERE tradeable ORDER BY item_id',
  );
  return res.rows.map((row) => Number(row.item_id));
}

/** The upsert that stores a batch of feature rows. */
function insertSql(rowCount: number): string {
  const tuples: string[] = [];
  for (let index = 0; index < rowCount; index += 1) {
    const offset = index * COLUMNS.length;
    const placeholders = COLUMNS.map((column, columnIndex) => {
      const placeholder = `$${offset + columnIndex + 1}`;
      return column === 'events' ? `${placeholder}::jsonb` : placeholder;
    });
    tuples.push(`(${placeholders.join(', ')})`);
  }

  const updates = COLUMNS.map((column) => `${column} = EXCLUDED.${column}`).join(', ');

  return `INSERT INTO item_features (${COLUMNS.join(', ')})
     VALUES ${tuples.join(', ')}
     ON CONFLICT (item_id, period, as_of) DO UPDATE SET ${updates}`;
}

/**
 * Store a batch of feature rows, one row per feature.
 *
 * The values are read in the order the columns are listed, so the row of the
 * table keeps one shape however the caller fills it. The events are stored as
 * the JSON the column holds.
 */
export async function insertFeatureRows(rows: FeatureRowValues[]): Promise<void> {
  const params = rows.flatMap((row) =>
    COLUMNS.map((column) => (column === 'events' ? JSON.stringify(row[column]) : row[column])),
  );
  await query(insertSql(rows.length), params);
}

/**
 * Delete the feature rows dated before the cutoff day and return how many went.
 *
 * The cutoff is a UTC calendar day (`YYYY-MM-DD`), the same form `as_of` holds.
 */
export async function pruneFeaturesOlderThan(cutoffDay: string): Promise<number> {
  const res = await query('DELETE FROM item_features WHERE as_of < $1', [cutoffDay]);
  return res.rowCount ?? 0;
}
