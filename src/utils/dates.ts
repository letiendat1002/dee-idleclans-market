/**
 * The calendar day the market runs on.
 *
 * The day is a UTC day, so a day is the same day for every row of a run and a
 * moment inside a day never splits it. The helper lives here, not in the
 * database layer, because it is a calendar fact and not a stored value.
 */

/** The UTC calendar day of a date, as `YYYY-MM-DD`. */
export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
