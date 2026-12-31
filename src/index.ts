import {
  Client,
  Events,
  GatewayIntentBits,
  ActivityType,
  Status,
  MessageFlags,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
  type SlashCommandOptionsOnlyBuilder,
  type SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js';
import dotenv from 'dotenv';
dotenv.config();

import { closePool, pool } from './db/pool.js';
import { PostgresJobLockProvider } from './db/jobLock.js';
import { redis } from './cache/CacheService.js';
import { errorMessage, DeeError } from './utils/errors.js';
import { createLogger } from './utils/logger.js';
import { instrumentInteraction, recordDuration, startReporter } from './utils/metrics.js';
import { runAutocomplete } from './commands/autocomplete.js';
import { registerCommands } from './registerCommands.js';
import { safeReply } from './ui/reply.js';
import { ICONS } from './ui/theme.js';
import {
  builder as watchBuilder,
  handle as watchHandle,
  autocomplete as watchAutocomplete,
  handleWatchModal,
} from './commands/watch.js';
import {
  builder as unwatchBuilder,
  handle as unwatchHandle,
  autocomplete as unwatchAutocomplete,
} from './commands/unwatch.js';
import {
  builder as watchlistBuilder,
  handle as watchlistHandle,
  handleWatchlistMenu,
} from './commands/watchlist.js';
import {
  builder as graphBuilder,
  handle as graphHandle,
  autocomplete as graphAutocomplete,
  handleRangeMenu,
  handleShareButton,
} from './commands/graph.js';
import {
  builder as tradesBuilder,
  handle as tradesHandle,
  handleRangeMenu as handleTradesRangeMenu,
  handleShareButton as handleTradesShareButton,
} from './commands/trades.js';
import {
  builder as priceBuilder,
  handle as priceHandle,
  autocomplete as priceAutocomplete,
  handleShareButton as handlePriceShare,
  handleWatchButton as handlePriceWatch,
  handleDepthButton as handlePriceDepth,
} from './commands/price.js';
import {
  builder as digestBuilder,
  handle as digestHandle,
  autocomplete as digestAutocomplete,
} from './commands/digest.js';
import {
  builder as insightBuilder,
  handle as insightHandle,
  autocomplete as insightAutocomplete,
} from './commands/insight.js';
import {
  builder as vaultBuilder,
  handle as vaultHandle,
  autocomplete as vaultAutocomplete,
} from './commands/vault.js';
import { builder as helpBuilder, handle as helpHandle } from './commands/help.js';
import {
  builder as privacyBuilder,
  handle as privacyHandle,
  handleButton as handlePrivacyButton,
} from './commands/privacy.js';
import { MessageHandler } from './events/MessageHandler.js';
import { AlertDispatcher } from './jobs/AlertDispatcher.js';
import { MarketDigest } from './jobs/MarketDigest.js';
import { MarketInsights } from './jobs/MarketInsights.js';
import { TradeIngestJob } from './jobs/TradeIngest.js';
import { VaultNotifier } from './jobs/VaultNotifier.js';
import { setJobLockProvider } from './jobs/runner.js';
import { getTradeHistoryCached } from './services/IdleClansApi.js';
import { ItemCatalogue } from './services/ItemCatalogue.js';
import { DigestSettings } from './services/DigestSettings.js';
import { InsightSettings } from './services/InsightSettings.js';
import { VaultLog } from './services/VaultLog.js';
import { recordCommand, recordGuilds } from './services/BotStats.js';
import { SnapshotRepository } from './repositories/snapshot.repository.js';
import { assessBootGap, BOOT_NOTICE_MIN_GAP_MINUTES } from './domain/bootGap.js';
import { beat } from './utils/heartbeat.js';
import { loginWithRetry } from './utils/login.js';

const logger = createLogger('BOT');

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;

if (!TOKEN || !CLIENT_ID) {
  logger.error('Missing DISCORD_TOKEN or DISCORD_CLIENT_ID in environment');
  process.exit(1);
}

// Command map — top-level command name → handler
interface CommandHandler {
  builder: SlashCommandOptionsOnlyBuilder | SlashCommandSubcommandsOnlyBuilder;
  handle: (interaction: ChatInputCommandInteraction) => Promise<void>;
  autocomplete?: (interaction: AutocompleteInteraction) => Promise<void>;
}

const commandMap: Record<string, CommandHandler> = {
  watch: { builder: watchBuilder, handle: watchHandle, autocomplete: watchAutocomplete },
  unwatch: { builder: unwatchBuilder, handle: unwatchHandle, autocomplete: unwatchAutocomplete },
  watchlist: { builder: watchlistBuilder, handle: watchlistHandle },
  graph: { builder: graphBuilder, handle: graphHandle, autocomplete: graphAutocomplete },
  trades: { builder: tradesBuilder, handle: tradesHandle },
  price: { builder: priceBuilder, handle: priceHandle, autocomplete: priceAutocomplete },
  digest: { builder: digestBuilder, handle: digestHandle, autocomplete: digestAutocomplete },
  insight: { builder: insightBuilder, handle: insightHandle, autocomplete: insightAutocomplete },
  vault: { builder: vaultBuilder, handle: vaultHandle, autocomplete: vaultAutocomplete },
  help: { builder: helpBuilder, handle: helpHandle },
  privacy: { builder: privacyBuilder, handle: privacyHandle },
};

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    // GuildMessages is not privileged. MessageContent stays off: Discord still
    // delivers the content of a message that mentions the app, which is the
    // only message the mention handler reads.
    GatewayIntentBits.GuildMessages,
  ],
  // The library only reports an invalid-request storm when asked to: 401, 403
  // and 429 responses stay silent otherwise. A permission slip in a guild then
  // looks like "the bot ignores me".
  rest: { invalidRequestWarningInterval: 100 },
});

// discord.js turns a failed interaction response into a Client 'error' event,
// and an event with no listener is thrown by node: one expired Watch click took
// the whole process down. Log it and stay up.
client.on('error', (err) => {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as { code?: string | number }).code
      : undefined;
  logger.error('Client error', {
    error: errorMessage(err),
    ...(code === undefined ? {} : { code }),
  });
});

// The socket can stay open, heartbeat acknowledged, while inbound dispatch stops:
// nothing else records that, and a disconnect is where the close code appears.
client.on(Events.ShardDisconnect, (event, shardId) => {
  logger.warn('gateway closed', { shardId, code: event.code, reason: event.reason });
});
client.on(Events.ShardReconnecting, (shardId) => {
  logger.warn('gateway reconnecting', { shardId });
});
client.on(Events.ShardResume, (shardId, replayed) => {
  logger.info('gateway resumed', { shardId, replayed });
});
client.on(Events.ShardError, (error, shardId) => {
  logger.error('gateway error', { shardId, error });
});

const stopReporter = startReporter();

const messageHandler = new MessageHandler(client);
client.on('messageCreate', (message) => {
  void messageHandler.handleMessage(message);
});

/**
 * Drop the digest subscription of a deleted channel.
 *
 * A channel that is gone can never carry a digest again. The scheduler checks
 * the channels of the guild before every send and sweeps the table once an
 * hour, for the deletions this event missed.
 */
client.on(Events.ChannelDelete, (channel) => {
  void DigestSettings.removeChannelById(channel.id).catch((err: unknown) => {
    logger.error('Failed to drop the digest subscription of a deleted channel', {
      channelId: channel.id,
      error: errorMessage(err),
    });
  });

  void VaultLog.removeChannelById(channel.id).catch((err: unknown) => {
    logger.error('Failed to drop the clan vault subscription of a deleted channel', {
      channelId: channel.id,
      error: errorMessage(err),
    });
  });

  void InsightSettings.removeChannelById(channel.id).catch((err: unknown) => {
    logger.error('Failed to drop the insight subscription of a deleted channel', {
      channelId: channel.id,
      error: errorMessage(err),
    });
  });
});

/**
 * Explain a long silence in the updates channel.
 *
 * The gap since the newest snapshot says whether the whole pipeline was down
 * or only this process was: a watchdog-restarted hang leaves the collector
 * polling, so the gap stays at the poll cadence and the watchdog's own
 * notices already cover it. Posted only when an updates channel is
 * configured; the gap is logged either way, and a failed notice never blocks
 * the boot.
 */
async function announceBootGap(client: Client): Promise<void> {
  const rawThreshold = process.env.BOOT_NOTICE_MIN_GAP_MIN;
  const parsed =
    rawThreshold === undefined || rawThreshold === '' ? Number.NaN : Number(rawThreshold);
  const minGapMinutes =
    Number.isFinite(parsed) && parsed >= 0 ? parsed : BOOT_NOTICE_MIN_GAP_MINUTES;

  const gap = assessBootGap(await SnapshotRepository.latestSnapshotAt(), new Date(), minGapMinutes);
  const channelId = process.env.UPDATES_CHANNEL_ID;

  logger.info('boot gap', {
    gapMinutes: gap.gapMinutes,
    notified: gap.shouldNotify && Boolean(channelId),
  });

  if (!gap.shouldNotify || !channelId) return;

  const channel = await client.channels.fetch(channelId);
  if (channel?.isTextBased() && 'send' in channel) {
    await channel.send({ content: gap.line, flags: MessageFlags.SuppressNotifications });
  }
}

client.once('clientReady', async () => {
  logger.info('Logged in');

  // What this process actually read: a stack pointed at the wrong .env shows a
  // different application id or database here, which is the fastest way to tell
  // the three copies apart (DEFERRED.md D5).
  let database = 'unparseable DATABASE_URL';
  try {
    const parsed = new URL(process.env.DATABASE_URL ?? '');
    database = `${parsed.hostname}/${parsed.pathname.replace(/^\//, '')}`;
  } catch {
    database = 'no DATABASE_URL';
  }
  logger.info('boot identity', {
    applicationId: client.application?.id ?? CLIENT_ID,
    database,
  });

  // Set bot presence
  client.user?.setPresence({
    activities: [
      {
        type: ActivityType.Listening,
        name: '/help',
      },
    ],
    status: 'online',
  });

  try {
    await import('./db/migrate.js').then(({ migrate }) => migrate());
    logger.info('Migrations complete');
  } catch (err) {
    logger.warn('Migration skipped — database unavailable', { error: err });
  }

  client.guilds.cache.forEach(async () => {
    try {
      logger.info('Synced guild');
    } catch (err) {
      logger.error('Failed to sync guild', { error: err });
    }
  });

  try {
    await recordGuilds(client.guilds.cache.size);
  } catch (err) {
    logger.warn('Guild count not recorded', { error: err });
  }

  client.on('guildCreate', async () => {
    try {
      logger.info('Joined new guild');
      await recordGuilds(client.guilds.cache.size);
    } catch (err) {
      logger.error('Failed to register guild', { error: err });
    }
  });

  client.on('guildDelete', async () => {
    try {
      logger.info('Left guild');
      await recordGuilds(client.guilds.cache.size);
    } catch (err) {
      logger.error('Failed to record leaving guild', { error: err });
    }
  });

  try {
    await registerCommands(client.guilds.cache.map((guild) => guild.id));
  } catch (err) {
    logger.error('Command registration failed', { error: err });
  }

  try {
    await announceBootGap(client);
  } catch (err) {
    logger.warn('Boot notice not posted', { error: errorMessage(err) });
  }

  // The collector owns market polling now. This heartbeat only proves the bot's
  // own event loop is turning, so its healthcheck keeps a signal to watch; the
  // gateway state rides along because on 2026-12-10 nothing recorded whether the
  // shard stayed READY while inbound dispatch had stopped.
  const reportGateway = (): void => {
    beat();
    logger.info('gateway', {
      status: Status[client.ws.status],
      ping: Number.isFinite(client.ws.ping) ? Math.round(client.ws.ping) : null,
      ready: client.isReady(),
      uptimeSec: Math.round((client.uptime ?? 0) / 1000),
    });
  };
  reportGateway();
  setInterval(reportGateway, 60_000);

  try {
    setJobLockProvider(new PostgresJobLockProvider(pool));
    await ItemCatalogue.start(30 * 60_000);
    await AlertDispatcher.start(client, 120_000);
    await MarketDigest.start(client, 60_000);
    await MarketInsights.start(client);
    await TradeIngestJob.start(getTradeHistoryCached, 10 * 60_000);
    await VaultNotifier.start(client);
  } catch (err) {
    logger.error('Job startup failed', { error: err });
  }
});

client.on('interactionCreate', async (interaction) => {
  const receivedAt = performance.now();
  const interactionLabel = interaction.isChatInputCommand()
    ? interaction.commandName
    : interaction.isAutocomplete()
      ? interaction.commandName
      : 'component';
  instrumentInteraction(interaction, interactionLabel, receivedAt);

  if (interaction.isAutocomplete()) {
    const handler = commandMap[interaction.commandName];
    if (handler?.autocomplete) {
      await runAutocomplete(interaction, handler.autocomplete);
    }
    return;
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith('watch:')) {
    await handleWatchModal(interaction);
    return;
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('watchlist:')) {
    await handleWatchlistMenu(interaction);
    return;
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('graph:range:')) {
    await handleRangeMenu(interaction);
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith('graph:share:')) {
    await handleShareButton(interaction);
    return;
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('trades:range:')) {
    await handleTradesRangeMenu(interaction);
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith('trades:share:')) {
    await handleTradesShareButton(interaction);
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith('price:share:')) {
    await handlePriceShare(interaction);
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith('price:depth:')) {
    await handlePriceDepth(interaction);
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith('price:watch:')) {
    await handlePriceWatch(interaction);
    return;
  }
  if (interaction.isButton() && interaction.customId.startsWith('privacy:')) {
    await handlePrivacyButton(interaction);
    return;
  }

  if (interaction.isButton()) {
    return;
  }

  if (!interaction.isChatInputCommand()) return;

  recordCommand();
  const commandName = interaction.commandName;
  const handler = commandMap[commandName];
  if (!handler) return;

  const started = performance.now();
  try {
    await handler.handle(interaction);
  } catch (err) {
    if (err instanceof DeeError) {
      if (err.tier === 'E1') {
        await safeReply(interaction, { content: `${ICONS.warning} ${err.message}`, flags: 64 });
      } else if (err.tier === 'E2') {
        logger.error(`[E2] ${err.code}`, { error: err });
        await safeReply(interaction, {
          content: `${ICONS.warning} Something went wrong. Please try again.`,
          flags: 64,
        });
      } else {
        logger.error(`[E3] ${err.code}`, { error: err });
        await safeReply(interaction, {
          content: `${ICONS.warning} A critical error occurred.`,
          flags: 64,
        });
      }
    } else {
      logger.error(`[E3] Unhandled error in interaction:`, err);
      await safeReply(interaction, {
        content: `${ICONS.warning} An unexpected error occurred.`,
        flags: 64,
      });
    }
  } finally {
    recordDuration(`cmd.${commandName}`, performance.now() - started);
  }
});

/**
 * Stop the schedulers in the order that stops new writes, then release the
 * connections. One function serves both signals so the two paths cannot drift.
 */
async function shutdown(signal: string): Promise<void> {
  logger.info(`${signal} — shutting down`);
  await ItemCatalogue.stop();
  await AlertDispatcher.stop();
  await MarketDigest.stop();
  await MarketInsights.stop();
  await TradeIngestJob.stop();
  await VaultNotifier.stop();
  stopReporter();
  await closePool();
  await redis.quit();
  client.destroy();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

process.on('unhandledRejection', (reason: unknown) => {
  logger.error('Unhandled rejection', { error: reason });
});

// A reboot can start this before DNS answers; retry, then exit so the restart
// policy tries again instead of leaving the bot online-less but "healthy".
loginWithRetry(() => client.login(TOKEN)).catch((err: unknown) => {
  logger.error('discord login failed', {
    error: errorMessage(err),
  });
  process.exit(1);
});
