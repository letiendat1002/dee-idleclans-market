import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ChannelType, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';

const {
  checkMock,
  addChannelMock,
  removeChannelMock,
  listChannelsMock,
  setIntervalMinutesMock,
  markSentMock,
  canPostMock,
  pendingCountMock,
  pendingHotCountMock,
  scanMock,
  scanHotMock,
  hasFeatureDayMock,
  deliveryStateMock,
  produceMock,
  markDeliveredMock,
  searchMock,
  getByIdMock,
  resolveMock,
} = vi.hoisted(() => {
  const getByIdMock = vi.fn();
  const resolveMock = vi.fn((raw: string | number) => {
    const itemId = Number(raw);
    return Number.isInteger(itemId) ? getByIdMock(itemId) : null;
  });
  return {
    checkMock: vi.fn(),
    addChannelMock: vi.fn(),
    removeChannelMock: vi.fn(),
    listChannelsMock: vi.fn(),
    setIntervalMinutesMock: vi.fn(),
    markSentMock: vi.fn(),
    canPostMock: vi.fn(),
    pendingCountMock: vi.fn(),
    pendingHotCountMock: vi.fn(),
    scanMock: vi.fn(),
    scanHotMock: vi.fn(),
    hasFeatureDayMock: vi.fn(),
    deliveryStateMock: vi.fn(),
    produceMock: vi.fn(),
    markDeliveredMock: vi.fn(),
    searchMock: vi.fn(),
    getByIdMock,
    resolveMock,
  };
});

vi.mock('../utils/RateLimiter.js', () => ({ rateLimiter: { check: checkMock } }));
vi.mock('../services/PrivacyService.js', () => ({
  PrivacyService: { hasConsent: vi.fn(async () => true) },
}));
vi.mock('../ui/channel.js', () => ({ canPost: canPostMock }));
vi.mock('../services/InsightStore.js', () => ({
  InsightStore: {
    pendingCount: pendingCountMock,
    pendingHotCount: pendingHotCountMock,
    scan: scanMock,
    scanHot: scanHotMock,
    hasFeatureDay: hasFeatureDayMock,
    deliveryState: deliveryStateMock,
    produce: produceMock,
    markDelivered: markDeliveredMock,
  },
}));
vi.mock('../services/InsightSettings.js', () => ({
  MAX_CHANNELS_PER_GUILD: 1,
  DEFAULT_MAX_CARDS_PER_DAY: 2,
  InsightSettings: {
    addChannel: addChannelMock,
    removeChannel: removeChannelMock,
    listChannels: listChannelsMock,
    setIntervalMinutes: setIntervalMinutesMock,
    markSent: markSentMock,
  },
}));
vi.mock('../services/ItemCatalogue.js', () => ({
  ItemCatalogue: { search: searchMock, getById: getByIdMock, resolve: resolveMock },
}));

import { handle, autocomplete } from './insight.js';
import { DeeError } from '../utils/errors.js';

const CHANNEL_ID = '20';

const SUBSCRIBED = {
  guildId: '10',
  channelId: CHANNEL_ID,
  createdBy: '30',
  intervalMin: 240,
  maxCardsPerDay: 2,
  createdAt: null,
  lastSentAt: null,
};

/** A claim of the last completed day, as the scan returns it. */
const FINDING = {
  itemId: 11,
  pattern: 'history_position',
  significance: 0.8,
  claim: { kind: 'range_low', value: 48, windowBuckets: 30, windowDays: 29 },
  foundAt: new Date('2026-11-26T00:00:00.000Z'),
  score: 0.5,
  subject: {
    name: 'Iron ore',
    period: '30d',
    buckets: 30,
    windowDays: 29,
    price: 48,
    ret: -0.1,
    multiple: null,
    unitsPerHour: 130,
    rangePos: 0.02,
    pctRank: 0.5,
  },
};

/** A text channel the bot may post in. */
const TEXT_CHANNEL = {
  id: CHANNEL_ID,
  name: 'insights',
  type: ChannelType.GuildText,
  permissionsFor: () => ({ has: () => true }),
};

/** A second text channel, the one a new subscription picks. */
const NEW_CHANNEL = {
  id: '21',
  name: 'market',
  type: ChannelType.GuildText,
  permissionsFor: () => ({ has: () => true }),
};

/** A guild whose cache holds both channels. */
const GUILD = {
  id: '10',
  channels: {
    cache: new Map([
      [CHANNEL_ID, TEXT_CHANNEL],
      ['21', NEW_CHANNEL],
    ]),
  },
  members: { me: { id: 'bot' } },
};

/** The interaction fields the handler reads. */
function interaction(
  subcommand: string,
  options: Record<string, unknown> = {},
): ChatInputCommandInteraction {
  return {
    options: {
      getSubcommand: () => subcommand,
      getChannel: () => options.channel,
      getString: (name: string) => options[name] ?? null,
      getInteger: () => options.hours,
      getFocused: () => '',
    },
    inCachedGuild: () => true,
    guild: GUILD,
    user: { id: '30' },
    client: { user: { displayAvatarURL: () => 'https://cdn.example/a.png' } },
    deferReply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
  } as unknown as ChatInputCommandInteraction;
}

/** The description of the embed the handler replied with. */
async function repliedText(interaction: ChatInputCommandInteraction): Promise<string> {
  const call = (interaction.editReply as unknown as { mock: { calls: Array<[unknown]> } }).mock
    .calls[0];
  const payload = call[0] as {
    content?: string;
    embeds?: Array<{ toJSON(): { title?: string; description?: string } }>;
  };
  if (payload.content !== undefined) return payload.content;
  const embed = payload.embeds?.[0]?.toJSON();
  return `${embed?.title ?? ''}\n${embed?.description ?? ''}`;
}

/** The embeds the handler replied with. */
function repliedEmbeds(
  interaction: ChatInputCommandInteraction,
): Array<{ toJSON(): { title?: string; description?: string } }> {
  const call = (interaction.editReply as unknown as { mock: { calls: Array<[unknown]> } }).mock
    .calls[0];
  const payload = call[0] as {
    embeds?: Array<{ toJSON(): { title?: string; description?: string } }>;
  };
  return payload.embeds ?? [];
}

beforeEach(() => {
  vi.clearAllMocks();
  checkMock.mockResolvedValue(undefined);
  canPostMock.mockReturnValue(true);
  listChannelsMock.mockResolvedValue([]);
  addChannelMock.mockResolvedValue({ ...SUBSCRIBED, channelId: '21' });
  removeChannelMock.mockResolvedValue(1);
  setIntervalMinutesMock.mockResolvedValue(360);
  markSentMock.mockResolvedValue(undefined);
  pendingCountMock.mockResolvedValue(0);
  pendingHotCountMock.mockResolvedValue(0);
  hasFeatureDayMock.mockResolvedValue(true);
  scanMock.mockResolvedValue([]);
  scanHotMock.mockResolvedValue([]);
  deliveryStateMock.mockResolvedValue({ lastSentByItem: new Map(), postedToday: 0 });
  searchMock.mockResolvedValue([]);
  getByIdMock.mockResolvedValue(null);
});

describe('/insight add', () => {
  it('subscribes a channel the bot may post in', async () => {
    const call = interaction('add', { channel: TEXT_CHANNEL });

    await handle(call);

    expect(addChannelMock).toHaveBeenCalledWith('10', CHANNEL_ID);
    const text = await repliedText(call);
    expect(text).toContain('Insights on');
    expect(text).toContain('Daily insights post in #insights');
    expect(text).toContain('at most every 4 hours');
    expect(text).toContain('Hot moves post as they happen');
    expect(text).toContain('rests at least 4 hours');
    expect(text).not.toContain('Book states');
    expect(text).not.toContain('create one first');
  });

  it('refuses a channel the bot cannot see', async () => {
    const call = interaction('add', { channel: { id: '99' } });

    await handle(call);

    expect(addChannelMock).not.toHaveBeenCalled();
    expect(await repliedText(call)).toContain('cannot see that channel');
  });

  it('refuses a channel that is not a text channel', async () => {
    const voice = { ...TEXT_CHANNEL, type: ChannelType.GuildVoice };
    const call = {
      ...interaction('add', { channel: voice }),
      guild: { ...GUILD, channels: { cache: new Map([[CHANNEL_ID, voice]]) } },
    } as unknown as ChatInputCommandInteraction;

    await handle(call);

    expect(addChannelMock).not.toHaveBeenCalled();
    expect(await repliedText(call)).toContain('need a text channel');
  });

  it('refuses a channel the bot may not post in', async () => {
    canPostMock.mockReturnValue(false);
    const call = interaction('add', { channel: TEXT_CHANNEL });

    await handle(call);

    expect(addChannelMock).not.toHaveBeenCalled();
    expect(await repliedText(call)).toContain('cannot post in that channel');
  });

  it('replaces a channel the bot can no longer post to', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    canPostMock.mockImplementation((channel: { id: string }) => channel.id !== CHANNEL_ID);
    const call = interaction('add', { channel: NEW_CHANNEL });

    await handle(call);

    expect(removeChannelMock).toHaveBeenCalledWith('10', CHANNEL_ID);
    expect(addChannelMock).toHaveBeenCalledWith('10', '21');
  });

  it('keeps a channel the bot may post to', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    const call = interaction('add', { channel: NEW_CHANNEL });

    await handle(call);

    expect(removeChannelMock).not.toHaveBeenCalled();
  });
});

describe('/insight remove', () => {
  it('unsubscribes a channel', async () => {
    const call = interaction('remove', { channel: CHANNEL_ID });

    await handle(call);

    expect(removeChannelMock).toHaveBeenCalledWith('10', CHANNEL_ID);
    expect(await repliedText(call)).toContain('Insights off');
  });

  it('says so when the channel was not subscribed', async () => {
    removeChannelMock.mockResolvedValue(0);
    const call = interaction('remove', { channel: CHANNEL_ID });

    await handle(call);

    expect(await repliedText(call)).toContain('does not receive insights');
  });
});

describe('/insight list', () => {
  it('reports an empty server', async () => {
    const call = interaction('list');

    await handle(call);

    expect(await repliedText(call)).toContain('No channel receives insights yet');
  });

  it('reports the channel, its cadence and its last post', async () => {
    listChannelsMock.mockResolvedValue([
      { ...SUBSCRIBED, lastSentAt: new Date('2026-11-27T04:05:00Z') },
    ]);
    pendingCountMock.mockResolvedValue(2);
    const call = interaction('list');

    await handle(call);

    const text = await repliedText(call);
    expect(text).toContain('#insights');
    expect(text).toContain('every 4 hours');
    expect(text).toContain('last post 27 Nov');
    expect(text).toContain('2 findings waiting');
  });

  it('drops the waiting count when nothing is pending', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    pendingCountMock.mockResolvedValue(0);
    const call = interaction('list');

    await handle(call);

    expect(await repliedText(call)).not.toContain('waiting');
  });

  it('reports hot findings waiting separately from daily ones', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    pendingHotCountMock.mockResolvedValue(2);
    const call = interaction('list');

    await handle(call);

    const text = await repliedText(call);
    expect(text).toContain('2 hot findings waiting');
    expect(text).not.toContain('· 2 findings waiting');
  });

  it('says that nothing was posted yet', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    const call = interaction('list');

    await handle(call);

    expect(await repliedText(call)).toContain('no insight sent yet');
  });

  it('reports a channel the bot can no longer post to', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    canPostMock.mockReturnValue(false);
    const call = interaction('list');

    await handle(call);

    const text = await repliedText(call);
    expect(text).toContain('#insights — off — I can no longer post there');
    expect(text).not.toContain('every 4 hours');
  });
});

describe('/insight interval', () => {
  it('stores the cadence', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    const call = interaction('interval', { hours: 6 });

    await handle(call);

    expect(setIntervalMinutesMock).toHaveBeenCalledWith('10', CHANNEL_ID, 360);
    expect(await repliedText(call)).toContain('every 6 hours');
  });

  it('refuses a cadence before a channel is subscribed', async () => {
    const call = interaction('interval', { hours: 6 });

    await handle(call);

    expect(setIntervalMinutesMock).not.toHaveBeenCalled();
    expect(await repliedText(call)).toContain('No channel receives insights yet');
  });
});

describe('/insight preview', () => {
  it('shows what the channel would post today', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    scanMock.mockResolvedValue([FINDING]);
    const call = interaction('preview');

    await handle(call);

    const embeds = repliedEmbeds(call);
    expect(embeds).toHaveLength(1);
    expect(embeds[0].toJSON().title).toBe('Iron ore — 26 Nov');
    expect(embeds[0].toJSON().description).toContain('**Lowest trade average in 29 days**');
    expect(await repliedText(call)).toBe('1 item eligible · 1 card today.');
  });

  it('writes nothing', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    scanMock.mockResolvedValue([FINDING]);
    const call = interaction('preview');

    await handle(call);

    expect(produceMock).not.toHaveBeenCalled();
    expect(markDeliveredMock).not.toHaveBeenCalled();
    expect(markSentMock).not.toHaveBeenCalled();
    expect(addChannelMock).not.toHaveBeenCalled();
    expect(removeChannelMock).not.toHaveBeenCalled();
  });

  it('says so when no card was picked', async () => {
    scanMock.mockResolvedValue([]);
    const call = interaction('preview');

    await handle(call);

    expect(await repliedText(call)).toContain('No card today');
    expect(repliedEmbeds(call)).toHaveLength(0);
  });

  it('says so when the features of the day are not built', async () => {
    hasFeatureDayMock.mockResolvedValue(false);
    const call = interaction('preview');

    await handle(call);

    expect(await repliedText(call)).toContain('not built yet');
    expect(scanMock).not.toHaveBeenCalled();
  });

  it('shows the card of one item', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    scanMock.mockResolvedValue([FINDING]);
    getByIdMock.mockResolvedValue({ itemId: 11, name: 'Iron ore' });
    const call = interaction('preview', { item: '11' });

    await handle(call);

    const embeds = repliedEmbeds(call);
    expect(embeds).toHaveLength(1);
    expect(embeds[0].toJSON().title).toBe('Iron ore — 26 Nov');
  });

  it('says so when the item is unknown', async () => {
    getByIdMock.mockResolvedValue(null);
    const call = interaction('preview', { item: '999' });

    await handle(call);

    expect(await repliedText(call)).toContain('I do not know this item');
  });

  it('shows a hot card after the daily cards', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    scanMock.mockResolvedValue([FINDING]);
    scanHotMock.mockResolvedValue([
      {
        itemId: 12,
        foundAt: new Date('2026-12-12T14:30:00Z'),
        significance: 0.9,
        claim: { kind: 'sell_move', ret: 0.08, robustZ: 5.4, crossZ: 6.1 },
        subject: {
          name: 'Teak log',
          foundAt: new Date('2026-12-12T14:30:00Z'),
          price: 115,
          ret: 0.08,
          robustZ: 5.4,
          context: null,
        },
      },
    ]);
    const call = interaction('preview');

    await handle(call);

    const embeds = repliedEmbeds(call);
    expect(embeds).toHaveLength(2);
    expect(embeds[1].toJSON().title).toBe('Teak log — 14:30 UTC');
    expect(embeds[1].toJSON().description).toContain('sell price');
  });
});

describe('/insight refusals', () => {
  it('acknowledges before the limiter and answers a refusal in that reply', async () => {
    checkMock.mockRejectedValue(new DeeError('Too many calls.', 'E1', 'RATE_LIMIT'));
    const call = interaction('list');

    await handle(call);

    expect(
      (call.deferReply as unknown as { mock: { calls: Array<[unknown]> } }).mock.calls,
    ).toEqual([[{ flags: MessageFlags.Ephemeral }]]);
    expect(await repliedText(call)).toContain('Too many calls.');
  });

  it('stays quiet outside a guild', async () => {
    const call = {
      ...interaction('list'),
      inCachedGuild: () => false,
    } as unknown as ChatInputCommandInteraction;

    await handle(call);

    expect((call.deferReply as unknown as { mock: { calls: unknown[] } }).mock.calls).toHaveLength(
      0,
    );
  });
});

describe('/insight autocomplete', () => {
  it('offers the subscribed channels', async () => {
    listChannelsMock.mockResolvedValue([SUBSCRIBED]);
    const respond = vi.fn().mockResolvedValue(undefined);

    await autocomplete({
      guild: GUILD,
      options: { getFocused: () => '', getSubcommand: () => 'remove' },
      respond,
    } as never);

    expect(respond).toHaveBeenCalledWith([{ name: 'insights', value: CHANNEL_ID }]);
  });

  it('offers the items for a preview', async () => {
    searchMock.mockResolvedValue([{ itemId: 11, name: 'Iron ore' }]);
    const respond = vi.fn().mockResolvedValue(undefined);

    await autocomplete({
      guild: GUILD,
      options: { getFocused: () => 'iron', getSubcommand: () => 'preview' },
      respond,
    } as never);

    expect(searchMock).toHaveBeenCalledWith('iron', { tradeableOnly: true, limit: 25 });
    expect(respond).toHaveBeenCalledWith([{ name: 'Iron ore', value: '11' }]);
  });

  it('offers nothing without a guild', async () => {
    const respond = vi.fn().mockResolvedValue(undefined);

    await autocomplete({ guild: null, options: { getFocused: () => '' }, respond } as never);

    expect(respond).toHaveBeenCalledWith([]);
  });
});
