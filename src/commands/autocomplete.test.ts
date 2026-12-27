import { beforeEach, describe, expect, it, vi } from 'vitest';

const { allow, logger } = vi.hoisted(() => ({
  allow: vi.fn(),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../utils/RateLimiter.js', () => ({ rateLimiter: { allow } }));
vi.mock('../utils/logger.js', () => ({ createLogger: () => logger }));

import type { AutocompleteInteraction } from 'discord.js';
import { runAutocomplete } from './autocomplete.js';

interface FakeAutocomplete {
  interaction: AutocompleteInteraction;
  respond: ReturnType<typeof vi.fn>;
}

function fakeInteraction(): FakeAutocomplete {
  const respond = vi.fn(async () => undefined);
  return {
    respond,
    interaction: {
      id: 'interaction-1',
      commandName: 'price',
      user: { id: 'user-1' },
      responded: false,
      respond,
    } as unknown as AutocompleteInteraction,
  };
}

const CHOICES = [{ name: 'Holiday hero token', value: '1053' }];

beforeEach(() => {
  vi.resetAllMocks();
  allow.mockResolvedValue(true);
});

describe('runAutocomplete', () => {
  it('calls a healthy handler and leaves its one response in place', async () => {
    const { interaction, respond } = fakeInteraction();
    const handler = vi.fn(async (i: AutocompleteInteraction) => {
      await i.respond(CHOICES);
    });

    await runAutocomplete(interaction, handler);

    expect(allow).toHaveBeenCalledWith('user-1', 'autocomplete');
    expect(handler).toHaveBeenCalledWith(interaction);
    expect(respond).toHaveBeenCalledTimes(1);
    expect(respond).toHaveBeenCalledWith(CHOICES);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('answers an empty list when the autocomplete budget is spent', async () => {
    allow.mockResolvedValue(false);
    const { interaction, respond } = fakeInteraction();
    const handler = vi.fn();

    await runAutocomplete(interaction, handler);

    expect(handler).not.toHaveBeenCalled();
    expect(respond).toHaveBeenCalledExactlyOnceWith([]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('falls back once when the limiter itself throws before any callback', async () => {
    allow.mockRejectedValue(new Error('redis unavailable'));
    const { interaction, respond } = fakeInteraction();
    const handler = vi.fn();

    await runAutocomplete(interaction, handler);

    expect(handler).not.toHaveBeenCalled();
    expect(respond).toHaveBeenCalledExactlyOnceWith([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'autocomplete failed',
      expect.objectContaining({
        command: 'price',
        userId: 'user-1',
        interactionId: 'interaction-1',
        error: 'redis unavailable',
      }),
    );
  });

  it('falls back once when the handler fails before it responds', async () => {
    const { interaction, respond } = fakeInteraction();
    const handler = vi.fn(async () => {
      throw new Error('item lookup failed');
    });

    await runAutocomplete(interaction, handler);

    expect(respond).toHaveBeenCalledExactlyOnceWith([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'autocomplete failed',
      expect.objectContaining({ error: 'item lookup failed' }),
    );
  });

  it('does not try a second callback after a successful response followed by a throw', async () => {
    const { interaction, respond } = fakeInteraction();
    const handler = vi.fn(async (i: AutocompleteInteraction) => {
      await i.respond(CHOICES);
      throw new Error('post-response bookkeeping failed');
    });

    await runAutocomplete(interaction, handler);

    expect(respond).toHaveBeenCalledExactlyOnceWith(CHOICES);
    expect(logger.warn).toHaveBeenCalledWith(
      'autocomplete failed',
      expect.objectContaining({ error: 'post-response bookkeeping failed' }),
    );
  });

  it('does not retry after Discord rejects the callback response', async () => {
    const { interaction, respond } = fakeInteraction();
    respond.mockRejectedValue(new Error('Unknown interaction'));
    const handler = vi.fn(async (i: AutocompleteInteraction) => {
      await i.respond(CHOICES);
    });

    await runAutocomplete(interaction, handler);

    expect(respond).toHaveBeenCalledExactlyOnceWith(CHOICES);
    expect(logger.warn).toHaveBeenCalledWith(
      'autocomplete failed',
      expect.objectContaining({ error: 'Unknown interaction' }),
    );
  });

  it('does not forward a handler retry after the first callback rejects', async () => {
    const { interaction, respond } = fakeInteraction();
    respond.mockRejectedValue(new Error('Unknown interaction'));
    const handler = vi.fn(async (i: AutocompleteInteraction) => {
      await i.respond(CHOICES).catch(() => undefined);
      await i.respond(CHOICES);
    });

    await runAutocomplete(interaction, handler);

    expect(respond).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'autocomplete failed',
      expect.objectContaining({ error: 'autocomplete callback already attempted' }),
    );
  });

  it('does not call the handler when the interaction was already answered', async () => {
    const { interaction, respond } = fakeInteraction();
    (interaction as unknown as { responded: boolean }).responded = true;
    const handler = vi.fn();

    await runAutocomplete(interaction, handler);

    expect(allow).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    expect(respond).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs a failed fallback without throwing out of the route', async () => {
    allow.mockRejectedValue(new Error('redis unavailable'));
    const { interaction, respond } = fakeInteraction();
    respond.mockRejectedValue(new Error('Unknown interaction'));

    await expect(runAutocomplete(interaction, vi.fn())).resolves.toBeUndefined();

    expect(respond).toHaveBeenCalledExactlyOnceWith([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'autocomplete fallback failed',
      expect.objectContaining({ error: 'Unknown interaction' }),
    );
  });

  it('answers once when a handler returns without responding at all', async () => {
    const { interaction, respond } = fakeInteraction();
    const handler = vi.fn(async () => undefined);

    await runAutocomplete(interaction, handler);

    expect(respond).toHaveBeenCalledExactlyOnceWith([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'autocomplete handler returned without a response',
      expect.objectContaining({ command: 'price' }),
    );
  });
});
