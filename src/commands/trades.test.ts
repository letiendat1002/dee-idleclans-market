import { describe, it, expect, vi, beforeEach } from 'vitest';

const { logger, safeReply, check, getTradePulse, getByIds } = vi.hoisted(() => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  safeReply: vi.fn(),
  check: vi.fn(),
  getTradePulse: vi.fn(),
  getByIds: vi.fn(),
}));

vi.mock('../utils/logger.js', () => ({ createLogger: () => logger }));
vi.mock('../ui/reply.js', () => ({ safeReply }));
vi.mock('../utils/RateLimiter.js', () => ({ rateLimiter: { check } }));
vi.mock('../services/IdleClansApi.js', () => ({ getTradePulseCached: getTradePulse }));
vi.mock('../services/ItemCatalogue.js', () => ({ ItemCatalogue: { getByIds } }));

import {
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { DeeError, ErrCodes } from '../utils/errors.js';
import { COLORS, ICONS } from '../ui/theme.js';
import { builder, handle, handleRangeMenu, handleShareButton, rangeControls } from './trades.js';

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
  components?: Array<{ toJSON(): { components: Array<Record<string, unknown>> } }>;
  attachments?: unknown[];
}

const FETCHED_AT = Date.parse('2026-11-21T07:46:00Z');
const LATEST_TRADE_AT = Date.parse('2026-11-21T07:30:00Z');

const NAMES: Record<number, string> = {
  0: 'Spruce log',
  31: 'Coal ore',
  42: 'Titanium ore',
  138: 'Onion',
  262: 'Steel arrow',
  275: 'Cursed flax',
  700: 'Otherworldly gloves',
  793: 'Otherworldly bow',
  806: 'Otherworldly saw',
  985: 'Otherworldly leather',
  988: "Silhenik's lunar belt",
};

const PULSE = {
  schemaVersion: 1,
  mostTraded: [
    { itemId: 31, tradeVolume: 11_194_028, maxTradePrice: 148 },
    { itemId: 138, tradeVolume: 4_025_281, maxTradePrice: 40 },
    { itemId: 42, tradeVolume: 2_682_432, maxTradePrice: 635 },
    { itemId: 262, tradeVolume: 2_340_425, maxTradePrice: 41 },
    { itemId: 275, tradeVolume: 2_218_918, maxTradePrice: 204 },
  ],
  highestPriced: [
    { itemId: 988, tradeVolume: 100, maxTradePrice: 510_000_000 },
    { itemId: 793, tradeVolume: 100, maxTradePrice: 337_999_000 },
    { itemId: 700, tradeVolume: 100, maxTradePrice: 316_000_000 },
    { itemId: 806, tradeVolume: 100, maxTradePrice: 280_000_000 },
    { itemId: 985, tradeVolume: 100, maxTradePrice: 210_000_000 },
  ],
  itemsTraded: 546,
  totalUnits: 40_303_443,
  latestTradeAt: LATEST_TRADE_AT,
  fetchedAt: FETCHED_AT,
};

const EMPTY = {
  schemaVersion: 1,
  mostTraded: [],
  highestPriced: [],
  itemsTraded: 0,
  totalUnits: 0,
  latestTradeAt: null,
  fetchedAt: FETCHED_AT,
};

function fakeHandle(range?: string): {
  interaction: ChatInputCommandInteraction;
  deferReply: ReturnType<typeof vi.fn>;
  editReply: ReturnType<typeof vi.fn<(payload: Payload) => Promise<void>>>;
} {
  const deferReply = vi.fn(async () => undefined);
  const editReply = vi.fn<(payload: Payload) => Promise<void>>(async () => undefined);

  return {
    deferReply,
    editReply,
    interaction: {
      user: { id: 'user-1' },
      client: { user: { displayAvatarURL: () => 'https://cdn.example/avatar.png' } },
      options: { getString: (name: string) => (name === 'range' ? (range ?? null) : null) },
      deferReply,
      editReply,
    } as unknown as ChatInputCommandInteraction,
  };
}

function fakeMenu(range: string): {
  interaction: StringSelectMenuInteraction;
  deferUpdate: ReturnType<typeof vi.fn>;
  editReply: ReturnType<typeof vi.fn<(payload: Payload) => Promise<void>>>;
  followUp: ReturnType<typeof vi.fn>;
} {
  const deferUpdate = vi.fn(async () => undefined);
  const editReply = vi.fn<(payload: Payload) => Promise<void>>(async () => undefined);
  const followUp = vi.fn(async () => undefined);

  return {
    deferUpdate,
    editReply,
    followUp,
    interaction: {
      customId: 'trades:range:24h',
      values: [range],
      user: { id: 'user-1' },
      client: { user: { displayAvatarURL: () => 'https://cdn.example/avatar.png' } },
      deferUpdate,
      editReply,
      followUp,
    } as unknown as StringSelectMenuInteraction,
  };
}

function fakeShare(customId: string): {
  interaction: ButtonInteraction;
  deferReply: ReturnType<typeof vi.fn>;
  editReply: ReturnType<typeof vi.fn<(payload: { content?: string }) => Promise<void>>>;
  send: ReturnType<typeof vi.fn>;
} {
  const deferReply = vi.fn(async () => undefined);
  const editReply = vi.fn<(payload: { content?: string }) => Promise<void>>(async () => undefined);
  const send = vi.fn(async () => undefined);

  return {
    deferReply,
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
      deferReply,
      editReply,
    } as unknown as ButtonInteraction,
  };
}

function lastEmbed(editReply: ReturnType<typeof fakeHandle>['editReply']): EmbedJson {
  const payload = editReply.mock.calls.at(-1)?.[0];
  const embed = payload?.embeds?.[0];
  if (!embed) throw new Error('no embed in the reply');
  return embed.toJSON();
}

beforeEach(() => {
  vi.clearAllMocks();
  check.mockResolvedValue(undefined);
  getTradePulse.mockResolvedValue(PULSE);
  getByIds.mockImplementation(async (ids: number[]) => {
    const rows = new Map<number, { name: string }>();
    for (const id of ids) {
      const name = NAMES[id];
      if (name) rows.set(id, { name });
    }
    return rows;
  });
});

describe('/trades', () => {
  it('builds the command with four ranges', () => {
    const json = builder.toJSON() as {
      name: string;
      description: string;
      options?: Array<{ name: string; required?: boolean; choices?: Array<{ value: string }> }>;
    };

    expect(json.name).toBe('trades');
    expect(json.description).toBe('Most traded items and highest-priced trades');
    expect(json.options?.[0].name).toBe('range');
    expect(json.options?.[0].required).toBeFalsy();
    expect(json.options?.[0].choices?.map((choice) => choice.value)).toEqual([
      '24h',
      '7d',
      '30d',
      '1y',
    ]);
  });

  it('defers the reply as ephemeral and checks the trades bucket', async () => {
    const { interaction, deferReply } = fakeHandle();

    await handle(interaction);

    expect(deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(check).toHaveBeenCalledWith('user-1', 'trades');
  });

  it.each([
    ['24h', '24 hours', '1d'],
    ['7d', '7 days', '7d'],
    ['30d', '30 days', '30d'],
    ['1y', '1 year', '1y'],
  ])('titles the %s card and asks for the %s period', async (range, label, period) => {
    const { interaction, editReply } = fakeHandle(range === '24h' ? undefined : range);

    await handle(interaction);

    expect(lastEmbed(editReply).title).toBe(`Market trades — last ${label}`);
    expect(getTradePulse).toHaveBeenCalledWith(period);
  });

  it('falls back to 24 hours for an unknown range option', async () => {
    const { interaction, editReply } = fakeHandle('2w');

    await handle(interaction);

    expect(lastEmbed(editReply).title).toBe('Market trades — last 24 hours');
    expect(getTradePulse).toHaveBeenCalledWith('1d');
  });

  it('prints totals, the latest window, plain item lines and prices once', async () => {
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const description = lastEmbed(editReply).description ?? '';
    expect(description).toContain('**546** items traded · **40.30m** units traded');
    expect(description).toContain('-# Latest trade window 21 Nov, 07:30 UTC');
    expect(description).toContain(
      [
        '**Most traded**',
        'Coal ore — 11.19m units',
        'Onion — 4.03m units',
        'Titanium ore — 2.68m units',
        'Steel arrow — 2.34m units',
        'Cursed flax — 2.22m units',
      ].join('\n'),
    );
    expect(description).toContain(
      [
        '**Highest-priced single trades**',
        "Silhenik's lunar belt — 510,000,000g",
        'Otherworldly bow — 337,999,000g',
        'Otherworldly gloves — 316,000,000g',
        'Otherworldly saw — 280,000,000g',
        'Otherworldly leather — 210,000,000g',
      ].join('\n'),
    );
    expect(description).not.toContain('1. **');
    expect(description).not.toContain('**Coal ore**');
    expect(description).not.toContain('510,000,000gg');
    expect(description).not.toContain('largest');
    expect(description).not.toContain('ask');
    expect(description).not.toContain('bid');
    expect(description).not.toContain('trade avg');

    const embed = lastEmbed(editReply);
    expect(embed.color).toBe(COLORS.brand);
    expect(embed.footer).toBeUndefined();
    expect(embed.fields?.find((field) => field.name === 'Data')?.value).toBe(
      [
        'Trade summary · Idle Clans trade summary · last 24 hours · fetched 07:46 UTC',
        'Units · completed trades',
        'Coverage · 546 items with trades · top 5 most traded · top 5 highest-priced single trades',
      ].join('\n'),
    );
  });

  it('resolves names from one catalogue query and falls back to Unknown item', async () => {
    getTradePulse.mockResolvedValue({
      ...PULSE,
      mostTraded: [{ itemId: 0, tradeVolume: 500, maxTradePrice: 10 }],
      highestPriced: [{ itemId: 9999, tradeVolume: 1, maxTradePrice: 100 }],
    });
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(getByIds).toHaveBeenCalledTimes(1);
    expect(getByIds).toHaveBeenCalledWith([0, 9999]);
    const description = lastEmbed(editReply).description ?? '';
    expect(description).toContain('Spruce log — 500 units');
    expect(description).toContain('Unknown item — 100g');
    expect(description).not.toContain('9999');
  });

  it('turns an unavailable summary into an ephemeral warning with no embed', async () => {
    getTradePulse.mockResolvedValue(null);
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    const payload = editReply.mock.calls[0][0];
    expect(payload.embeds).toBeUndefined();
    expect(payload.components).toBeUndefined();
    expect(payload.content).toContain(ICONS.warning);
    expect(payload.content).toContain('The game did not answer the trade summary request.');
  });

  it('turns an empty summary into a muted card with only the range menu', async () => {
    getTradePulse.mockResolvedValue(EMPTY);
    const { interaction, editReply } = fakeHandle('7d');

    await handle(interaction);

    const payload = editReply.mock.calls[0][0];
    const embed = lastEmbed(editReply);
    expect(embed.color).toBe(COLORS.muted);
    expect(embed.description).toBe('No trades recorded in the last 7 days. Try another range.');
    expect(embed.footer?.text).toBe('Traded units · no trades');
    expect(payload.components).toHaveLength(1);
  });

  it('replies with the rate-limit message through safeReply', async () => {
    check.mockRejectedValue(new DeeError('Slow down.', 'E1', ErrCodes.RATE_LIMIT));
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(safeReply).toHaveBeenCalledWith(interaction, { content: 'Slow down.', flags: 64 });
    expect(editReply).not.toHaveBeenCalled();
    expect(getTradePulse).not.toHaveBeenCalled();
  });

  it('keeps the unexpected-error path in the ephemeral reply', async () => {
    getByIds.mockRejectedValue(new Error('catalogue down'));
    const { interaction, editReply } = fakeHandle();

    await handle(interaction);

    expect(editReply.mock.calls[0][0].content).toContain(ICONS.warning);
    expect(logger.error).toHaveBeenCalledWith(
      '/trades failed',
      expect.objectContaining({ userId: 'user-1' }),
    );
  });
});

describe('trades range menu', () => {
  it('re-renders the selected range in place with both controls', async () => {
    const { interaction, deferUpdate, editReply } = fakeMenu('7d');

    await handleRangeMenu(interaction);

    expect(deferUpdate).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith('user-1', 'trades');
    expect(getTradePulse).toHaveBeenCalledWith('7d');
    const payload = editReply.mock.calls[0][0];
    expect(payload.embeds?.[0].toJSON().title).toBe('Market trades — last 7 days');
    expect(payload.components).toHaveLength(2);
    expect(payload.attachments).toEqual([]);
  });

  it('replaces an unavailable refresh with the ephemeral warning', async () => {
    getTradePulse.mockResolvedValue(null);
    const { interaction, editReply } = fakeMenu('30d');

    await handleRangeMenu(interaction);

    expect(safeReply).toHaveBeenCalledWith(interaction, {
      content: expect.stringContaining(ICONS.warning),
      embeds: [],
      components: [],
    });
    expect(editReply).not.toHaveBeenCalled();
  });

  it('reports a rate-limited menu click through safeReply', async () => {
    check.mockRejectedValue(new DeeError('Slow down.', 'E1', ErrCodes.RATE_LIMIT));
    const { interaction, editReply, followUp } = fakeMenu('1y');

    await handleRangeMenu(interaction);

    expect(safeReply).toHaveBeenCalledWith(interaction, {
      content: 'Slow down.',
      embeds: [],
      components: [],
    });
    expect(editReply).not.toHaveBeenCalled();
    expect(followUp).not.toHaveBeenCalled();
  });

  it('logs and stops when the component acknowledgement fails', async () => {
    const { interaction, deferUpdate, editReply, followUp } = fakeMenu('24h');
    deferUpdate.mockRejectedValueOnce(new Error('Unknown interaction'));

    await expect(handleRangeMenu(interaction)).resolves.toBeUndefined();

    expect(getTradePulse).not.toHaveBeenCalled();
    expect(editReply).not.toHaveBeenCalled();
    expect(followUp).not.toHaveBeenCalled();
    expect(safeReply).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('/trades range menu could not be acknowledged', {
      userId: 'user-1',
      error: 'Unknown interaction',
    });
  });

  it('falls back to 24 hours for an unknown menu value', async () => {
    const { interaction, editReply } = fakeMenu('2w');

    await handleRangeMenu(interaction);

    expect(editReply.mock.calls[0][0].embeds?.[0]?.toJSON().title).toBe(
      'Market trades — last 24 hours',
    );
    expect(getTradePulse).toHaveBeenCalledWith('1d');
  });
});

describe('trades share button', () => {
  it('posts the same card and says where it went', async () => {
    const { interaction, editReply, send } = fakeShare('trades:share:1y');

    await handleShareButton(interaction);

    expect(check).toHaveBeenCalledWith('user-1', 'trades');
    expect(getTradePulse).toHaveBeenCalledWith('1y');
    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0][0] as unknown as Payload & { content?: string };
    expect(payload.content).toBe('-# requested by <@user-1>');
    expect(payload.embeds?.[0].toJSON().title).toBe('Market trades — last 1 year');
    expect(payload.components).toBeUndefined();
    expect(editReply.mock.calls[0][0].content).toBe('Posted in <#chan-1>.');
  });

  it('suppresses a second post inside the cooldown and allows one after the minute', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-21T08:00:00Z'));
    try {
      const first = fakeShare('trades:share:30d');
      await handleShareButton(first.interaction);
      expect(first.send).toHaveBeenCalledTimes(1);

      const second = fakeShare('trades:share:30d');
      await handleShareButton(second.interaction);
      expect(second.send).not.toHaveBeenCalled();
      expect(second.editReply.mock.calls[0][0].content).toBe('Posted that one a moment ago.');

      vi.advanceTimersByTime(60_000);
      const third = fakeShare('trades:share:30d');
      await handleShareButton(third.interaction);
      expect(third.send).toHaveBeenCalledTimes(1);
      expect(third.editReply.mock.calls[0][0].content).toBe('Posted in <#chan-1>.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not post when the share refresh gets no summary and warns ephemerally', async () => {
    getTradePulse.mockResolvedValue(null);
    const { interaction, send } = fakeShare('trades:share:24h');

    await handleShareButton(interaction);

    expect(send).not.toHaveBeenCalled();
    expect(safeReply).toHaveBeenCalledWith(
      interaction,
      expect.objectContaining({ content: expect.stringContaining('did not answer'), flags: 64 }),
    );
  });

  it('does not post an empty trade pulse and warns ephemerally', async () => {
    getTradePulse.mockResolvedValue(EMPTY);
    const { interaction, send } = fakeShare('trades:share:30d');

    await handleShareButton(interaction);

    expect(send).not.toHaveBeenCalled();
    expect(safeReply).toHaveBeenCalledWith(
      interaction,
      expect.objectContaining({
        content: expect.stringContaining('No trades recorded'),
        flags: 64,
      }),
    );
  });

  it('spends the trades bucket and refuses a rate-limited share', async () => {
    check.mockRejectedValue(new DeeError('Slow down.', 'E1', ErrCodes.RATE_LIMIT));
    const { interaction, send } = fakeShare('trades:share:7d');

    await handleShareButton(interaction);

    expect(check).toHaveBeenCalledWith('user-1', 'trades');
    expect(send).not.toHaveBeenCalled();
    expect(safeReply).toHaveBeenCalledWith(interaction, { content: 'Slow down.', flags: 64 });
  });
});

describe('rangeControls', () => {
  it('labels the menu by range and marks the current option', () => {
    const menu = rangeControls('24h')[0].components[0].toJSON() as {
      placeholder?: string;
      options?: Array<{ value: string; default?: boolean }>;
    };

    expect(menu.placeholder).toBe('Range: 24 hours');
    expect(menu.options?.find((option) => option.default)?.value).toBe('24h');
  });

  it('adds the share button only when asked', () => {
    const withShare = rangeControls('7d');
    const noShare = rangeControls('7d', false);

    expect(withShare).toHaveLength(2);
    expect(noShare).toHaveLength(1);
    expect(withShare[1].components[0].toJSON()).toMatchObject({
      custom_id: 'trades:share:7d',
      label: 'Post to channel',
    });
  });
});
