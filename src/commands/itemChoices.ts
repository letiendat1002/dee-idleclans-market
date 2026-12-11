import type { AutocompleteInteraction } from 'discord.js';
import { ItemCatalogue } from '../services/ItemCatalogue.js';

/** Offer the tradeable items matching what the user has typed. */
export async function respondWithItemChoices(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused();
  const rows = await ItemCatalogue.search(focused, { tradeableOnly: true, limit: 25 });

  await interaction.respond(rows.map((row) => ({ name: row.name, value: String(row.itemId) })));
}
