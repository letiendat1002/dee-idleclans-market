import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  logger,
  safeReply,
  check,
  getById,
  resolve,
  latestQuote,
  latestSnapshotAt,
  latestQuoteAt,
  recentlySeenItemIds,
  getPriceAverages,
  getOfferBook,
} = vi.hoisted(() => {
  const getById = vi.fn();
  const resolve = vi.fn((raw: string | number) => {
    const itemId = Number(raw);
    return Number.isInteger(itemId) ? getById(itemId) : null;
  });
  return {
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    safeReply: vi.fn(),
    check: vi.fn(),
    getById,
    resolve,
    latestQuote: vi.fn(),
    latestSnapshotAt: vi.fn(),
    latestQuoteAt: vi.fn(),
    recentlySeenItemIds: vi.fn(),
    getPriceAverages: vi.fn(),
    getOfferBook: vi.fn(),
  };
});

vi.mock('../utils/logger.js', () => ({ createLogger: () => logger }));
vi.mock('../services/PrivacyService.js', () => ({
  PrivacyService: { hasConsent: vi.fn(async () => true) },
}));
vi.mock('../ui/reply.js', () => ({ safeReply }));
vi.mock('../utils/RateLimiter.js', () => ({ rateLimiter: { check } }));
vi.mock('../services/ItemCatalogue.js', () => ({ ItemCatalogue: { getById, resolve } }));
vi.mock('../services/SnapshotStore.js', () => ({
  SnapshotStore: { latestQuote, latestSnapshotAt, latestQuoteAt, recentlySeenItemIds },
}));
vi.mock('../services/IdleClansApi.js', () => ({
  getPriceAveragesCached: getPriceAverages,
  getOfferBookCached: getOfferBook,
}));

import { MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction } from 'discord.js';
import { DeeError, ErrCodes } from '../utils/errors.js';
import { COLORS, ICONS } from '../ui/theme.js';
import { handle, handleDepthButton, handleShareButton, handleWatchButton } from './price.js';

interface EmbedJson {
  title?: string;
  description?: string;
  color?: number;
  footer?: { text: string };
  fields?: Array<{ name: string; value: string }>;
}

interface Payload {
  content?: string;
  embeds?: Array<{ toJSON(): EmbedJson }>;
}

/** The interaction members `/price` reads. */
function fakeHandle(): {
  interaction: ChatInputCommandInteraction;
  deferReply: ReturnType<typeof vi.fn>;
  editReply: ReturnType<typeof vi.fn<(payload: Payload) => Promise<void>>>;
} {
  const deferReply = vi.fn<(options: { flags?: number }) => Promise<void>>();
  deferReply.mockResolvedValue(undefined);
  const editReply = vi.fn<(payload: Payload) => Promise<void>>();
  editReply.mockResolvedValue(undefined);

  return {
    deferReply,
    editReply,
    interaction: {
      user: { id: 'user-1' },
      client: { user: { displayAvatarURL: () => 'https://cdn.example/avatar.png' } },
      options: { getString: () => '46' },
      deferReply,
      editReply,
    } as unknown as ChatInputCommandInteraction,
  };
}

/** One quote as the snapshot store returns it. */
function quote(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { itemId: 46, ask: 148, bid: 140, askVolume: 5412, bidVolume: 1200, ...overrides };
}

const FETCHED_AT = Date.UTC(2026, 10, 14, 11, 40);

/** A book snapshot as the comprehensive cache returns it. */
function bookSnapshot(
  asks: Array<{ price: number; units: number }>,
  bids: Array<{ price: number; units: number }>,
  fetchedAt = FETCHED_AT,
) {
  return { book: { asks, bids }, fetchedAt };
}

/** The embed of the last reply. */
function lastEmbed(editReply: ReturnType<typeof fakeHandle>['editReply']): EmbedJson {
  const payload = editReply.mock.calls.at(-1)?.[0];
  const embed = payload?.embeds?.[0];

  if (!embed) throw new Error('no embed in the reply');
  return embed.toJSON();
}

/** The embed of the last safeReply call. */
function lastSafeEmbed(): EmbedJson {
  const payload = safeReply.mock.calls.at(-1)?.[1] as Payload | undefined;
  const embed = payload?.embeds?.[0];

  if (!embed) throw new Error('no embed in the safe reply');
  return embed.toJSON();
}

beforeEach(() => {
  vi.clearAllMocks();
  check.mockResolvedValue(undefined);
  getById.mockResolvedValue({ itemId: 46, name: 'Teak log' });
  latestQuote.mockResolvedValue(quote());
  latestSnapshotAt.mockResolvedValue(new Date(Date.UTC(2026, 10, 14, 11, 40)));
  latestQuoteAt.mockResolvedValue(null);
  recentlySeenItemIds.mockResolvedValue(new Set([46]));
  getPriceAverages.mockResolvedValue(null);
  getOfferBook.mockResolvedValue(
    bookSnapshot([{ price: 138, units: 5 }], [{ price: 134, units: 2 }]),
  );
});

describe('/price', () => {
  it('defers the reply as ephemeral', async () => {
    const { interaction, deferReply } = fakeHandle();

    await handle(interaction);

    expect(deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
  });

  it('titles the card with the item', async () => {
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(lastEmbed(editReply).title).toBe('Teak log');
  });

  it('prints the sell price with the units available at it', async () => {
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(lastEmbed(editReply).description).toContain('Sell price **148g** · 5,412 units');
  });

  it('prints the buy order with the units wanted at it', async () => {
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(lastEmbed(editReply).description).toContain('Buy order **140g** · 1,200 units');
  });

  it('writes one unit in the singular', async () => {
    latestQuote.mockResolvedValue(quote({ askVolume: 1 }));
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(lastEmbed(editReply).description).toContain('Sell price **148g** · 1 unit');
  });

  it('prints the price alone when the depth is unknown', async () => {
    latestQuote.mockResolvedValue(quote({ askVolume: null }));
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(lastEmbed(editReply).description).toContain('Sell price **148g**\n');
  });

  it('treats a price of 0 as no sell order instead of a free item', async () => {
    latestQuote.mockResolvedValue(quote({ ask: 0, askVolume: 0 }));
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const description = lastEmbed(editReply).description ?? '';
    expect(description).toContain('No sell order right now.');
    expect(description).toContain('Buy order **140g**');
  });

  it('shows a muted card when neither side has an order', async () => {
    latestQuote.mockResolvedValue(quote({ ask: 0, bid: 0 }));
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const embed = lastEmbed(editReply);
    expect(embed.description).toBe('No sell order and no buy order right now.');
    expect(embed.color).toBe(COLORS.muted);
  });

  it("reads the named item's own newest quote instead of every item in the table", async () => {
    const { interaction } = fakeHandle();

    await handle(interaction);

    expect(latestQuote).toHaveBeenCalledWith(46);
  });

  it('shows the muted card when the item has no snapshot row', async () => {
    latestQuote.mockResolvedValue(null);
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(lastEmbed(editReply).description).toBe('No sell order and no buy order right now.');
  });

  it('refuses to quote an item the last two polls did not see', async () => {
    recentlySeenItemIds.mockResolvedValue(new Set());
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const embed = lastEmbed(editReply);
    expect(embed.description).toBe('This item is not on the market in the last two snapshots.');
    expect(embed.color).toBe(COLORS.muted);
  });

  it('prints the trade averages as their own labelled line', async () => {
    getPriceAverages.mockResolvedValue({
      avg1d: 162,
      avg7d: 142,
      avg30d: 140,
      tradeVolume1d: 5000,
    });
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(lastEmbed(editReply).description).toContain(
      '-# trade avg 1d **162g** · 7d **142g** · 30d **140g** · 5,000 traded (1d)',
    );
  });

  it('names the trade-average source when the card shows an average', async () => {
    getPriceAverages.mockResolvedValue({
      avg1d: 162,
      avg7d: null,
      avg30d: null,
      tradeVolume1d: 5000,
    });
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const data = lastEmbed(editReply).fields?.find((field) => field.name === 'Data');
    expect(data?.value).toContain(
      'Trade avg · completed trades in g · Idle Clans trade history · 1d / 7d / 30d',
    );
    expect(data?.value).not.toMatch(/\bask\b|\bbid\b/i);
  });

  it('carries the Data field and no footer on a populated card', async () => {
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const embed = lastEmbed(editReply);
    const data = embed.fields?.find((field) => field.name === 'Data');
    expect(embed.footer).toBeUndefined();
    expect(data?.value).toContain('Live quote');
    expect(data?.value).toContain('snapshot 11:40 UTC');
    expect(data?.value).toContain('Sell & buy orders');
    expect(data?.value).not.toContain('Trade avg');
  });

  it('asks the user to pick from the list when the item is unknown', async () => {
    getById.mockResolvedValue(null);
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(editReply.mock.calls.at(-1)?.[0]?.content).toBe('Pick an item from the list.');
  });

  it('acknowledges before the limiter, then answers a refusal', async () => {
    check.mockRejectedValue(new DeeError('Slow down.', 'E1', ErrCodes.RATE_LIMIT));
    const { interaction, deferReply } = fakeHandle();

    await handle(interaction);

    expect(deferReply).toHaveBeenCalledTimes(1);
    expect(safeReply).toHaveBeenCalledWith(interaction, { content: 'Slow down.', flags: 64 });
  });
});

/** The button interaction members the share handler reads. */
function fakeShare(customId: string): {
  interaction: ButtonInteraction;
  editReply: ReturnType<typeof vi.fn<(payload: { content?: string }) => Promise<void>>>;
  send: ReturnType<typeof vi.fn>;
} {
  const editReply = vi.fn<(payload: { content?: string }) => Promise<void>>(async () => undefined);
  const send = vi.fn(async () => undefined);

  return {
    editReply,
    send,
    interaction: {
      customId,
      user: { id: 'user-1' },
      deferred: true,
      client: { user: { displayAvatarURL: () => 'https://cdn.example/avatar.png' } },
      channel: {
        id: 'chan-1',
        isTextBased: () => true,
        permissionsFor: () => ({ has: () => true }),
        send,
      },
      deferReply: vi.fn(async () => undefined),
      editReply,
    } as unknown as ButtonInteraction,
  };
}

describe('/price share', () => {
  it('puts the watch, offer-book and share buttons under a card that carries a quote', async () => {
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    type CardRow = { toJSON(): { components: Array<{ custom_id: string; label: string }> } };
    const lastReply = editReply.mock.calls.at(-1)?.[0] as unknown as
      { components?: CardRow[] } | undefined;
    const shared = lastReply?.components?.[0]?.toJSON();
    // one watch button per direction, then the offer book and the public post
    expect(shared?.components[0]?.custom_id).toBe('price:watch:46:below');
    expect(shared?.components[1]?.custom_id).toBe('price:watch:46:above');
    expect(shared?.components[2]?.custom_id).toBe('price:depth:46');
    expect(shared?.components[2]?.label).toBe('Sell & buy orders');
    expect(shared?.components[3]?.custom_id).toBe('price:share:46');
  });

  it('puts no share button on a card that quotes nothing', async () => {
    recentlySeenItemIds.mockResolvedValue(new Set<number>());
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const payload = editReply.mock.calls.at(-1)?.[0] as unknown as { components?: unknown[] };
    expect(payload.components).toEqual([]);
  });

  it('posts the same card to the channel and says where it went', async () => {
    const { interaction, editReply, send } = fakeShare('price:share:46');

    await handleShareButton(interaction);

    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0][0] as unknown as Payload & { content?: string };
    expect(payload.content).toBe('-# requested by <@user-1>');
    expect(payload.embeds?.[0].toJSON().title).toBe('Teak log');
    expect(editReply.mock.calls[0][0].content).toBe('Posted in <#chan-1>.');
  });

  it('refuses to post a card that quotes nothing', async () => {
    recentlySeenItemIds.mockResolvedValue(new Set<number>());
    const { interaction, send } = fakeShare('price:share:47');

    await handleShareButton(interaction);

    expect(send).not.toHaveBeenCalled();
    expect(safeReply).toHaveBeenCalledWith(interaction, {
      content: 'That item is not on the market right now.',
      flags: 64,
    });
  });
});

describe('/price data reliability', () => {
  it('renders the card without a trade average when none is available', async () => {
    getPriceAverages.mockResolvedValue(null);
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const description = lastEmbed(editReply).description ?? '';
    expect(description).toContain('Sell price **148g**');
    expect(description).not.toContain('trade avg');
  });

  it('uses the item own capture time in the Data field, not the newest poll', async () => {
    latestQuoteAt.mockResolvedValue(new Date(Date.UTC(2026, 10, 14, 11, 38)));
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const data = lastEmbed(editReply).fields?.find((field) => field.name === 'Data');
    expect(data?.value).toContain('snapshot 11:38 UTC');
    expect(data?.value).not.toContain('snapshot 11:40 UTC');
  });

  it('stamps an off-market card with the feed time, not an old item row', async () => {
    latestQuoteAt.mockResolvedValue(new Date(Date.UTC(2026, 10, 14, 9, 0)));
    recentlySeenItemIds.mockResolvedValue(new Set<number>());
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(lastEmbed(editReply).footer?.text).toBe('Sell prices · snapshot 11:40 UTC');
  });
});

describe('/price watch button', () => {
  function fakeClick(customId: string): {
    interaction: ButtonInteraction;
    showModal: ReturnType<typeof vi.fn>;
    reply: ReturnType<typeof vi.fn>;
  } {
    const showModal = vi.fn(async () => undefined);
    const reply = vi.fn(async () => undefined);

    return {
      showModal,
      reply,
      interaction: {
        customId,
        user: { id: 'user-1' },
        showModal,
        reply,
      } as unknown as ButtonInteraction,
    };
  }

  it('opens the watch modal on this item, pre-filled with its sell price', async () => {
    latestQuote.mockResolvedValue({ ask: 148 });
    const { interaction, showModal } = fakeClick('price:watch:46:above');

    await handleWatchButton(interaction);

    expect(showModal).toHaveBeenCalledTimes(1);
    const modal = showModal.mock.calls[0][0] as unknown as {
      toJSON(): {
        custom_id: string;
        components: Array<{ components: Array<{ custom_id: string; value?: string }> }>;
      };
    };
    const json = modal.toJSON();
    expect(json.custom_id).toBe('watch:46:above');
    // the direction is already known, so the modal asks for the number only
    expect(json.components).toHaveLength(1);
    expect(json.components[0].components[0].value).toBe('148');
  });

  it('keeps the typed direction row for a card drawn before the change', async () => {
    latestQuote.mockResolvedValue({ ask: 148 });
    const { interaction, showModal } = fakeClick('price:watch:46');

    await handleWatchButton(interaction);

    const modal = showModal.mock.calls[0][0] as unknown as {
      toJSON(): {
        custom_id: string;
        components: Array<{ components: Array<{ custom_id: string }> }>;
      };
    };
    const json = modal.toJSON();
    expect(json.custom_id).toBe('watch:46');
    expect(json.components).toHaveLength(2);
    expect(json.components[0].components[0].custom_id).toBe('direction');
  });

  it('drops a modal Discord no longer accepts instead of throwing', async () => {
    latestQuote.mockResolvedValue({ ask: 148 });
    const { interaction, showModal } = fakeClick('price:watch:46');
    showModal.mockRejectedValueOnce(new Error('Unknown interaction'));

    await expect(handleWatchButton(interaction)).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalled();
  });

  it('answers ephemerally when the item left the catalogue', async () => {
    getById.mockResolvedValue(null);
    const { interaction, reply, showModal } = fakeClick('price:watch:999');

    await handleWatchButton(interaction);

    expect(showModal).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'That item is gone from the catalogue.' }),
    );
  });

  it('does not open a modal when the rate limiter refuses the click', async () => {
    check.mockRejectedValue(new DeeError('Slow down.', 'E1', ErrCodes.RATE_LIMIT));
    const { interaction, reply, showModal } = fakeClick('price:watch:46');

    await handleWatchButton(interaction);

    expect(showModal).not.toHaveBeenCalled();
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ content: 'Slow down.' }));
  });
});

describe('/price offer book', () => {
  function fakeDepthClick(customId: string): {
    interaction: ButtonInteraction;
    deferReply: ReturnType<typeof vi.fn>;
    editReply: ReturnType<typeof fakeHandle>['editReply'];
  } {
    const deferReply = vi.fn<(options: { flags?: number }) => Promise<void>>();
    deferReply.mockResolvedValue(undefined);
    const editReply = vi.fn<(payload: Payload) => Promise<void>>();
    editReply.mockResolvedValue(undefined);

    return {
      interaction: {
        customId,
        id: 'interaction-1',
        createdTimestamp: Date.now() - 1000,
        user: { id: 'user-1' },
        client: { user: { displayAvatarURL: () => 'https://cdn.example/avatar.png' } },
        deferReply,
        editReply,
      } as unknown as ButtonInteraction,
      deferReply,
      editReply,
    };
  }

  it('defers an ephemeral reply and spends the shared price limit', async () => {
    const { interaction, deferReply } = fakeDepthClick('price:depth:46');

    await handleDepthButton(interaction);

    expect(deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(check).toHaveBeenCalledWith('user-1', 'price');
    expect(getById).toHaveBeenCalledWith(46);
    expect(getOfferBook).toHaveBeenCalledWith(46);
  });

  it('shows both sides with per-level units and total units', async () => {
    getOfferBook.mockResolvedValue(
      bookSnapshot(
        [
          { price: 138, units: 19_989 },
          { price: 139, units: 871_392 },
        ],
        [
          { price: 134, units: 481_572 },
          { price: 133, units: 10 },
        ],
      ),
    );
    const { interaction } = fakeDepthClick('price:depth:46');

    await handleDepthButton(interaction);

    const embed = lastSafeEmbed();
    expect(
      (safeReply.mock.calls.at(-1)?.[1] as unknown as { components?: unknown[] } | undefined)
        ?.components,
    ).toBeUndefined();
    const description = embed.description ?? '';
    expect(embed.title).toBe('Teak log — sell & buy orders');
    expect(description).toContain('**Sell orders**');
    expect(description).toContain('**Buy orders**');
    expect(description).toContain('891,381');
    expect(description).toContain('481,582');
    expect(description).not.toContain('(price you pay)');
    expect(description).not.toContain('(price you receive)');
    expect(description).not.toContain('Current orders, not completed trades');
    expect(embed.footer?.text).toContain('up to 10 prices per table');
    expect(description).not.toContain('Total units = this row plus all rows above it.');
    expect(description).not.toMatch(/offer book|listed depth|cumulative|price levels|per side/i);
    expect(description).not.toMatch(/\bask\b|\bbid\b/i);
    expect(description).not.toContain('trade avg');
    expect(embed.footer?.text).toBe(
      'Sell & buy orders · up to 10 prices per table · fetched 11:40 UTC',
    );
  });

  it('names an empty sell side while showing the buy orders', async () => {
    getOfferBook.mockResolvedValue(bookSnapshot([], [{ price: 134, units: 2 }]));
    const { interaction } = fakeDepthClick('price:depth:46');

    await handleDepthButton(interaction);

    const embed = lastSafeEmbed();
    const description = embed.description ?? '';
    expect(description).toContain('No sell order right now.');
    expect(description).toContain('**Buy orders**');
    expect(description).not.toContain('**Sell orders**');
    expect(embed.color).toBe(COLORS.brand);
    expect(embed.footer?.text).toBe(
      'Sell & buy orders · up to 10 prices per table · fetched 11:40 UTC',
    );
  });

  it('names an empty buy side while showing the sell orders', async () => {
    getOfferBook.mockResolvedValue(bookSnapshot([{ price: 138, units: 5 }], []));
    const { interaction } = fakeDepthClick('price:depth:46');

    await handleDepthButton(interaction);

    const embed = lastSafeEmbed();
    const description = embed.description ?? '';
    expect(description).toContain('No buy order right now.');
    expect(description).toContain('**Sell orders**');
    expect(description).not.toContain('**Buy orders**');
    expect(embed.color).toBe(COLORS.brand);
    expect(embed.footer?.text).toBe(
      'Sell & buy orders · up to 10 prices per table · fetched 11:40 UTC',
    );
  });

  it('shows a muted card when both sides are empty', async () => {
    getOfferBook.mockResolvedValue(bookSnapshot([], []));
    const { interaction } = fakeDepthClick('price:depth:46');

    await handleDepthButton(interaction);

    const embed = lastSafeEmbed();
    expect(embed.description).toBe('No sell order and no buy order right now.');
    expect(embed.color).toBe(COLORS.muted);
    expect(embed.footer?.text).toBe('Sell & buy orders · fetched 11:40 UTC');
  });

  it.each([
    ['no snapshot', null],
    ['a malformed book', { book: null, fetchedAt: FETCHED_AT }],
  ])('fails closed with a warning line for %s', async (_label, snapshot) => {
    getOfferBook.mockResolvedValue(snapshot);
    const { interaction } = fakeDepthClick('price:depth:46');

    await handleDepthButton(interaction);

    expect(safeReply).toHaveBeenCalledWith(interaction, {
      content: `${ICONS.warning} Sell & buy orders are unavailable right now. Try again shortly.`,
    });
  });

  it('tells the user when the item is gone from the catalogue', async () => {
    getById.mockResolvedValue(null);
    const { interaction } = fakeDepthClick('price:depth:999');

    await handleDepthButton(interaction);

    expect(safeReply).toHaveBeenCalledWith(interaction, {
      content: 'That item is gone from the catalogue.',
    });
    expect(getOfferBook).not.toHaveBeenCalled();
  });

  it('answers a rate-limit refusal through safeReply', async () => {
    check.mockRejectedValue(new DeeError('Slow down.', 'E1', ErrCodes.RATE_LIMIT));
    const { interaction } = fakeDepthClick('price:depth:46');

    await handleDepthButton(interaction);

    expect(safeReply).toHaveBeenCalledWith(interaction, { content: 'Slow down.', flags: 64 });
    expect(getOfferBook).not.toHaveBeenCalled();
  });

  it('drops an old click whose defer is rejected instead of throwing', async () => {
    const { interaction, deferReply } = fakeDepthClick('price:depth:46');
    deferReply.mockRejectedValueOnce(new Error('Unknown interaction'));

    await expect(handleDepthButton(interaction)).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalled();
    expect(getOfferBook).not.toHaveBeenCalled();
  });

  it('logs the interaction context when the first defer is rejected', async () => {
    const { interaction, deferReply } = fakeDepthClick('price:depth:46');
    deferReply.mockRejectedValueOnce(new Error('Unknown interaction'));

    await expect(handleDepthButton(interaction)).resolves.toBeUndefined();

    expect(deferReply).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'offer book could not open',
      expect.objectContaining({
        interactionId: 'interaction-1',
        customId: 'price:depth:46',
        userId: 'user-1',
        ageMs: expect.any(Number),
        elapsedMs: expect.any(Number),
        error: 'Unknown interaction',
      }),
    );
    expect(getOfferBook).not.toHaveBeenCalled();
  });

  it('reports an unexpected failure after deferring', async () => {
    getOfferBook.mockRejectedValue(new Error('redis down'));
    const { interaction } = fakeDepthClick('price:depth:46');

    await handleDepthButton(interaction);

    expect(safeReply).toHaveBeenCalledWith(
      interaction,
      expect.objectContaining({ content: expect.stringContaining('unexpected error') }),
    );
    expect(logger.error).toHaveBeenCalled();
  });

  it.each([
    'price:depth:',
    'price:depth:46:extra',
    'price:depth:abc',
    'price:depth:-1',
    'price:depth:9007199254740992',
  ])('rejects the malformed custom id %s without resolving an item', async (customId) => {
    const { interaction } = fakeDepthClick(customId);

    await handleDepthButton(interaction);

    expect(getById).not.toHaveBeenCalled();
    expect(getOfferBook).not.toHaveBeenCalled();
    expect(safeReply).toHaveBeenCalledWith(interaction, {
      content: 'That item is gone from the catalogue.',
    });
  });

  it('accepts the real item id 0 in an exact custom id', async () => {
    getById.mockResolvedValue({ itemId: 0, name: 'Spruce log' });
    const { interaction } = fakeDepthClick('price:depth:0');

    await handleDepthButton(interaction);

    expect(getById).toHaveBeenCalledWith(0);
    expect(getOfferBook).toHaveBeenCalledWith(0);
    const embed = lastSafeEmbed();
    expect(embed.title).toBe('Spruce log — sell & buy orders');
    expect(embed.footer?.text).toBe(
      'Sell & buy orders · up to 10 prices per table · fetched 11:40 UTC',
    );
  });

  it('right-aligns numeric cells within each table column', async () => {
    getOfferBook.mockResolvedValue(
      bookSnapshot(
        [
          { price: 51, units: 7_758 },
          { price: 52, units: 299_400 },
        ],
        [
          { price: 41, units: 55_336 },
          { price: 40, units: 10 },
        ],
      ),
    );
    const { interaction } = fakeDepthClick('price:depth:46');

    await handleDepthButton(interaction);

    const description = lastSafeEmbed().description ?? '';
    expect(description).toContain(
      '```\nprice    units  total units\n  51g    7,758        7,758\n  52g  299,400      307,158\n```',
    );
    expect(description).toContain(
      '```\nprice   units  total units\n  41g  55,336       55,336\n  40g      10       55,346\n```',
    );
  });
});
