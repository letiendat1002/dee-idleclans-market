/**
 * The SQL of the `items` and `catalogue_meta` tables.
 *
 * One owner per table: every statement that reads or writes a catalogue row
 * lives here. The service shapes the rows, keeps the catalogue cache and
 * decides when a sync runs; it writes no SQL.
 */
import { pool, query } from '../db/pool.js';

/** The columns every catalogue read selects, kept in one place. */
const ITEM_COLUMNS =
  'item_id, name, loc_key, tradeable, base_value, skill_id, category, has_recipe, recipes';

/** A row of the `items` table as Postgres returns it; bigint columns may come back as strings. */
export interface ItemDbRow {
  item_id: number;
  name: string;
  loc_key: string | null;
  tradeable: boolean;
  base_value: number | string | null;
  skill_id: number | null;
  category: string | null;
  has_recipe: boolean;
  recipes: unknown;
}

/** The values of one item row, as the sync writes them. */
export interface CatalogueItemWrite {
  itemId: number;
  name: string;
  locKey: string | null;
  tradeable: boolean;
  baseValue: number | null;
  skillId: number | null;
  category: string;
  hasRecipe: boolean;
  recipes: string;
}

/** The writer of one catalogue transaction. */
export interface CatalogueWriter {
  /** Write one item row. */
  insertItem(row: CatalogueItemWrite): Promise<void>;
  /** Store the build version the catalogue matches. */
  putVersion(key: string, value: string): Promise<void>;
}

/**
 * Write the catalogue in one transaction.
 *
 * The items and the build version land together or not at all: a catalogue that
 * holds half of a build is worse than a failed sync. The rows are built inside
 * the transaction, because a row the service refuses to write must roll the
 * whole write back.
 */
export async function writeCatalogue(
  work: (writer: CatalogueWriter) => Promise<void>,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await work({
      insertItem: async (row) => {
        await client.query(
          `INSERT INTO items (item_id, name, loc_key, tradeable, base_value, skill_id, category, has_recipe, recipes, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
           ON CONFLICT (item_id) DO UPDATE SET
             name = EXCLUDED.name,
             loc_key = EXCLUDED.loc_key,
             tradeable = EXCLUDED.tradeable,
             base_value = EXCLUDED.base_value,
             skill_id = EXCLUDED.skill_id,
             category = EXCLUDED.category,
             has_recipe = EXCLUDED.has_recipe,
             recipes = EXCLUDED.recipes,
             updated_at = NOW()`,
          [
            row.itemId,
            row.name,
            row.locKey,
            row.tradeable,
            row.baseValue,
            row.skillId,
            row.category,
            row.hasRecipe,
            row.recipes,
          ],
        );
      },
      putVersion: async (key, value) => {
        await client.query(
          `INSERT INTO catalogue_meta (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [key, value],
        );
      },
    });

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** The build version the catalogue was last synced with, or null before the first sync. */
export async function readMetaValue(key: string): Promise<string | null> {
  const res = await query<{ value?: string | null }>(
    'SELECT value FROM catalogue_meta WHERE key = $1',
    [key],
  );

  return res.rows[0]?.value ?? null;
}

/** How many items the catalogue holds. */
export async function countItems(): Promise<number> {
  const res = await query<{ c?: number }>('SELECT COUNT(*)::int AS c FROM items', []);

  return res.rows[0]?.c ?? 0;
}

/**
 * The items the market prices but the catalogue does not know yet.
 *
 * The newest snapshot is the market's own list of what it trades, so an id it
 * names that the `items` table does not hold is an item the catalogue missed.
 */
export async function findPricedItemsMissingFromCatalogue(): Promise<number[]> {
  const res = await query<{ item_id?: number | string }>(
    `SELECT DISTINCT s.item_id
         FROM price_snapshots s
        WHERE s.captured_at = (SELECT MAX(captured_at) FROM price_snapshots)
          AND NOT EXISTS (SELECT 1 FROM items i WHERE i.item_id = s.item_id)`,
    [],
  );

  return res.rows.map((r) => Number(r.item_id));
}

/**
 * The catalogue rows that match a term.
 *
 * The two flags are bound into the statement, not filtered afterwards, so the
 * rows that come back are the rows the search asked for. The term is escaped,
 * so a wildcard in it matches nothing but itself.
 */
export async function searchItems(
  term: string,
  opts: { recipeOnly?: boolean; tradeableOnly?: boolean; limit: number },
): Promise<ItemDbRow[]> {
  const q = term.toLowerCase();

  const escaped = q.replace(/[\\%_]/g, '\\$&');
  const prefix = `${escaped}%`;
  const like = `%${escaped}%`;

  const params: unknown[] = [like, prefix];
  const where: string[] = ['lower(name) LIKE $1'];
  if (opts.recipeOnly) where.push('has_recipe = TRUE');
  if (opts.tradeableOnly) where.push('tradeable = TRUE');

  const sql = `SELECT ${ITEM_COLUMNS}
               FROM items
               WHERE ${where.join(' AND ')}
               ORDER BY (lower(name) LIKE $2) DESC, lower(name)
               LIMIT $${params.length + 1}`;
  params.push(opts.limit);

  const res = await query<ItemDbRow>(sql, params);

  return res.rows;
}

/** One catalogue row by its id. */
export async function findItemById(itemId: number): Promise<ItemDbRow | null> {
  const res = await query<ItemDbRow>('SELECT ' + ITEM_COLUMNS + ' FROM items WHERE item_id = $1', [
    itemId,
  ]);

  return res.rows[0] ?? null;
}

/**
 * The catalogue rows of several items, read in one statement.
 *
 * Any caller needs the name and the tradeable flag of every component, so the
 * rows are read in one query: one query per component would turn a single
 * command into a dozen round-trips.
 */
export async function findItemsByIds(itemIds: number[]): Promise<ItemDbRow[]> {
  const res = await query<ItemDbRow>(
    'SELECT ' + ITEM_COLUMNS + ' FROM items WHERE item_id = ANY($1)',
    [itemIds],
  );

  return res.rows;
}

/** Every catalogue row, the index the autocomplete cache is warmed with. */
export async function selectAllItems(): Promise<ItemDbRow[]> {
  const res = await query<ItemDbRow>('SELECT ' + ITEM_COLUMNS + ' FROM items', []);

  return res.rows;
}
