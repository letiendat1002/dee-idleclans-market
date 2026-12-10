/** Shared conversions for values Postgres returns in more than one shape. */

/** Turn a stored timestamp into a date, keeping a missing value null. */
export function toNullableDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value : new Date(value);
}

/** Convert a stored numeric to a number, keeping a missing value null. */
export function numOrNull(value: string | number | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}
