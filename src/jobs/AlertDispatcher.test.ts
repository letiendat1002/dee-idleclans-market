import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ChannelType, Routes, type APIEmbed, type MessageCreateOptions } from 'discord.js';

const {
  queryMock,
  logger,
  itemsMock,
  dmStoreMock,
  deliveryStoreMock,
  recordCount,
  recordDuration,
  hasConsent,
  withAlertConsent,
} = vi.hoisted(() => ({
  queryMock: vi.fn(),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  itemsMock: vi.fn(),
  dmStoreMock: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
  recordCount: vi.fn(),
  recordDuration: vi.fn(),
  hasConsent: vi.fn(),
  withAlertConsent: vi.fn(),
  deliveryStoreMock: {
    claim: vi.fn(),
    wasSent: vi.fn(),
    markSent: vi.fn(),
    releaseClaim: vi.fn(),
    clearMany: vi.fn(),
  },
}));

vi.mock('../db/pool.js', () => ({
  query: queryMock,
  pool: { connect: vi.fn() },
}));

vi.mock('../utils/logger.js', () => ({
  createLogger: () => logger,
}));

vi.mock('../utils/metrics.js', () => ({
  recordCount,
  recordDuration,
}));

vi.mock('../services/ItemCatalogue.js', () => ({
  ItemCatalogue: { getByIds: itemsMock },
}));

vi.mock('../services/DmChannelStore.js', () => ({
  DmChannelStore: dmStoreMock,
}));

vi.mock('../services/AlertDeliveryStore.js', () => ({
  AlertDeliveryStore: deliveryStoreMock,
}));
vi.mock('../services/PrivacyService.js', () => ({
  PrivacyService: { hasConsent, withAlertConsent },
}));

// The trade averages are context: these tests model a game that published none.
vi.mock('../services/IdleClansApi.js', () => ({
  getPriceAveragesCached: vi.fn(async () => null),
  getPriceAveragesCachedOnly: vi.fn(async () => null),
}));

import { AlertDispatcher, type AlertClient } from './AlertDispatcher.js';
import { getPriceAveragesCachedOnly } from '../services/IdleClansApi.js';
import { formatMoney, ICONS } from '../ui/theme.js';

/** One row of the `watchlists` table, as Postgres returns it. */
interface WatchFixture {
  id?: number;
  itemId: number;
  direction: 'below' | 'above';
  threshold: number;
  armed: boolean;
  delivered?: boolean;
}

/** One row of the newest snapshot per item. */
interface QuoteFixture {
  itemId: number;
  ask: number | null;
  askVolume?: number | null;
}

/** One point of the 24h ask history. */
interface HistoryFixture {
  item_id: number;
  ask: number;
}

/** The UPDATE statements the dispatcher issued, in order. */
let updates: Array<{ sql: string; params: unknown[] }> = [];

/** Turn a fixture into the row WatchlistService reads back. */
function watch(fixture: WatchFixture): Record<string, unknown> {
  return {
    id: fixture.id ?? 1,
    discord_user_id: '111111111111111111',
    guild_id: null,
    item_id: fixture.itemId,
    direction: fixture.direction,
    threshold: fixture.threshold,
    armed: fixture.armed,
    delivered: fixture.delivered ?? true,
    last_fired_at: null,
    created_at: new Date('2026-01-01T00:00:00Z'),
  };
}

/** Route the queries the dispatcher and its readers make to the fixture. */
function install(scenario: {
  rows: Record<string, unknown>[];
  quotes: QuoteFixture[];
  history?: HistoryFixture[];
  snapshotAt?: Date | null;
  historyError?: Error;
  quotesError?: Error;
  snapshotError?: Error;
  rowsError?: Error;
  updateError?: Error;
}): void {
  updates = [];
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.startsWith('UPDATE watchlists')) {
      updates.push({ sql, params: params ?? [] });
      if (scenario.updateError) throw scenario.updateError;
      return { rowCount: 1 };
    }
    if (/MAX\(captured_at\)/.test(sql)) {
      if (scenario.snapshotError) throw scenario.snapshotError;
      return {
        rows: [
          { captured_at: scenario.snapshotAt === undefined ? new Date() : scenario.snapshotAt },
        ],
      };
    }
    if (/FROM watchlists ORDER BY id/.test(sql)) {
      if (scenario.rowsError) throw scenario.rowsError;
      return { rows: scenario.rows };
    }
    if (/unnest\(\$1::int\[\]\)/.test(sql)) {
      if (scenario.quotesError) throw scenario.quotesError;
      return {
        rows: scenario.quotes.map((quote) => ({
          item_id: quote.itemId,
          ask: quote.ask,
          bid: null,
          ask_volume: quote.askVolume ?? null,
          bid_volume: null,
        })),
      };
    }
    if (/GROUP BY item_id/.test(sql)) {
      if (scenario.historyError) throw scenario.historyError;
      const byItem = new Map<number, number[]>();
      for (const point of scenario.history ?? []) {
        if (point.ask <= 0) continue;
        const prices = byItem.get(point.item_id);
        if (prices) prices.push(point.ask);
        else byItem.set(point.item_id, [point.ask]);
      }
      return {
        rows: [...byItem].map(([item_id, prices]) => ({
          item_id,
          count: prices.length,
          sum: prices.reduce((sum, price) => sum + price, 0),
          lo: Math.min(...prices),
          hi: Math.max(...prices),
        })),
      };
    }
    throw new Error(`unexpected SQL: ${sql}`);
  });
}

/** A fake Discord client and the spies behind it. */
function fakeClient(): {
  client: AlertClient;
  createDM: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
} {
  const send = vi.fn<(payload: MessageCreateOptions) => Promise<void>>();
  send.mockResolvedValue(undefined);
  const createDM = vi.fn<(userId: string) => Promise<{ send: typeof send }>>();
  createDM.mockResolvedValue({ send });

  return { client: { users: { createDM } }, createDM, send };
}

/** The JSON of the first embed of a DM payload. */
function sentEmbed(payload: MessageCreateOptions | undefined): APIEmbed {
  const first = payload?.embeds?.[0];
  if (!first) throw new Error('no embed was sent');
  if ('toJSON' in first) return first.toJSON();
  return first;
}

/** The 24h ask-history reads the dispatcher issued, with the ids and window of each. */
function historyCalls(): Array<{ ids: number[]; since: Date }> {
  const calls = queryMock.mock.calls.filter(([sql]) => /GROUP BY item_id/.test(String(sql)));

  return calls.map((call) => {
    const params = (call[1] ?? []) as unknown[];
    return { ids: params[0] as number[], since: params[1] as Date };
  });
}

beforeEach(() => {
  itemsMock.mockReset();
  itemsMock.mockResolvedValue(new Map([[46, { name: 'Titanium bar' }]]));
  dmStoreMock.get.mockReset();
  dmStoreMock.set.mockReset();
  dmStoreMock.remove.mockReset();
  dmStoreMock.get.mockResolvedValue(null);
  dmStoreMock.set.mockResolvedValue(undefined);
  withAlertConsent.mockReset();
  withAlertConsent.mockImplementation(async (_userId: string, delivery: () => Promise<void>) => {
    await delivery();
    return true;
  });
  dmStoreMock.remove.mockResolvedValue(undefined);
  vi.mocked(getPriceAveragesCachedOnly).mockClear();
  deliveryStoreMock.claim.mockReset();
  deliveryStoreMock.wasSent.mockReset();
  deliveryStoreMock.markSent.mockReset();
  deliveryStoreMock.releaseClaim.mockReset();
  deliveryStoreMock.clearMany.mockReset();
  deliveryStoreMock.claim.mockResolvedValue(true);
  deliveryStoreMock.wasSent.mockResolvedValue(false);
  deliveryStoreMock.markSent.mockResolvedValue(undefined);
  deliveryStoreMock.releaseClaim.mockResolvedValue(undefined);
  deliveryStoreMock.clearMany.mockResolvedValue(undefined);
  recordCount.mockReset();
  recordDuration.mockReset();
  hasConsent.mockReset();
  hasConsent.mockResolvedValue(true);
});

describe('AlertDispatcher.run', () => {
  it('fires once, disarms the row and records the delivery', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199, askVolume: 9_243 }],
      history: [
        { item_id: 46, ask: 3_322 },
        { item_id: 46, ask: 3_400 },
      ],
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 1, dmBlocked: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toMatch(/armed = FALSE, last_fired_at = \$2, delivered = \$3/);
    expect(updates[0].params[1]).toBeInstanceOf(Date);
    expect(updates[0].params[2]).toBe(true);
  });

  it('skips a legacy alert without current consent and clears its cached DM channel', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    hasConsent.mockResolvedValue(false);
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
    expect(dmStoreMock.remove).toHaveBeenCalledWith('111111111111111111');
  });

  it('does not open or send when consent is withdrawn before delivery', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    withAlertConsent.mockResolvedValue(false);
    const send = vi.fn(async () => undefined);
    const createDM = vi.fn(async () => ({ id: 'dm-new', send }));
    const client: AlertClient = { users: { createDM } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(createDM).not.toHaveBeenCalled();
    expect(dmStoreMock.set).not.toHaveBeenCalled();
    expect(dmStoreMock.remove).toHaveBeenCalledWith('111111111111111111');
    expect(deliveryStoreMock.releaseClaim).toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it('reuses a stored DM channel without opening a new one', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    dmStoreMock.get.mockResolvedValue('dm-123');
    const send = vi.fn(async () => undefined);
    const fetch = vi.fn(async () => ({ type: ChannelType.DM, send }));
    const createDM = vi.fn();
    const client: AlertClient = { users: { createDM }, channels: { fetch } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result.fired).toBe(1);
    expect(fetch).toHaveBeenCalledWith('dm-123');
    expect(createDM).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends a cached DM through REST without fetching or opening it again', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    dmStoreMock.get.mockResolvedValue('dm-123');
    const post = vi.fn(async () => undefined);
    const createDM = vi.fn();
    const client: AlertClient = { users: { createDM }, rest: { post } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result.fired).toBe(1);
    expect(post).toHaveBeenCalledWith(Routes.channelMessages('dm-123'), {
      body: expect.objectContaining({ embeds: expect.any(Array) }),
    });
    expect(createDM).not.toHaveBeenCalled();
  });

  it('falls back to a new DM when a cached REST channel is gone', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    dmStoreMock.get.mockResolvedValue('stale');
    const post = vi.fn(async () => {
      throw Object.assign(new Error('Unknown Channel'), { code: 10003 });
    });
    const send = vi.fn(async () => undefined);
    const createDM = vi.fn(async () => ({ id: 'dm-new', send }));
    const client: AlertClient = { users: { createDM }, rest: { post } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result.fired).toBe(1);
    expect(dmStoreMock.remove).toHaveBeenCalledWith('111111111111111111');
    expect(createDM).toHaveBeenCalledTimes(1);
    expect(dmStoreMock.set).toHaveBeenCalledWith('111111111111111111', 'dm-new');
  });

  it('reopens a stale stored DM channel and stores the replacement', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    dmStoreMock.get.mockResolvedValue('stale');
    const send = vi.fn(async () => undefined);
    const fetch = vi.fn(async () => {
      throw Object.assign(new Error('Unknown Channel'), { status: 404, code: 10003 });
    });
    const createDM = vi.fn(async () => ({ id: 'dm-new', send }));
    const client: AlertClient = { users: { createDM }, channels: { fetch } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result.fired).toBe(1);
    expect(dmStoreMock.remove).toHaveBeenCalledWith('111111111111111111');
    expect(createDM).toHaveBeenCalledTimes(1);
    expect(dmStoreMock.set).toHaveBeenCalledWith('111111111111111111', 'dm-new');
  });

  it('keeps the stored DM id when fetching it fails transiently', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    dmStoreMock.get.mockResolvedValue('dm-123');
    const send = vi.fn(async () => undefined);
    const fetch = vi.fn(async () => {
      throw Object.assign(new Error('Discord server error'), { status: 500 });
    });
    const createDM = vi.fn(async () => ({ id: 'dm-new', send }));
    const client: AlertClient = { users: { createDM }, channels: { fetch } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result.fired).toBe(1);
    expect(dmStoreMock.remove).not.toHaveBeenCalled();
    expect(createDM).toHaveBeenCalledTimes(1);
  });

  it('does not post into a cached guild channel', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    dmStoreMock.get.mockResolvedValue('guild-channel');
    const send = vi.fn(async () => undefined);
    const fetch = vi.fn(async () => ({ type: ChannelType.GuildText, send }));
    const createDM = vi.fn(async () => ({ id: 'dm-new', send }));
    const client: AlertClient = { users: { createDM }, channels: { fetch } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result.fired).toBe(1);
    expect(fetch).toHaveBeenCalledWith('guild-channel');
    expect(createDM).toHaveBeenCalledTimes(1);
    expect(dmStoreMock.set).toHaveBeenCalledWith('111111111111111111', 'dm-new');
  });

  it('reads the watched items, not every quoted item', async () => {
    install({
      rows: [
        watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
        watch({ itemId: 46, direction: 'above', threshold: 4_000, armed: true }),
        watch({ itemId: 12, direction: 'below', threshold: 90, armed: true }),
      ],
      quotes: [
        { itemId: 46, ask: 3_300 },
        { itemId: 12, ask: 95 },
      ],
    });
    const { client } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    const call = queryMock.mock.calls.find(([sql]) => String(sql).includes('unnest($1::int[])'));
    expect(call).toBeDefined();
    expect(call?.[1]).toEqual([[46, 12]]);
  });

  it('keeps one tick at three reads from 2 to 10,000 non-firing watches', async () => {
    for (const size of [2, 100, 1_000, 10_000]) {
      install({
        rows: Array.from({ length: size }, (_, i) =>
          watch({
            id: i + 1,
            itemId: 46,
            direction: 'below',
            threshold: 3_200,
            armed: true,
          }),
        ),
        quotes: [{ itemId: 46, ask: 3_300 }],
      });
      const { client, send } = fakeClient();

      const result = await AlertDispatcher.run(client, { pacingMs: 0 });

      expect(result.evaluated).toBe(size);
      expect(result.fired).toBe(0);
      expect(queryMock.mock.calls).toHaveLength(3);
      expect(send).not.toHaveBeenCalled();
      expect(updates).toHaveLength(0);
    }
  });

  it('fires 2,500 of 10,000 crossings in one tick and leaves the rest armed', async () => {
    const size = 10_000;
    install({
      rows: Array.from({ length: size }, (_, i) =>
        watch({
          id: i + 1,
          itemId: 46,
          direction: 'below',
          threshold: 3_200,
          armed: true,
        }),
      ),
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0, maxDms: 2_500 });

    expect(result).toEqual({ evaluated: size, fired: 2_500, dmBlocked: 0 });
    expect(send).toHaveBeenCalledTimes(2_500);
    expect(updates).toHaveLength(2_500);
  });

  it('does not fire again while the price stays below the threshold', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: false })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it('re-arms when the price returns above the threshold, and sends nothing', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: false })],
      quotes: [{ itemId: 46, ask: 3_300 }],
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toMatch(/armed = TRUE/);
    expect(deliveryStoreMock.clearMany).toHaveBeenCalledWith([1]);
  });

  it('never fires a below alert while the price is above the threshold', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_300 }],
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result.fired).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it('fires an above alert only on an upward crossing', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'above', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_300 }],
    });
    const up = fakeClient();
    expect((await AlertDispatcher.run(up.client, { pacingMs: 0 })).fired).toBe(1);

    install({
      rows: [watch({ itemId: 46, direction: 'above', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_100 }],
    });
    const down = fakeClient();
    expect((await AlertDispatcher.run(down.client, { pacingMs: 0 })).fired).toBe(0);
    expect(down.send).not.toHaveBeenCalled();
  });

  it('uses a strict comparison, so a threshold equal to the current ask does not fire', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_200 }],
    });
    const armed = fakeClient();
    expect((await AlertDispatcher.run(armed.client, { pacingMs: 0 })).fired).toBe(0);
    expect(armed.send).not.toHaveBeenCalled();

    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: false })],
      quotes: [{ itemId: 46, ask: 3_200 }],
    });
    const disarmed = fakeClient();
    await AlertDispatcher.run(disarmed.client, { pacingMs: 0 });
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toMatch(/armed = TRUE/);
  });

  it('ignores a row whose item has no ask, and a zero ask, without changing state', async () => {
    install({
      rows: [watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: null }],
    });
    const missing = fakeClient();
    expect((await AlertDispatcher.run(missing.client, { pacingMs: 0 })).fired).toBe(0);

    install({
      rows: [watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 0 }],
    });
    const zero = fakeClient();
    expect((await AlertDispatcher.run(zero.client, { pacingMs: 0 })).fired).toBe(0);

    expect(updates).toHaveLength(0);
  });

  it('marks a blocked DM as undelivered and never re-arms it', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const createDM =
      vi.fn<
        (userId: string) => Promise<{ send: (payload: MessageCreateOptions) => Promise<unknown> }>
      >();
    createDM.mockRejectedValue(
      Object.assign(new Error('Cannot send messages to this user'), { code: 50007 }),
    );
    const client: AlertClient = { users: { createDM } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 1 });
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toMatch(/armed = FALSE/);
    expect(updates[0].params[2]).toBe(false);

    // The price returns, but the row never delivered: it must wait for /watch.
    install({
      rows: [
        watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: false, delivered: false }),
      ],
      quotes: [{ itemId: 46, ask: 3_300 }],
    });
    const retry = fakeClient();
    await AlertDispatcher.run(retry.client, { pacingMs: 0 });
    expect(updates).toHaveLength(0);
  });

  it('shows the item, the threshold, the current ask, the 24h average and range, and the volume', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199, askVolume: 9_243 }],
      history: [
        { item_id: 46, ask: 3_322 },
        { item_id: 46, ask: 3_400 },
      ],
    });
    const { client, send } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    const embed = sentEmbed(send.mock.calls[0][0]);
    expect(embed.title).toBe('Price Alert — Titanium bar');
    expect(embed.description?.startsWith(ICONS.down)).toBe(true);
    expect(embed.description).toContain('the sell price fell below your **3,200g** threshold');
    expect(embed.description).toContain('**3,199g** — the sell price fell below');
    expect(embed.description).toContain('avg sell price (2 snapshots) 3,361');
    expect(embed.description).toContain('range 3,322g–3,400g');
    expect(embed.description).toContain('volume 9,243');
    expect(embed.description).toContain('goes back above 3,200g');
  });

  it('caps the DMs of one run and leaves the rest armed', async () => {
    install({
      rows: [
        watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
        watch({ id: 2, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
      ],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0, maxDms: 1 });

    expect(result).toEqual({ evaluated: 2, fired: 1, dmBlocked: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(1);
  });

  it('leaves the row armed and stops the tick on a 429', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const send = vi.fn().mockRejectedValue(
      Object.assign(new Error('rate limited'), {
        status: 429,
        retryAfter: 1,
      }),
    );
    const createDM = vi.fn(async () => ({ send }));
    const client: AlertClient = { users: { createDM } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 0 });
    expect(updates).toHaveLength(0);
  });

  it('skips a row already claimed by another process', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    deliveryStoreMock.claim.mockResolvedValue(false);
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
    expect(recordCount).toHaveBeenCalledWith('discord.dm_claim_conflict');
  });

  it('finishes a delivery whose receipt survives a failed database update', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    deliveryStoreMock.wasSent.mockResolvedValue(true);
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 1, dmBlocked: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
    expect(updates[0].params[2]).toBe(true);
  });

  it('does not turn a delivered DM into a blocked row when the database update fails', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
      updateError: new Error('database down'),
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ evaluated: 1, fired: 1, dmBlocked: 0 });
    expect(deliveryStoreMock.markSent).toHaveBeenCalledWith(1);
    expect(recordDuration).toHaveBeenCalledWith('discord.dm_send_ms', expect.any(Number));
    expect(recordDuration).toHaveBeenCalledWith('discord.dm_cache_get_ms', expect.any(Number));
  });

  it('records the sent receipt before marking the row fired', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const { client } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(deliveryStoreMock.markSent).toHaveBeenCalledWith(1);
  });

  it('leaves the row armed on a transient send failure instead of blocking it', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const send = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('Discord server error'), { status: 500 }));
    const createDM = vi.fn(async () => ({ send }));
    const client: AlertClient = { users: { createDM } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 0 });
    expect(updates).toHaveLength(0);
    expect(deliveryStoreMock.releaseClaim).toHaveBeenCalledWith(1);
  });

  it('leaves the row armed on 40003 even when the response is not a 429', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const send = vi.fn().mockRejectedValue(
      Object.assign(new Error('opening direct messages too fast'), {
        status: 400,
        code: 40003,
        retry_after: 30.5,
      }),
    );
    const createDM = vi.fn(async () => ({ send }));
    const client: AlertClient = { users: { createDM } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 0 });
    expect(updates).toHaveLength(0);
  });

  it('does nothing when no alert is armed', async () => {
    install({ rows: [], quotes: [] });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 0, fired: 0, dmBlocked: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('stops at the wall-time cap and leaves the rest armed', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      install({
        rows: [
          watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
          watch({ id: 2, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
        ],
        quotes: [{ itemId: 46, ask: 3_199 }],
      });
      const send = vi.fn(async () => {
        vi.setSystemTime(new Date(Date.now() + 1_000));
      });
      const createDM = vi.fn(async () => ({ send }));
      const client: AlertClient = { users: { createDM } };

      const result = await AlertDispatcher.run(client, {
        pacingMs: 0,
        maxRunMs: 500,
      });

      expect(result).toEqual({ evaluated: 2, fired: 1, dmBlocked: 0 });
      expect(send).toHaveBeenCalledTimes(1);
      expect(updates).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('paces the second DM by the injected interval', async () => {
    vi.useFakeTimers();
    try {
      install({
        rows: [
          watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
          watch({ id: 2, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
        ],
        quotes: [{ itemId: 46, ask: 3_199 }],
      });
      const { client, send } = fakeClient();

      const run = AlertDispatcher.run(client, { pacingMs: 5_000 });
      await vi.advanceTimersByTimeAsync(0);
      expect(send).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(5_000);
      await run;
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads no 24h history when no alert fires', async () => {
    install({
      rows: [
        watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: false }),
        watch({ id: 2, itemId: 135, direction: 'below', threshold: 100, armed: false }),
      ],
      quotes: [
        { itemId: 46, ask: 3_300 },
        { itemId: 135, ask: 200 },
      ],
    });
    const { client } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(historyCalls()).toHaveLength(0);
  });

  it('reads cached averages once per distinct firing item', async () => {
    install({
      rows: [
        watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
        watch({ id: 2, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
      ],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const { client } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(getPriceAveragesCachedOnly).toHaveBeenCalledTimes(1);
    expect(getPriceAveragesCachedOnly).toHaveBeenCalledWith(46);
  });

  it('reads the 24h history of the item that fires, and of no other item', async () => {
    install({
      rows: [
        watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
        watch({ id: 2, itemId: 135, direction: 'below', threshold: 100, armed: true }),
      ],
      quotes: [
        { itemId: 46, ask: 3_199 },
        { itemId: 135, ask: 200 },
      ],
    });
    const { client } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    const calls = historyCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0].ids).toEqual([46]);
  });

  it('reads the same 24h window for every item that fires', async () => {
    install({
      rows: [
        watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
        watch({ id: 2, itemId: 135, direction: 'below', threshold: 100, armed: true }),
      ],
      quotes: [
        { itemId: 46, ask: 3_199 },
        { itemId: 135, ask: 90 },
      ],
    });
    const { client } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    const calls = historyCalls();
    expect(calls.map((call) => call.ids)).toEqual([[46, 135]]);

    // One tick stamps every DM with one instant, so every window hangs off it.
    const firedAt = updates[0].params[1] as Date;
    const window = 24 * 60 * 60 * 1000;
    for (const call of calls) {
      expect(call.since).toBeInstanceOf(Date);
      expect(call.since.getTime()).toBe(firedAt.getTime() - window);
    }
  });

  it('never reads the history of a row the per-run DM cap skipped', async () => {
    install({
      rows: [
        watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
        watch({ id: 2, itemId: 135, direction: 'below', threshold: 100, armed: true }),
      ],
      quotes: [
        { itemId: 46, ask: 3_199 },
        { itemId: 135, ask: 90 },
      ],
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0, maxDms: 1 });

    expect(result).toEqual({ evaluated: 2, fired: 1, dmBlocked: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(historyCalls().map((call) => call.ids)).toEqual([[46]]);
  });

  it('renders the same snapshot count, average and range from the fired item history', async () => {
    const series = [3_322, 0, 3_400];
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199, askVolume: 9_243 }],
      history: series.map((ask) => ({ item_id: 46, ask })),
    });
    const { client, send } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    const prices = series.filter((price) => price > 0);
    const average = prices.reduce((sum, price) => sum + price, 0) / prices.length;
    const embed = sentEmbed(send.mock.calls[0][0]);
    expect(embed.description).toContain(
      `avg sell price (${prices.length} snapshots) ${formatMoney(average)}`,
    );
    expect(embed.description).toContain(
      `range ${formatMoney(Math.min(...prices))}–${formatMoney(Math.max(...prices))}`,
    );
  });

  it("re-arms an 'above' alert when the ask falls back to the threshold", async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'above', threshold: 3_200, armed: false })],
      quotes: [{ itemId: 46, ask: 3_100 }],
    });
    const { client, send } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toMatch(/armed = TRUE/);
  });

  it('counts a failed DM attempt against the per-run cap', async () => {
    install({
      rows: [
        watch({ id: 1, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
        watch({ id: 2, itemId: 46, direction: 'below', threshold: 3_200, armed: true }),
      ],
      quotes: [{ itemId: 46, ask: 3_199 }],
    });
    const createDM = vi.fn<(userId: string) => Promise<never>>();
    createDM.mockRejectedValue(
      Object.assign(new Error('Cannot send messages to this user'), { code: 50007 }),
    );
    const client: AlertClient = { users: { createDM } };

    const result = await AlertDispatcher.run(client, { pacingMs: 0, maxDms: 1 });

    expect(result).toEqual({ evaluated: 2, fired: 0, dmBlocked: 1 });
    expect(createDM).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(1);
    expect(updates[0].params[2]).toBe(false);
  });

  it('does not fire on a stale snapshot', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
      snapshotAt: new Date(Date.now() - 11 * 60_000),
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result).toEqual({ evaluated: 1, fired: 0, dmBlocked: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it('does not fire when no snapshot exists at all', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199 }],
      snapshotAt: null,
    });
    const { client, send } = fakeClient();

    const result = await AlertDispatcher.run(client, { pacingMs: 0 });

    expect(result.fired).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('renders an above alert without history or volume', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'above', threshold: 3_000, armed: true })],
      quotes: [{ itemId: 46, ask: 3_100, askVolume: null }],
    });
    const { client, send } = fakeClient();

    await AlertDispatcher.run(client, { pacingMs: 0 });

    const embed = sentEmbed(send.mock.calls[0][0]);
    expect(embed.description?.startsWith(ICONS.up)).toBe(true);
    expect(embed.description).toContain('the sell price rose above your **3,000g** threshold');
    expect(embed.description).toContain('no sell price history yet');
    expect(embed.description).toContain('goes back below 3,000g');
  });

  it('leaves the row armed and sends nothing when the 24h history read times out', async () => {
    install({
      rows: [watch({ itemId: 46, direction: 'below', threshold: 3_200, armed: true })],
      quotes: [{ itemId: 46, ask: 3_199, askVolume: 9_243 }],
      historyError: new Error('canceling statement due to statement timeout'),
    });
    const { client, send } = fakeClient();

    await expect(AlertDispatcher.run(client, { pacingMs: 0 })).rejects.toThrow('statement timeout');

    expect(send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });
});
