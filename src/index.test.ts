import { describe, it, expect, vi } from 'vitest';

const { handlers, trades, logger } = vi.hoisted(() => {
  process.env.DISCORD_TOKEN = 'test-token';
  process.env.DISCORD_CLIENT_ID = 'test-client';
  return {
    handlers: new Map<string, (...args: unknown[]) => unknown>(),
    trades: {
      builder: { toJSON: () => ({ name: 'trades' }) },
      handle: vi.fn(),
      handleRangeMenu: vi.fn(),
      handleShareButton: vi.fn(),
    },
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };
});

vi.mock('discord.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('discord.js')>();
  class FakeClient {
    user = null;
    ws = { status: 0, ping: 0 };
    application = null;
    channels = { fetch: vi.fn() };
    guilds = { cache: new Map() };
    on(event: string, listener: (...args: unknown[]) => unknown): this {
      handlers.set(event, listener);
      return this;
    }
    once(event: string, listener: (...args: unknown[]) => unknown): this {
      handlers.set(event, listener);
      return this;
    }
    isReady(): boolean {
      return true;
    }
    uptime = 0;
    login = vi.fn();
    destroy = vi.fn();
  }
  return { ...actual, Client: FakeClient as unknown as typeof actual.Client };
});

vi.mock('./utils/logger.js', () => ({ createLogger: () => logger }));
vi.mock('./utils/login.js', () => ({ loginWithRetry: vi.fn(async () => undefined) }));
vi.mock('./utils/metrics.js', () => ({
  instrumentInteraction: vi.fn(),
  recordDuration: vi.fn(),
  startReporter: vi.fn(() => vi.fn()),
}));
vi.mock('./registerCommands.js', () => ({ registerCommands: vi.fn() }));
vi.mock('./events/MessageHandler.js', () => ({
  MessageHandler: class {
    constructor() {}
    async handleMessage(): Promise<void> {}
  },
}));
vi.mock('./cache/CacheService.js', () => ({
  redis: { quit: vi.fn() },
  cacheService: {},
  CacheKeys: { catalogueIndex: 'dee:catalogue:index' },
  TTL: { catalogueIndex: 2400 },
}));
vi.mock('./db/pool.js', () => ({ pool: {}, closePool: vi.fn() }));
vi.mock('./commands/trades.js', () => trades);

import './index.js';

function fakeComponent(type: 'select' | 'button', customId: string): Record<string, unknown> {
  return {
    customId,
    user: { id: 'user-1' },
    isAutocomplete: () => false,
    isModalSubmit: () => false,
    isStringSelectMenu: () => type === 'select',
    isButton: () => type === 'button',
    isChatInputCommand: () => false,
  };
}

function interactionCreate(): (interaction: unknown) => Promise<void> {
  const listener = handlers.get('interactionCreate');
  if (!listener) throw new Error('interactionCreate listener was not registered');
  return listener as (interaction: unknown) => Promise<void>;
}

describe('src/index.ts trade component routes', () => {
  it('dispatches a trades range select menu to the range handler', async () => {
    const interaction = fakeComponent('select', 'trades:range:24h');

    await interactionCreate()(interaction);

    expect(trades.handleRangeMenu).toHaveBeenCalledWith(interaction);
    expect(trades.handleShareButton).not.toHaveBeenCalled();
  });

  it('dispatches a trades share button to the share handler', async () => {
    const interaction = fakeComponent('button', 'trades:share:1y');

    await interactionCreate()(interaction);

    expect(trades.handleShareButton).toHaveBeenCalledWith(interaction);
    expect(trades.handleRangeMenu).not.toHaveBeenCalled();
  });

  it('does not dispatch a wrong component type or prefix', async () => {
    await interactionCreate()(fakeComponent('button', 'trades:range:24h'));
    await interactionCreate()(fakeComponent('select', 'trades:share:1y'));
    await interactionCreate()(fakeComponent('button', 'price:share:1y'));

    expect(trades.handleRangeMenu).not.toHaveBeenCalled();
    expect(trades.handleShareButton).not.toHaveBeenCalled();
  });
});
