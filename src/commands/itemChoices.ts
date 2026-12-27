import type { AutocompleteInteraction } from 'discord.js';
import { ItemCatalogue, type ItemRow } from '../services/ItemCatalogue.js';

/** Discord accepts one autocomplete callback for about three seconds. */
export const AUTOCOMPLETE_DEADLINE_MS = 3_000;

/**
 * Time left for the callback HTTP round-trip after the catalogue lookup.
 * A measured normal callback took ~450 ms; 750 ms leaves room while a lookup
 * that has no budget left skips straight to the empty fallback.
 */
export const AUTOCOMPLETE_REPLY_MARGIN_MS = 750;

/** The lookup budget remaining for an interaction created at `createdTimestamp`. */
export function itemChoiceSearchBudgetMs(createdTimestamp: number, now: number): number {
  if (!Number.isFinite(createdTimestamp)) {
    return AUTOCOMPLETE_DEADLINE_MS - AUTOCOMPLETE_REPLY_MARGIN_MS;
  }
  const age = Math.max(0, now - createdTimestamp);
  return Math.max(0, AUTOCOMPLETE_DEADLINE_MS - AUTOCOMPLETE_REPLY_MARGIN_MS - age);
}

async function searchWithinBudget(term: string, budgetMs: number): Promise<ItemRow[]> {
  if (budgetMs <= 0) {
    throw new Error('item choice lookup has no remaining autocomplete budget');
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      ItemCatalogue.search(term, { tradeableOnly: true, limit: 25 }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('item choice lookup exceeded the autocomplete budget')),
          budgetMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Offer the tradeable items matching what the user has typed. */
export async function respondWithItemChoices(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused();
  const budget = itemChoiceSearchBudgetMs(interaction.createdTimestamp, Date.now());
  const rows = await searchWithinBudget(focused, budget);

  await interaction.respond(rows.map((row) => ({ name: row.name, value: String(row.itemId) })));
}
