import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { search } = vi.hoisted(() => ({ search: vi.fn() }));

vi.mock('../services/ItemCatalogue.js', () => ({
  ItemCatalogue: { search },
}));

import type { AutocompleteInteraction } from 'discord.js';
import {
  AUTOCOMPLETE_DEADLINE_MS,
  AUTOCOMPLETE_REPLY_MARGIN_MS,
  itemChoiceSearchBudgetMs,
  respondWithItemChoices,
} from './itemChoices.js';

const NOW = 1_700_000_000_000;

interface FakeChoice {
  interaction: AutocompleteInteraction;
  respond: ReturnType<typeof vi.fn>;
}

function fakeChoice(createdTimestamp: number): FakeChoice {
  const respond = vi.fn(async () => undefined);
  return {
    respond,
    interaction: {
      createdTimestamp,
      options: { getFocused: () => 'Holiday' },
      respond,
    } as unknown as AutocompleteInteraction,
  };
}

const ROW = { itemId: 1053, name: 'Holiday hero token' };

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('itemChoiceSearchBudgetMs', () => {
  it('uses the remaining part of the three-second deadline after the reply margin', () => {
    expect(itemChoiceSearchBudgetMs(NOW, NOW)).toBe(
      AUTOCOMPLETE_DEADLINE_MS - AUTOCOMPLETE_REPLY_MARGIN_MS,
    );
    expect(itemChoiceSearchBudgetMs(NOW - 1_000, NOW)).toBe(1_250);
  });

  it('returns zero once the reply margin would be eaten into by age', () => {
    expect(itemChoiceSearchBudgetMs(NOW - 2_250, NOW)).toBe(0);
    expect(itemChoiceSearchBudgetMs(NOW - 5_000, NOW)).toBe(0);
  });

  it('does not invent negative age when the clock is behind the interaction', () => {
    expect(itemChoiceSearchBudgetMs(NOW + 1_000, NOW)).toBe(
      AUTOCOMPLETE_DEADLINE_MS - AUTOCOMPLETE_REPLY_MARGIN_MS,
    );
  });
});

describe('respondWithItemChoices', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it('responds with the matching tradeable choices', async () => {
    search.mockResolvedValue([ROW]);
    const { interaction, respond } = fakeChoice(NOW);

    await respondWithItemChoices(interaction);

    expect(search).toHaveBeenCalledWith('Holiday', { tradeableOnly: true, limit: 25 });
    expect(respond).toHaveBeenCalledWith([{ name: 'Holiday hero token', value: '1053' }]);
  });

  it('rejects a lookup that takes longer than the reply budget', async () => {
    let finish: (rows: (typeof ROW)[]) => void = () => {};
    search.mockReturnValue(
      new Promise<(typeof ROW)[]>((resolve) => {
        finish = resolve;
      }),
    );
    const { interaction, respond } = fakeChoice(NOW);

    const result = respondWithItemChoices(interaction);
    const assertion = expect(result).rejects.toThrow(/exceeded the autocomplete budget/);
    await vi.advanceTimersByTimeAsync(AUTOCOMPLETE_DEADLINE_MS - AUTOCOMPLETE_REPLY_MARGIN_MS);
    await assertion;

    // A late completion must not produce a second callback attempt.
    finish([ROW]);
    await Promise.resolve();
    await Promise.resolve();
    expect(respond).not.toHaveBeenCalled();
  });

  it('does not start a lookup when the interaction has no reply budget left', async () => {
    const { interaction, respond } = fakeChoice(NOW - AUTOCOMPLETE_DEADLINE_MS);

    await expect(respondWithItemChoices(interaction)).rejects.toThrow(
      /no remaining autocomplete budget/,
    );

    expect(search).not.toHaveBeenCalled();
    expect(respond).not.toHaveBeenCalled();
  });

  it('propagates a search failure before any callback is attempted', async () => {
    search.mockRejectedValue(new Error('database unavailable'));
    const { interaction, respond } = fakeChoice(NOW);

    await expect(respondWithItemChoices(interaction)).rejects.toThrow('database unavailable');

    expect(respond).not.toHaveBeenCalled();
  });
});
