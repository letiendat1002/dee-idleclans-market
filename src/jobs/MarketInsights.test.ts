import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MessageFlags, type Client } from 'discord.js';

const {
  produceMock,
  produceHotMock,
  expireMock,
  undeliveredMock,
  undeliveredHotMock,
  digestEchoesMock,
  deliveryStateMock,
  hasFeatureDayMock,
  listSubscriptionsMock,
  markSentMock,
  markDeliveredMock,
  removeChannelMock,
  buildAllMock,
  buildIndexForDayMock,
  canPostMock,
} = vi.hoisted(() => ({
  produceMock: vi.fn(),
  produceHotMock: vi.fn(),
  expireMock: vi.fn(),
  undeliveredMock: vi.fn(),
  undeliveredHotMock: vi.fn(),
  digestEchoesMock: vi.fn(),
  deliveryStateMock: vi.fn(),
  hasFeatureDayMock: vi.fn(),
  listSubscriptionsMock: vi.fn(),
  markSentMock: vi.fn(),
  markDeliveredMock: vi.fn(),
  removeChannelMock: vi.fn(),
  buildAllMock: vi.fn(),
  buildIndexForDayMock: vi.fn(),
  canPostMock: vi.fn(),
}));

vi.mock('../services/InsightStore.js', () => ({
  InsightStore: {
    produce: produceMock,
    produceHot: produceHotMock,
    expire: expireMock,
    undeliveredFor: undeliveredMock,
    undeliveredHotFor: undeliveredHotMock,
    digestEchoes: digestEchoesMock,
    deliveryState: deliveryStateMock,
    hasFeatureDay: hasFeatureDayMock,
    markDelivered: markDeliveredMock,
  },
}));
vi.mock('../services/InsightSettings.js', () => ({
  HOT_MAX_CARDS_PER_DAY: 12,
  InsightSettings: {
    listSubscriptions: listSubscriptionsMock,
    markSent: markSentMock,
    removeChannel: removeChannelMock,
  },
}));
vi.mock('../services/featureBuild.service.js', () => ({
  buildAll: buildAllMock,
  buildIndexForDay: buildIndexForDayMock,
}));
vi.mock('../ui/channel.js', () => ({ canPost: canPostMock }));

import { MarketInsights } from './MarketInsights.js';
import type { HotQueuedInsight, QueuedInsight } from '../services/InsightStore.js';
import { resetWindow, summarize } from '../utils/metrics.js';

const NOW = new Date('2026-11-27T07:42:00Z');

/** The newest day whose numbers are all in: today is still running. */
const AS_OF = new Date('2026-11-26T00:00:00.000Z');

const SUBSCRIPTION = {
  guildId: '10',
  channelId: '20',
  createdBy: '30',
  intervalMin: 60,
  maxCardsPerDay: 2,
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  lastSentAt: null,
};

/** A queued claim, with the numbers its card prints. */
function queued(id: string, itemId: number, score = 0.5): QueuedInsight {
  return {
    id,
    itemId,
    pattern: 'history_position',
    significance: 0.8,
    claim: { kind: 'range_low', value: 48, windowBuckets: 30, windowDays: 29 },
    foundAt: AS_OF,
    score,
    subject: {
      name: `Item ${itemId}`,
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
}

/** A queued hot claim, with the numbers its card prints. */
function hotQueued(id: string, itemId: number, score = 0.58): HotQueuedInsight {
  return {
    id,
    itemId,
    pattern: 'sell_move',
    tier: 'hot',
    significance: 0.9,
    claim: { kind: 'sell_move', ret: 0.08, robustZ: 5.4, crossZ: 6.1 },
    foundAt: NOW,
    score,
    subject: {
      name: `Item ${itemId}`,
      foundAt: NOW,
      price: 115,
      ret: 0.08,
      robustZ: 5.4,
      windowMinutes: 15,
      context: null,
    },
  };
}

/** A client whose one guild has one text channel the bot may post in. */
function clientWith(
  send: ReturnType<typeof vi.fn>,
  channels = new Map<string, unknown>(),
  me: unknown = { id: 'bot' },
): Client {
  const guild = {
    channels: { cache: channels },
    members: { me },
  };
  return {
    user: { displayAvatarURL: () => 'https://cdn.example/a.png' },
    guilds: { cache: new Map([[SUBSCRIPTION.guildId, guild]]) },
  } as unknown as Client;
}

/** The card the job posts, as the payload the channel received. */
function sentPayload(
  send: ReturnType<typeof vi.fn>,
  index = 0,
): {
  flags: number;
  embeds: Array<{ toJSON(): { title?: string; description?: string } }>;
} {
  return send.mock.calls[index][0] as {
    flags: number;
    embeds: Array<{ toJSON(): { title?: string; description?: string } }>;
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  canPostMock.mockReturnValue(true);
  produceMock.mockResolvedValue({ scanned: true, queued: 0 });
  produceHotMock.mockResolvedValue({ scanned: true, queued: 0, stale: false });
  expireMock.mockResolvedValue(0);
  hasFeatureDayMock.mockResolvedValue(true);
  undeliveredMock.mockResolvedValue([]);
  undeliveredHotMock.mockResolvedValue([]);
  digestEchoesMock.mockResolvedValue([]);
  deliveryStateMock.mockResolvedValue({
    lastSentByItem: new Map(),
    postedToday: 0,
    hotPostedToday: 0,
  });
  listSubscriptionsMock.mockResolvedValue([]);
  markSentMock.mockResolvedValue(undefined);
  markDeliveredMock.mockResolvedValue(undefined);
  removeChannelMock.mockResolvedValue(1);
  buildAllMock.mockResolvedValue({ rows: 4, skipped: 0 });
  buildIndexForDayMock.mockResolvedValue(null);
});

describe('MarketInsights.tick', () => {
  it('posts one card per tick and records it', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([
      queued('1', 1, 0.9),
      queued('2', 2, 0.8),
      queued('3', 3, 0.7),
      queued('4', 4, 0.6),
      queued('5', 5, 0.5),
    ]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).toHaveBeenCalledTimes(1);
    expect(markDeliveredMock).toHaveBeenCalledTimes(1);
    expect(markDeliveredMock).toHaveBeenCalledWith('20', ['1']);
    expect(markSentMock).toHaveBeenCalledTimes(1);
    expect(markSentMock).toHaveBeenCalledWith('10', '20');
  });

  it('posts the second card on a later due tick, not the same second', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('1', 1, 0.9), queued('2', 2, 0.8)]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).toHaveBeenCalledTimes(1);
    expect(markDeliveredMock).toHaveBeenCalledWith('20', ['1']);

    listSubscriptionsMock.mockResolvedValue([{ ...SUBSCRIPTION, lastSentAt: NOW }]);
    undeliveredMock.mockResolvedValue([queued('2', 2, 0.8)]);
    deliveryStateMock.mockResolvedValue({
      lastSentByItem: new Map([[1, NOW]]),
      postedToday: 1,
    });

    await MarketInsights.tick(
      clientWith(send, new Map([['20', { send }]])),
      new Date(NOW.getTime() + 60 * 60_000),
    );

    expect(send).toHaveBeenCalledTimes(2);
    expect(markDeliveredMock).toHaveBeenLastCalledWith('20', ['2']);
  });

  it('drops a claim the digest announced about the same day', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('1', 1, 0.9), queued('2', 2, 0.5)]);
    digestEchoesMock.mockResolvedValue([
      { itemId: 1, direction: 'down', day: new Date('2026-11-26T23:00:00Z') },
    ]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(digestEchoesMock).toHaveBeenCalledWith('10', expect.any(Array));
    expect(send).toHaveBeenCalledTimes(1);
    expect(markDeliveredMock).toHaveBeenCalledWith('20', ['2']);
  });

  it('posts nothing when every claim of the day was a digest echo', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('1', 1)]);
    digestEchoesMock.mockResolvedValue([
      { itemId: 1, direction: 'down', day: new Date('2026-11-26T23:00:00Z') },
    ]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).not.toHaveBeenCalled();
    expect(markSentMock).not.toHaveBeenCalled();
  });

  it('posts the card without a notification and names the item and its day', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('1', 1)]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    const payload = sentPayload(send);
    expect(payload.flags).toBe(4096);
    expect(payload.embeds[0].toJSON().title).toBe('Item 1 — 26 Nov');
    expect(payload.embeds[0].toJSON().description).toContain('**Lowest trade average in 29 days**');
  });

  it('posts nothing on a second tick of the same day', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('1', 1), queued('2', 2), queued('3', 3)]);
    deliveryStateMock.mockResolvedValue({ lastSentByItem: new Map(), postedToday: 2 });

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).not.toHaveBeenCalled();
    expect(markDeliveredMock).not.toHaveBeenCalled();
    expect(markSentMock).not.toHaveBeenCalled();
  });

  it('leaves an item alone while it is still fresh', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('1', 1, 0.9), queued('2', 2, 0.5)]);
    deliveryStateMock.mockResolvedValue({
      lastSentByItem: new Map([[1, new Date(NOW.getTime() - 3_600_000)]]),
      postedToday: 0,
    });

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).toHaveBeenCalledTimes(1);
    expect(markDeliveredMock).toHaveBeenCalledWith('20', ['2']);
  });

  it('keeps the channel and delivers nothing when the post is refused', async () => {
    const send = vi.fn().mockRejectedValue(new Error('Missing Permissions'));
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('1', 1)]);

    await expect(
      MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW),
    ).resolves.toBeUndefined();

    expect(markDeliveredMock).not.toHaveBeenCalled();
    expect(markSentMock).not.toHaveBeenCalled();
    expect(removeChannelMock).not.toHaveBeenCalled();
  });

  it('keeps the row of a channel the bot may no longer post in', async () => {
    canPostMock.mockReturnValue(false);
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(removeChannelMock).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(markDeliveredMock).not.toHaveBeenCalled();
  });

  it('drops the row of a channel that is gone', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);

    await MarketInsights.tick(clientWith(send), NOW);

    expect(removeChannelMock).toHaveBeenCalledWith('10', '20');
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps the row when the member cache is not filled yet', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]]), null), NOW);

    expect(removeChannelMock).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('does nothing at all without a subscribed channel', async () => {
    const send = vi.fn().mockResolvedValue(undefined);

    await expect(MarketInsights.tick(clientWith(send), NOW)).resolves.toBeUndefined();

    expect(buildAllMock).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(produceMock).not.toHaveBeenCalled();
  });

  it('builds the features of the last completed day when they are missing', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    hasFeatureDayMock.mockResolvedValue(false);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('1', 1)]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(buildAllMock).toHaveBeenCalledWith(AS_OF);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('posts nothing when the features of the day cannot be built', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    hasFeatureDayMock.mockResolvedValue(false);
    buildAllMock.mockRejectedValue(new Error('db down'));
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);

    await expect(
      MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW),
    ).resolves.toBeUndefined();

    expect(send).not.toHaveBeenCalled();
    expect(produceMock).not.toHaveBeenCalled();
  });

  it('waits for the rate cap', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([
      { ...SUBSCRIPTION, lastSentAt: new Date(NOW.getTime() - 60_000) },
    ]);
    undeliveredMock.mockResolvedValue([queued('1', 1)]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).not.toHaveBeenCalled();
  });

  it('reports a failing phase as a failed job instead of swallowing it', async () => {
    resetWindow();
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    produceMock.mockRejectedValue(new Error('db down'));

    await expect(MarketInsights.tick(clientWith(vi.fn()), NOW)).resolves.toBeUndefined();

    expect(summarize().counters['job.insight.failed']).toBe(1);
    expect(summarize().counters['job.insight.ok']).toBeUndefined();
  });

  it('starts one immediate pass and stops cleanly', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('1', 1)]);

    await MarketInsights.start(clientWith(send, new Map([['20', { send }]])), 3_600_000);
    await vi.waitFor(() => expect(send).toHaveBeenCalled(), { timeout: 1_000 });
    await MarketInsights.stop();

    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('MarketInsights retention', () => {
  it('expires insight rows even when no guild subscribes any more', async () => {
    listSubscriptionsMock.mockResolvedValue([]);

    await MarketInsights.tick(clientWith(vi.fn()), NOW);

    expect(expireMock).toHaveBeenCalledTimes(1);
    expect(produceMock).not.toHaveBeenCalled();
  });
});

describe('MarketInsights.tick hot tier', () => {
  it('posts the strongest hot claim silently and never stamps the daily cadence', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredHotMock.mockResolvedValue([hotQueued('h1', 7, 0.9), hotQueued('h2', 8, 0.5)]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).toHaveBeenCalledTimes(1);
    const payload = sentPayload(send);
    expect(payload.flags).toBe(MessageFlags.SuppressNotifications);
    expect(payload.embeds[0].toJSON().title).toBe('Item 7 — 07:42 UTC');
    expect(markDeliveredMock).toHaveBeenCalledWith('20', ['h1']);
    expect(markSentMock).not.toHaveBeenCalled();
  });

  it('posts hot even while the daily rate cap has not elapsed', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([{ ...SUBSCRIPTION, lastSentAt: NOW }]);
    undeliveredHotMock.mockResolvedValue([hotQueued('h1', 7)]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).toHaveBeenCalledTimes(1);
    expect(sentPayload(send).embeds[0].toJSON().title).toContain('07:42 UTC');
  });

  it('holds hot claims back once the daily backstop is spent', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    deliveryStateMock.mockResolvedValue({
      lastSentByItem: new Map(),
      postedToday: 0,
      hotPostedToday: 12,
    });
    undeliveredHotMock.mockResolvedValue([hotQueued('h1', 7)]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).not.toHaveBeenCalled();
  });

  it('isolates a hot render failure so later channels still post', async () => {
    const sendBad = vi.fn().mockResolvedValue(undefined);
    const sendGood = vi.fn().mockResolvedValue(undefined);
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION, { ...SUBSCRIPTION, channelId: '30' }]);
    const bad = hotQueued('h1', 7);
    undeliveredHotMock.mockImplementation(async (channelId: string) =>
      channelId === '20'
        ? [
            {
              ...bad,
              subject: { ...bad.subject, foundAt: '2026-12-12T07:42:00.000Z' as unknown as Date },
            },
          ]
        : [hotQueued('h2', 8)],
    );

    await MarketInsights.tick(
      clientWith(
        sendBad,
        new Map([
          ['20', { send: sendBad }],
          ['30', { send: sendGood }],
        ]),
      ),
      NOW,
    );

    expect(sendBad).not.toHaveBeenCalled();
    expect(sendGood).toHaveBeenCalledTimes(1);
    expect(markDeliveredMock).toHaveBeenCalledWith('30', ['h2']);
    expect(markDeliveredMock).not.toHaveBeenCalledWith('20', ['h1']);
  });

  it('posts hot claims even when the daily features cannot be built', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    hasFeatureDayMock.mockResolvedValue(false);
    buildAllMock.mockRejectedValue(new Error('db down'));
    listSubscriptionsMock.mockResolvedValue([SUBSCRIPTION]);
    undeliveredMock.mockResolvedValue([queued('d1', 3, 0.9)]);
    undeliveredHotMock.mockResolvedValue([hotQueued('h1', 7)]);

    await MarketInsights.tick(clientWith(send, new Map([['20', { send }]])), NOW);

    expect(send).toHaveBeenCalledTimes(1);
    expect(sentPayload(send).flags).toBe(MessageFlags.SuppressNotifications);
    expect(produceMock).not.toHaveBeenCalled();
    expect(markSentMock).not.toHaveBeenCalled();
    expect(markDeliveredMock).toHaveBeenCalledWith('20', ['h1']);
  });
});
