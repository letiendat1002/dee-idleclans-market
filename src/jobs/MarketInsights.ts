/**
 * Market Insights: the scheduler that posts the claims a day makes.
 *
 * Three phases, in order, so a failure in one cannot break the next: make sure
 * the features of the last completed day exist, queue the claims those features
 * make, then post to the channels whose rate cap has elapsed. A day with no
 * claim posts nothing -- silence is a valid answer.
 */
import { MessageFlags, type Client, SendableChannels } from 'discord.js';
import { createLogger } from '../utils/logger.js';
import { canPost } from '../ui/channel.js';
import {
  HOT_MAX_CARDS_PER_DAY,
  InsightSettings,
  type InsightChannel,
} from '../services/InsightSettings.js';
import { InsightStore, type QueuedInsight } from '../services/InsightStore.js';
import { choose, suppressEchoes } from '../domain/insight/select.js';
import { renderHot, renderPublic } from '../ui/insightCard.js';
import { lastCompletedDay } from '../domain/insight/scan.js';
import { utcDay } from '../utils/dates.js';
import { buildAll, buildIndexForDay } from '../services/featureBuild.service.js';
import { runJob } from './runner.js';
import { errorMessage } from '../utils/errors.js';

const logger = createLogger('INSIGHTS');

/** How often the scheduler looks at the clock: a post is due within five minutes of its time. */
const DEFAULT_INTERVAL_MS = 5 * 60_000;

/** Minutes in an hour, the unit a rate cap is written in. */
const MINUTE_MS = 60_000;

export class MarketInsights {
  private static timer: NodeJS.Timeout | null = null;

  /** Start the scheduler: one pass now, then one per interval. */
  static async start(client: Client, intervalMs = DEFAULT_INTERVAL_MS): Promise<void> {
    MarketInsights.clearTimer();
    MarketInsights.timer = setInterval(() => {
      void MarketInsights.tick(client);
    }, intervalMs);
    void MarketInsights.tick(client);
    logger.info(`market insights scheduler started, interval ${intervalMs / 1000}s`);
  }

  /** Stop the scheduler. */
  static async stop(): Promise<void> {
    MarketInsights.clearTimer();
  }

  private static clearTimer(): void {
    if (MarketInsights.timer) {
      clearInterval(MarketInsights.timer);
      MarketInsights.timer = null;
    }
  }

  /** One pass: build, produce, expire, post. Never re-entered. */
  static async tick(client: Client, now = new Date()): Promise<void> {
    await runJob('insight', async () => {
      try {
        await MarketInsights.publish(client, now);
      } catch (err) {
        logger.error('market insights pass failed', {
          error: errorMessage(err),
        });
      }
    });
  }

  /** Post the day's claims to every channel that wants them. */
  private static async publish(client: Client, now: Date): Promise<void> {
    const subscriptions = await InsightSettings.listSubscriptions();
    // Retention is a property of the rows, not of the current subscriber list:
    // a guild that unsubscribes must not leave its rows behind forever.
    await InsightStore.expire();
    if (subscriptions.length === 0) return;

    const asOf = lastCompletedDay(now);
    // The daily tier reads the feature rows; the hot tier does not, so a failed
    // daily build stops only the daily half of the pass.
    const featuresReady = await MarketInsights.ensureFeatures(asOf);
    if (featuresReady) {
      const produced = await InsightStore.produce(now);
      if (produced.queued > 0) {
        logger.info('insights queued', { queued: produced.queued, day: utcDay(asOf) });
      }
    }

    const hot = await InsightStore.produceHot(now);
    if (hot.stale) {
      logger.info('hot insight scan skipped: snapshots are stale');
    } else if (hot.queued > 0) {
      logger.info('hot insights queued', { queued: hot.queued });
    }

    for (const subscription of subscriptions) {
      if (featuresReady) {
        await MarketInsights.postToChannel(client, subscription, now);
      }
      await MarketInsights.postHotToChannel(client, subscription, now);
    }
  }

  /**
   * Make sure the features of the day exist.
   *
   * The daily claims are read from the stored features, so a day that was never
   * built has no daily claims to make. The build is the one the feature job
   * runs, so there is one method and one set of numbers. A failed build leaves
   * the day without daily claims — the job logs it and the pass posts no daily
   * card rather than posting half a day. The hot tier never reads this build
   * (its context line is optional), so it is not held back by the failure.
   */
  private static async ensureFeatures(asOf: Date): Promise<boolean> {
    if (await InsightStore.hasFeatureDay(asOf)) return true;

    try {
      // The index first: the day's feature rows read it (beta, residual,
      // multiple). A failed index build leaves those null for the day but must
      // not stop the level patterns, which never read it.
      try {
        await buildIndexForDay(asOf);
      } catch (indexError) {
        logger.error('insight market index could not be built', {
          day: utcDay(asOf),
          error: errorMessage(indexError),
        });
      }
      const built = await buildAll(asOf);
      logger.info('insight features built', {
        day: utcDay(asOf),
        rows: built.rows,
        skipped: built.skipped,
      });
      return true;
    } catch (err) {
      logger.error('insight features could not be built', {
        day: utcDay(asOf),
        error: errorMessage(err),
      });
      return false;
    }
  }

  /** Post the day's claims to one channel. */
  private static async postToChannel(
    client: Client,
    subscription: InsightChannel,
    now: Date,
  ): Promise<void> {
    const due =
      subscription.lastSentAt === null ||
      now.getTime() - subscription.lastSentAt.getTime() >= subscription.intervalMin * MINUTE_MS;
    if (!due) return;

    const channel = await MarketInsights.postableChannel(client, subscription);
    if (!channel) return;

    const state = await InsightStore.deliveryState(subscription.channelId, now);
    const quota = subscription.maxCardsPerDay - state.postedToday;
    if (quota <= 0) {
      logger.info('insight cards of the day are spent', { channelId: subscription.channelId });
      return;
    }

    const candidates = await InsightStore.undeliveredFor(subscription.channelId);
    if (candidates.length === 0) return;

    const echoes = await InsightStore.digestEchoes(subscription.guildId, candidates);
    const fresh = suppressEchoes(candidates, echoes);
    if (fresh.length < candidates.length) {
      logger.info('insight claims suppressed by the digest', {
        channelId: subscription.channelId,
        dropped: candidates.length - fresh.length,
      });
    }
    if (fresh.length === 0) return;

    // One card per tick: the next claim lands on a later due tick, not the same second.
    // `choose` hands back the same objects, so the subject of the card rides along.
    const picked = choose(fresh, 1, state.lastSentByItem, now) as QueuedInsight[];

    let posted = 0;
    for (const finding of picked) {
      const { embeds } = renderPublic(finding, finding.subject);
      try {
        await channel.send({ embeds, flags: MessageFlags.SuppressNotifications });
      } catch (err) {
        logger.error('insight post failed for a channel', {
          channelId: subscription.channelId,
          itemId: finding.itemId,
          error: errorMessage(err),
        });
        break;
      }
      await InsightStore.markDelivered(subscription.channelId, [finding.id]);
      posted += 1;
    }

    if (posted === 0) return;
    await InsightSettings.markSent(subscription.guildId, subscription.channelId);
    logger.info('insight posted', { channelId: subscription.channelId, posted });
  }

  /**
   * Post the strongest queued hot claim to one channel.
   *
   * Hot posts have their own backstop and never touch the daily cadence
   * stamp: the daily interval stays a promise about daily cards only.
   */
  private static async postHotToChannel(
    client: Client,
    subscription: InsightChannel,
    now: Date,
  ): Promise<void> {
    const channel = await MarketInsights.postableChannel(client, subscription);
    if (!channel) return;

    const state = await InsightStore.deliveryState(subscription.channelId, now);
    if (state.hotPostedToday >= HOT_MAX_CARDS_PER_DAY) {
      logger.info('hot insight cards of the day are spent', {
        channelId: subscription.channelId,
      });
      return;
    }

    const picked = (await InsightStore.undeliveredHotFor(subscription.channelId))[0];
    if (!picked) return;

    try {
      const { embeds } = renderHot(picked.subject);
      await channel.send({ embeds, flags: MessageFlags.SuppressNotifications });
    } catch (err) {
      logger.error('hot insight post failed for a channel', {
        channelId: subscription.channelId,
        itemId: picked.itemId,
        error: errorMessage(err),
      });
      return;
    }
    await InsightStore.markDelivered(subscription.channelId, [picked.id]);
    logger.info('hot insight posted', { channelId: subscription.channelId, itemId: picked.itemId });
  }

  /**
   * The channel a subscription may post in, or null when it may not.
   *
   * A channel that is gone can never carry a card again, so its row goes with
   * it. A channel the bot may no longer post in keeps its row: deleting it
   * would hide the failure, and the owner can replace it with `/insight add`.
   */
  private static async postableChannel(
    client: Client,
    subscription: InsightChannel,
  ): Promise<SendableChannels | null> {
    const guild = client.guilds.cache.get(subscription.guildId);
    if (!guild) return null;

    const channel = guild.channels.cache.get(subscription.channelId);
    if (!channel) {
      await InsightSettings.removeChannel(subscription.guildId, subscription.channelId);
      return null;
    }

    // A member cache that is not filled yet says nothing about the permission,
    // so a cold cache costs one pass instead of a subscription.
    const me = guild.members.me;
    if (!me) return null;

    if (!canPost(channel, me) || !('send' in channel)) {
      logger.warn('insight channel kept, the bot can no longer post there', {
        guildId: subscription.guildId,
        channelId: subscription.channelId,
      });
      return null;
    }

    return channel;
  }
}
