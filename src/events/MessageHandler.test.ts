import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { MessageCreateOptions } from 'discord.js';

const { logger, latestQuote, latestQuoteAt, recentlySeenItemIds } = vi.hoisted(() => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  latestQuote: vi.fn(),
  latestQuoteAt: vi.fn(),
  recentlySeenItemIds: vi.fn(),
}));

vi.mock('../utils/logger.js', () => ({
  createLogger: () => logger,
}));

vi.mock('../services/SnapshotStore.js', () => ({
  SnapshotStore: { latestQuote, latestQuoteAt, recentlySeenItemIds },
}));

import {
  buildShowcaseEmbed,
  buildShowcaseRow,
  MessageHandler,
  type MentionClient,
  type MentionSource,
} from './MessageHandler.js';

interface ShowcaseEmbed {
  description?: string;
  footer?: { text?: string };
}

/** The bot account the handler compares mentions against. */
const BOT_USER = { id: 'bot-1' };

/** The fake client: only the bot user matters to the handler. */
const CLIENT: MentionClient = { user: BOT_USER };

/** The options of a fake message. */
interface MessageOptions {
  authorId?: string;
  bot?: boolean;
  guildId?: string | null;
  mentionedIds?: string[];
}

/** A fake message, with its reply spy. */
function fakeMessage(options: MessageOptions = {}): {
  message: MentionSource;
  reply: ReturnType<typeof vi.fn>;
} {
  const mentionIds = options.mentionedIds ?? [BOT_USER.id];
  const reply = vi.fn<(payload: MessageCreateOptions) => Promise<unknown>>();
  reply.mockResolvedValue(undefined);

  return {
    reply,
    message: {
      author: { id: options.authorId ?? 'user-1', bot: options.bot ?? false },
      guildId: options.guildId === undefined ? 'guild-1' : options.guildId,
      mentions: { users: { has: (id) => mentionIds.includes(id) } },
      reply: (payload) => reply(payload),
    },
  };
}

/** The embed of the last showcase reply. */
function lastShowcaseEmbed(reply: ReturnType<typeof fakeMessage>['reply']): ShowcaseEmbed {
  const payload = reply.mock.calls.at(-1)?.[0] as MessageCreateOptions | undefined;
  const embed = payload?.embeds?.[0] as unknown as { toJSON(): ShowcaseEmbed } | undefined;
  if (!embed) throw new Error('no embed in the showcase reply');
  return embed.toJSON();
}

describe('MessageHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DISCORD_CLIENT_ID = '1234567890';
    latestQuote.mockResolvedValue({
      itemId: 275,
      ask: 117,
      bid: 108,
      askVolume: 93615,
      bidVolume: 65776,
    });
    latestQuoteAt.mockResolvedValue(new Date(Date.UTC(2026, 11, 18, 3, 47)));
    recentlySeenItemIds.mockResolvedValue(new Set([275]));
  });

  it('replies publicly to a mention of the bot', async () => {
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage();

    await handler.handleMessage(message);

    expect(reply).toHaveBeenCalledTimes(1);
    const payload = reply.mock.calls[0][0];
    expect(payload.flags).toBeUndefined();
  });

  it('stays silent when the bot is not mentioned', async () => {
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage({ mentionedIds: [] });

    await handler.handleMessage(message);

    expect(reply).not.toHaveBeenCalled();
  });

  it('stays silent when the message mentions someone else but not the bot', async () => {
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage({ mentionedIds: ['someone-else'] });

    await handler.handleMessage(message);

    expect(reply).not.toHaveBeenCalled();
  });

  it('ignores its own messages and every other bot', async () => {
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage({ bot: true });

    await handler.handleMessage(message);

    expect(reply).not.toHaveBeenCalled();
  });

  it('ignores a direct message, where the showcase has no audience', async () => {
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage({ guildId: null });

    await handler.handleMessage(message);

    expect(reply).not.toHaveBeenCalled();
  });

  it('replies once per user per ten seconds, and again after that', async () => {
    vi.useFakeTimers();
    try {
      const handler = new MessageHandler(CLIENT);
      const { message, reply } = fakeMessage();

      await handler.handleMessage(message);
      await handler.handleMessage(message);
      expect(reply).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(
        'showcase skipped: still cooling down',
        expect.objectContaining({ sinceMs: 0 }),
      );

      // 9.999 s is still inside the window: the boundary is not approximate.
      vi.advanceTimersByTime(9_999);
      await handler.handleMessage(message);
      expect(reply).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1);
      await handler.handleMessage(message);
      expect(reply).toHaveBeenCalledTimes(2);

      // The 2026-11-25 report: a second mention 20 s later answered nothing.
      vi.advanceTimersByTime(20_000);
      await handler.handleMessage(message);
      expect(reply).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps its own cooldown per user', async () => {
    vi.useFakeTimers();
    try {
      const handler = new MessageHandler(CLIENT);
      const first = fakeMessage({ authorId: 'user-1' });
      const second = fakeMessage({ authorId: 'user-2' });

      await handler.handleMessage(first.message);
      await handler.handleMessage(second.message);

      expect(first.reply).toHaveBeenCalledTimes(1);
      expect(second.reply).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not consume the cooldown when the reply fails', async () => {
    vi.useFakeTimers();
    try {
      const handler = new MessageHandler(CLIENT);
      const { message, reply } = fakeMessage();
      reply.mockRejectedValueOnce(new Error('Missing Access'));

      await handler.handleMessage(message); // fails, so no cooldown is set
      await handler.handleMessage(message); // succeeds and sets the cooldown
      await handler.handleMessage(message); // blocked by the successful reply

      expect(reply).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the current Cursed flax quote from the newest snapshot', async () => {
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage();

    await handler.handleMessage(message);

    const embed = lastShowcaseEmbed(reply);
    expect(latestQuote).toHaveBeenCalledWith(275);
    expect(latestQuoteAt).toHaveBeenCalledWith(275);
    expect(embed.description).toContain('**Sample · Cursed flax**');
    expect(embed.description).toContain('Sell price **117g** · 93,615 units');
    expect(embed.description).toContain('Buy order **108g** · 65,776 units');
    expect(embed.footer?.text).toBe('Sell prices · snapshot 03:47 UTC');
  });

  it.each([
    ['the quote is missing', null, new Date(Date.UTC(2026, 11, 18, 3, 47)), new Set([275])],
    ['the capture time is missing', { itemId: 275, ask: 117 }, null, new Set([275])],
    [
      'the item missed the last two polls',
      { itemId: 275, ask: 117 },
      new Date(Date.UTC(2026, 11, 18, 3, 47)),
      new Set<number>(),
    ],
  ])('leaves out the sample when %s', async (_case, quote, capturedAt, seen) => {
    latestQuote.mockResolvedValue(quote);
    latestQuoteAt.mockResolvedValue(capturedAt);
    recentlySeenItemIds.mockResolvedValue(seen);
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage();

    await handler.handleMessage(message);

    const embed = lastShowcaseEmbed(reply);
    expect(embed.description).not.toContain('**Sample · Cursed flax**');
    expect(embed.description).not.toContain('117g');
    expect(embed.footer).toBeUndefined();
  });

  it('prints only the side that has an order', async () => {
    latestQuote.mockResolvedValue({
      itemId: 275,
      ask: 0,
      askVolume: 0,
      bid: 108,
      bidVolume: 65776,
    });
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage();

    await handler.handleMessage(message);

    const embed = lastShowcaseEmbed(reply);
    expect(embed.description).toContain('**Sample · Cursed flax**');
    expect(embed.description).not.toContain('Sell price');
    expect(embed.description).toContain('Buy order **108g** · 65,776 units');
    expect(embed.footer?.text).toBe('Sell prices · snapshot 03:47 UTC');
  });

  it('leaves out the sample when neither side has an order', async () => {
    latestQuote.mockResolvedValue({
      itemId: 275,
      ask: 0,
      askVolume: 0,
      bid: 0,
      bidVolume: 0,
    });
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage();

    await handler.handleMessage(message);

    const embed = lastShowcaseEmbed(reply);
    expect(embed.description).not.toContain('**Sample · Cursed flax**');
    expect(embed.footer).toBeUndefined();
  });

  it('still posts the static showcase when the sample read fails', async () => {
    latestQuote.mockRejectedValue(new Error('connection lost'));
    const handler = new MessageHandler(CLIENT);
    const { message, reply } = fakeMessage();

    await handler.handleMessage(message);

    const embed = lastShowcaseEmbed(reply);
    expect(embed.description).toContain('**What it answers**');
    expect(embed.description).not.toContain('**Sample · Cursed flax**');
    expect(embed.footer).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      'showcase sample unavailable',
      expect.objectContaining({ error: 'connection lost' }),
    );
  });
});

describe('showcase content', () => {
  it('carries the title, both capability lines and the closing line', () => {
    const embed = buildShowcaseEmbed().toJSON();

    expect(embed.title).toBe('Idle Clans market intel');
    expect(embed.author?.name).toBe('Dee IdleClans Market');
    expect(embed.description).not.toContain('/buy-or-craft');
    expect(embed.description).toContain('`/price`');
    expect(embed.description).toContain('`/watch`');
    expect(embed.description).toContain('`/digest`');
    expect(embed.description).toContain('notable moves in your channel');
    expect(embed.description).toContain(
      'Server admins can run `/digest add` to choose where the digest posts.',
    );
    expect(embed.description).toContain(
      'Live price and alert answers come from the same 2-minute snapshot',
    );
    expect(embed.description).toContain('each answer names the snapshot it used');
    expect(embed.description).not.toContain('same minute');
  });

  it('links the invite with the five permissions the bot uses', () => {
    const buttons = buildShowcaseRow().toJSON().components;

    const labels = buttons.map((button) => ('label' in button ? button.label : null));
    expect(labels).toEqual([
      'Add to server',
      'Community server',
      'Source on GitHub',
      'Vote on Top.gg',
    ]);
    const urls = buttons.map((button) => ('url' in button ? button.url : null));
    expect(urls[0]).toContain('client_id=1234567890');
    expect(urls[0]).toContain('scope=bot+applications.commands');
    expect(urls[0]).toContain('permissions=2147535872');
    expect(urls[1]).toBe('https://discord.gg/cx4qgupseq');
    expect(urls[2]).toBe('https://github.com/letiendat1002/dee-idleclans-market');
    expect(urls[3]).toBe('https://top.gg/bot/1569644838012325968/vote');
  });
});
