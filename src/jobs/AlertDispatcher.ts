/**
 * The DM alert dispatcher.
 *
 * One tick reads every watch row — armed or not, because a disarmed row must
 * be seen to re-arm — compares each item's current ask with the threshold and
 * sends one DM per fresh crossing. The 24h series behind the DMs is read once
 * for all items that fire, not once per row. The `armed` flag is the whole
 * hysteresis memory: a row fires only while armed, then disarms, and re-arms
 * when the price returns to the other side of the threshold. There is no
 * "previous ask" state, and the comparisons are strict, because the `/watch`
 * modal pre-fills the threshold with the current ask.
 *
 * The state flips are decided here, not in WatchlistService: only the
 * dispatcher knows whether a price really crossed. The statements themselves
 * live in the watchlist repository, so this file never talks to the database.
 */
import { ChannelType, EmbedBuilder, Routes, type MessageCreateOptions } from 'discord.js';
import { createLogger } from '../utils/logger.js';
import { recordCount, recordDuration } from '../utils/metrics.js';
import {
  COLORS,
  ICONS,
  brandAuthor,
  formatMoney,
  formatNumber,
  priceFooter,
  tradeAverageText,
} from '../ui/theme.js';
import { getPriceAveragesCachedOnly, type PriceAverages } from '../services/IdleClansApi.js';
import type { AskAggregate } from '../domain/AlertEngine.js';
import { AlertDeliveryStore } from '../services/AlertDeliveryStore.js';
import { DmChannelStore } from '../services/DmChannelStore.js';
import { PrivacyService } from '../services/PrivacyService.js';
import { ItemCatalogue } from '../services/ItemCatalogue.js';
import { SnapshotStore } from '../services/SnapshotStore.js';
import { WatchlistService, type WatchlistRow } from '../services/WatchlistService.js';
import { errorMessage } from '../utils/errors.js';
import { isSnapshotStale } from './snapshotFreshness.js';
import { runJob } from './runner.js';

const logger = createLogger('ALERT');

/** One tick per two minutes: the same cadence as the market poll. */
const DEFAULT_INTERVAL_MS = 120_000;

/** The lookback window of the average and the range shown in the DM. */
const WINDOW_MS = 24 * 60 * 60 * 1000;

/** One DM per second until a real Discord probe justifies a faster pace. */
const PACING_MS = 1_000;

/** The most DM attempts one tick may make; the rest stay armed for the next tick. */
const MAX_DMS_PER_RUN = 25;

/** Stop a slow tick before it overlaps the next one; the rest stay armed. */
const MAX_RUN_MS = 110_000;

/** What one tick did. */
export interface DispatchResult {
  evaluated: number;
  fired: number;
  dmBlocked: number;
}

/** The knobs a test or a caller may override. */
export interface DispatchOptions {
  /** The gap between two DMs; `0` sends without any timer. */
  pacingMs?: number;
  /** The most DMs this tick may send. */
  maxDms?: number;
  /** The wall-clock limit for one tick; the rest stay armed. */
  maxRunMs?: number;
}

/** The slice of the Discord client the dispatcher needs: opening a DM. */
export interface AlertClient {
  users: {
    createDM(userId: string): Promise<{
      id?: string;
      send(payload: MessageCreateOptions): Promise<unknown>;
    }>;
  };
  channels?: {
    fetch(id: string): Promise<unknown>;
  };
  rest?: {
    post(route: string, options: { body: MessageCreateOptions }): Promise<unknown>;
  };
  user?: { displayAvatarURL?: (options?: { size?: number }) => string } | null;
}

function envNumber(name: string, fallback: number, min: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= min ? value : fallback;
}

function isRateLimited(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { status, code } = err as { status?: unknown; code?: unknown };
  return status === 429 || code === 40003;
}

function isSendable(
  value: unknown,
): value is { send(payload: MessageCreateOptions): Promise<unknown> } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { type?: unknown }).type === ChannelType.DM &&
    typeof (value as { send?: unknown }).send === 'function'
  );
}

function isUnknownChannel(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { status, code } = err as { status?: unknown; code?: unknown };
  return status === 404 || code === 10003;
}

/** Discord codes that will not recover by retrying the same user. */
const PERMANENT_DM_CODES = new Set([50007, 50001, 10003, 10013]);

function isPermanentDmFailure(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const { code } = err as { code?: unknown };
  return typeof code === 'number' && PERMANENT_DM_CODES.has(code);
}

/**
 * Build the alert DM.
 *
 * Every price is an ask: the current price, the average and the range of our
 * own ask snapshots. The `trade avg` line is the game's own average of traded
 * prices — a different unit, labelled as such and never compared with an ask.
 */
function buildEmbed(
  row: WatchlistRow,
  itemName: string,
  ask: number,
  askVolume: number | null,
  aggregate: AskAggregate | null,
  snapshotAt: Date | null,
  avatarUrl: string | null,
  averages: PriceAverages | null,
): EmbedBuilder {
  const crossed = row.direction === 'below' ? 'fell below' : 'rose above';
  const lines: string[] = [
    `**${formatMoney(ask)}** — the sell price ${crossed} your **${formatMoney(row.threshold)}** threshold.`,
    '',
  ];

  if (aggregate !== null && aggregate.count > 0) {
    const average = aggregate.sum / aggregate.count;
    const volume = askVolume === null ? 'volume unknown' : `volume ${formatNumber(askVolume)}`;
    lines.push(
      `avg sell price (${aggregate.count} snapshots) ${formatMoney(average)} · range ${formatMoney(aggregate.lo)}–${formatMoney(aggregate.hi)} · ${volume}`,
    );
  } else {
    lines.push(
      askVolume === null
        ? 'no sell price history yet'
        : `volume ${formatNumber(askVolume)} · no sell price history yet`,
    );
  }

  const trade = tradeAverageText(averages);
  if (trade !== null) {
    lines.push('');
    lines.push(`trade avg ${trade}`);
  }

  lines.push('');
  lines.push(
    row.direction === 'below'
      ? `*Fired once. It re-arms when the price goes back above ${formatMoney(row.threshold)}; \`/unwatch\` removes it.*`
      : `*Fired once. It re-arms when the price goes back below ${formatMoney(row.threshold)}; \`/unwatch\` removes it.*`,
  );

  return new EmbedBuilder()
    .setColor(COLORS.brand)
    .setAuthor(brandAuthor(avatarUrl))
    .setTitle(`Price Alert — ${itemName}`)
    .setDescription(`${row.direction === 'below' ? ICONS.down : ICONS.up} ${lines.join('\n')}`)
    .setFooter({ text: priceFooter(snapshotAt) });
}

export class AlertDispatcher {
  private static timer: NodeJS.Timeout | null = null;

  /**
   * Run one dispatch tick.
   *
   * Reads every row and the quotes of the watched items, then fires the armed
   * crossings — one bulk 24h read covers every item that fires — re-arms the
   * disarmed rows whose price came back in one statement, and leaves everything
   * else untouched.
   */
  static async run(client: AlertClient, options: DispatchOptions = {}): Promise<DispatchResult> {
    const pacingMs = Math.max(0, options.pacingMs ?? envNumber('ALERT_PACING_MS', PACING_MS, 0));
    const maxDms = Math.max(
      1,
      Math.floor(options.maxDms ?? envNumber('ALERT_MAX_DMS_PER_RUN', MAX_DMS_PER_RUN, 1)),
    );
    const maxRunMs = Math.max(
      1,
      Math.floor(options.maxRunMs ?? envNumber('ALERT_MAX_RUN_MS', MAX_RUN_MS, 1)),
    );
    const startedAt = Date.now();

    const rows = await WatchlistService.listAll();
    const result: DispatchResult = { evaluated: rows.length, fired: 0, dmBlocked: 0 };
    if (rows.length === 0) return result;

    const now = new Date();
    const latest = await SnapshotStore.latestSnapshotAt();
    if (latest === null) {
      logger.warn('alert dispatch skipped: the market snapshot is empty');
      return result;
    }
    if (isSnapshotStale(now, latest)) {
      logger.warn('alert dispatch skipped: the market snapshot is stale', {
        capturedAt: latest.toISOString(),
      });
      return result;
    }

    const itemIds = [...new Set(rows.map((row) => row.itemId))];
    const quotes = await SnapshotStore.latestQuotesFor(itemIds);
    const since = new Date(now.getTime() - WINDOW_MS);

    const toFire: Array<{ row: WatchlistRow; ask: number; askVolume: number | null }> = [];
    const rearmIds: number[] = [];
    let capLogged = false;

    for (const row of rows) {
      const quote = quotes.get(row.itemId);
      const ask = quote?.ask ?? null;
      // A zero or a missing ask is "no sell order", not a price: no crossing.
      if (ask === null || ask <= 0) continue;

      const crossed = row.direction === 'below' ? ask < row.threshold : ask > row.threshold;

      if (row.armed && crossed) {
        if (toFire.length >= maxDms) {
          if (!capLogged) {
            logger.warn('alert dispatch paused, the per-run DM cap is reached', { cap: maxDms });
            capLogged = true;
          }
          continue;
        }
        toFire.push({ row, ask, askVolume: quote?.askVolume ?? null });
        continue;
      }

      // Re-arm only a row that delivered; a blocked DM waits for the user to
      // re-issue /watch, so it is never retried in a loop.
      if (!row.armed && !crossed && row.delivered) {
        rearmIds.push(row.id);
      }
    }

    if (rearmIds.length > 0) {
      await WatchlistService.rearmMany(rearmIds);
      await AlertDeliveryStore.clearMany(rearmIds);
    }

    if (toFire.length > 0) {
      const firingItemIds = [...new Set(toFire.map(({ row }) => row.itemId))];
      const names = await AlertDispatcher.namesById(firingItemIds);
      const aggregates = await SnapshotStore.askAggregates(firingItemIds, since);
      const averages = new Map<number, PriceAverages | null>();
      for (const itemId of firingItemIds) {
        averages.set(itemId, await getPriceAveragesCachedOnly(itemId));
      }

      for (let index = 0; index < toFire.length; index += 1) {
        const { row, ask, askVolume } = toFire[index];
        if (Date.now() - startedAt >= maxRunMs) {
          logger.warn('alert dispatch paused, the wall-time cap is reached', {
            capMs: maxRunMs,
          });
          break;
        }
        if (!(await PrivacyService.hasConsent(row.discordUserId, 'alerts'))) {
          await DmChannelStore.remove(row.discordUserId);
          recordCount('alert.no_consent');
          logger.warn('alert skipped: no current consent', { rowId: row.id });
          continue;
        }
        if (pacingMs > 0 && index > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, pacingMs));
        }

        const embed = buildEmbed(
          row,
          names.get(row.itemId) ?? 'Unknown item',
          ask,
          askVolume,
          aggregates.get(row.itemId) ?? null,
          latest,
          client.user?.displayAvatarURL?.({ size: 128 }) ?? null,
          averages.get(row.itemId) ?? null,
        );

        if (await AlertDeliveryStore.wasSent(row.id)) {
          recordCount('discord.dm_receipt_recovered');
          try {
            await WatchlistService.markFired(row.id, now, true);
            result.fired += 1;
          } catch (err) {
            logger.error('alert delivery receipt could not be committed', {
              rowId: row.id,
              error: errorMessage(err),
            });
          }
          continue;
        }

        if (!(await AlertDeliveryStore.claim(row.id))) {
          recordCount('discord.dm_claim_conflict');
          logger.warn('alert DM already claimed by another process', { rowId: row.id });
          continue;
        }

        const sendStarted = performance.now();
        try {
          const sent = await AlertDispatcher.sendDm(row.discordUserId, { embeds: [embed] }, client);
          if (!sent) {
            await AlertDeliveryStore.releaseClaim(row.id);
            await DmChannelStore.remove(row.discordUserId);
            recordCount('alert.no_consent');
            logger.warn('alert DM skipped: consent withdrawn before caching', { rowId: row.id });
            continue;
          }
          await AlertDeliveryStore.markSent(row.id);
        } catch (err) {
          await AlertDeliveryStore.releaseClaim(row.id);
          if (isRateLimited(err)) {
            recordCount('discord.dm_throttled');
            logger.warn('alert DM rate limited; the rest stay armed for the next tick', {
              rowId: row.id,
            });
            break;
          }
          if (!isPermanentDmFailure(err)) {
            recordCount('discord.dm_transient');
            logger.warn('alert DM transient failure; the row stays armed', {
              rowId: row.id,
              error: errorMessage(err),
            });
            break;
          }
          recordCount('discord.dm_blocked');
          await WatchlistService.markFired(row.id, now, false);
          result.dmBlocked += 1;
          logger.warn('alert DM blocked', {
            rowId: row.id,
            error: errorMessage(err),
          });
          continue;
        } finally {
          recordDuration('discord.dm_send_ms', performance.now() - sendStarted);
        }

        try {
          await WatchlistService.markFired(row.id, now, true);
          result.fired += 1;
        } catch (err) {
          logger.error('alert delivered but the row update failed', {
            rowId: row.id,
            error: errorMessage(err),
          });
          result.fired += 1;
        }
      }
    }

    if (result.fired > 0 || result.dmBlocked > 0) {
      logger.info('alert dispatch run', { ...result });
    }

    return result;
  }

  /**
   * Start the dispatch scheduler: one tick now, then one per interval.
   */
  static async start(client: AlertClient, intervalMs = DEFAULT_INTERVAL_MS): Promise<void> {
    AlertDispatcher.clearTimer();
    AlertDispatcher.timer = setInterval(() => {
      void AlertDispatcher.tick(client);
    }, intervalMs);
    void AlertDispatcher.tick(client);

    logger.info(`alert dispatcher started, interval ${intervalMs / 1000}s`);
  }

  /** Stop the dispatch scheduler. */
  static async stop(): Promise<void> {
    AlertDispatcher.clearTimer();
  }

  /** Run one tick, unless the previous one is still running. */
  private static async tick(client: AlertClient): Promise<void> {
    await runJob('alert', async () => {
      try {
        await AlertDispatcher.run(client);
      } catch (err) {
        logger.error('alert dispatch tick failed', {
          error: errorMessage(err),
        });
      }
    });
  }

  /**
   * Send one alert DM under the person's privacy lock.
   *
   * The final consent read, any DM-cache write and the awaited send all happen
   * inside one transaction, so an erasure either wins the lock first or waits
   * for this send before removing the consent and the cached channel.
   */
  static async sendDm(
    userId: string,
    payload: MessageCreateOptions,
    client: AlertClient,
  ): Promise<boolean> {
    return PrivacyService.withAlertConsent(userId, async () => {
      const cacheStarted = performance.now();
      const stored = await DmChannelStore.get(userId);
      recordDuration('discord.dm_cache_get_ms', performance.now() - cacheStarted);
      if (stored !== null) {
        if (client.rest) {
          try {
            await client.rest.post(Routes.channelMessages(stored), { body: payload });
            recordCount('discord.dm_cache_hit');
            return;
          } catch (err) {
            if (!isUnknownChannel(err)) throw err;
            await DmChannelStore.remove(userId);
          }
        } else if (client.channels) {
          try {
            const channel = await client.channels.fetch(stored);
            if (isSendable(channel)) {
              await channel.send(payload);
              recordCount('discord.dm_cache_hit');
              return;
            }
            if (channel === null) await DmChannelStore.remove(userId);
          } catch (err) {
            if (isUnknownChannel(err)) await DmChannelStore.remove(userId);
          }
        }
      }

      const dm = await client.users.createDM(userId);
      if (dm.id) await DmChannelStore.set(userId, dm.id);
      recordCount('discord.dm_open');
      await dm.send(payload);
    });
  }

  /** The display name of every firing item, in one query. */
  private static async namesById(itemIds: number[]): Promise<Map<number, string>> {
    const rows = await ItemCatalogue.getByIds(itemIds);
    const names = new Map<number, string>();
    for (const [id, row] of rows) names.set(id, row.name);

    return names;
  }

  /** Clear the interval timer, if one is running. */
  private static clearTimer(): void {
    if (AlertDispatcher.timer) {
      clearInterval(AlertDispatcher.timer);
      AlertDispatcher.timer = null;
    }
  }
}
