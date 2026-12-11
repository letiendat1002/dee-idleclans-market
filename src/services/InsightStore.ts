/**
 * The `insights` queue: the price claims of a day, and the delivery of them.
 *
 * The producer reads the features of the last completed day and queues the
 * claims those features make; the consumer hands the queued claims to the
 * channels that want them and records what each channel received. The producer
 * never posts and the consumer never computes, so a Discord outage cannot lose
 * a claim and a database outage cannot break a post.
 *
 * Every claim is a fact about a trade average: an ask never enters it
 * (`docs/CONVENTIONS.md` §2.2), and the numbers the card prints are stored with
 * the claim, so a card can always be checked against the data it came from.
 */
import { numOrNull } from '../domain/mappers.js';
import {
  InsightRepository,
  type EventsBody,
  type FeatureDbRow,
  type InsightDbRow,
} from '../repositories/insight.repository.js';
import { utcDay } from '../utils/dates.js';
import {
  findingsOf,
  lastCompletedDay,
  PERIODS,
  type ScannedFinding,
  type ScannedItem,
} from '../domain/insight/scan.js';
import type { FeatureRow } from '../domain/insight/features.js';
import { cooldownMs } from '../domain/insight/select.js';
import type { Claim, PricePattern } from '../domain/insight/patterns.js';
import type { InsightSubject } from '../domain/insight/types.js';
import type { Period } from './TradeBuckets.js';

/**
 * How long a sent claim is kept, so the cooldown that reads it still finds it.
 *
 * The longest window of the picker (`insight/select.ts`), which is the one a
 * level fact waits.
 */
const SENT_RETENTION_MS = cooldownMs('history_position');

/** What a queued row carries: the numbers the renderer prints and the claim it makes. */
interface InsightBody {
  subject: InsightSubject;
  claim: Claim;
  significance: number;
}

/** A queued claim with its row id. */
export interface QueuedInsight extends ScannedFinding {
  id: string;
}

/** The events of a row, whether Postgres handed them over as an object or as text. */
function toEvents(raw: EventsBody | string): EventsBody {
  return typeof raw === 'string' ? (JSON.parse(raw) as EventsBody) : raw;
}

/** One extreme of the window, with the day it was reached. */
function toExtreme(raw: { value: number; at: string } | null): { value: number; at: Date } | null {
  if (raw === null) return null;
  return { value: Number(raw.value), at: new Date(raw.at) };
}

/** Turn a stored row into the features the patterns read. */
function toFeature(row: FeatureDbRow): FeatureRow {
  const events = toEvents(row.events);

  return {
    itemId: Number(row.item_id),
    period: row.period as Period,
    asOf: new Date(row.as_of as string | Date),
    buckets: Number(row.buckets),
    price: numOrNull(row.price),
    pctRank: numOrNull(row.pct_rank),
    rangePos: numOrNull(row.range_pos),
    robustZ: numOrNull(row.robust_z),
    ret: numOrNull(row.ret),
    beta: numOrNull(row.beta),
    residual: numOrNull(row.residual),
    fluctuation: numOrNull(row.fluctuation),
    multiple: numOrNull(row.multiple),
    unitsPerHour: numOrNull(row.units_per_hour),
    volumeRatio: numOrNull(row.volume_ratio),
    scale: numOrNull(row.scale) ?? 0,
    spanDays: numOrNull(row.span_days) ?? 0,
    trust: Number(row.trust),
    events: {
      low: toExtreme(events.low),
      high: toExtreme(events.high),
      streak: Number(events.streak),
    },
    methodVersion: 'v2',
  };
}

/** Turn a queued row into the claim the renderer prints. */
function toQueued(row: InsightDbRow): QueuedInsight {
  // The body is the JSON of the domain: the repository stores it as it is.
  const body = (typeof row.body === 'string' ? JSON.parse(row.body) : row.body) as InsightBody;

  return {
    id: String(row.id),
    itemId: Number(row.item_id),
    pattern: row.pattern as PricePattern,
    significance: body.significance,
    claim: body.claim,
    foundAt: new Date(row.window_end as string | Date),
    score: Number(row.score),
    subject: body.subject,
  };
}

/** The first moment of the UTC day a moment falls on. */
function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export class InsightStore {
  /** The newest day this process has already queued, so a tick does not queue it twice. */
  private static scannedDay: string | null = null;

  /**
   * Queue the claims the features of the last completed day make.
   *
   * The day is the newest one whose numbers are all in: today is still
   * running, so a claim about it would describe a market in motion. A day
   * this process already queued is skipped -- the queue holds one claim per
   * item and pattern, so a second pass would find nothing to add.
   *
   * Returns `{ scanned: false }` when the day was already queued.
   */
  static async produce(now = new Date()): Promise<{ scanned: boolean; queued: number }> {
    const asOf = lastCompletedDay(now);
    const day = utcDay(asOf);
    if (InsightStore.scannedDay === day) return { scanned: false, queued: 0 };
    InsightStore.scannedDay = day;

    const findings = await InsightStore.scan(asOf);

    let queued = 0;
    for (const finding of findings) {
      if (await InsightStore.insert(finding, now)) queued += 1;
    }

    return { scanned: true, queued };
  }

  /**
   * The claims the features of a day make, without queueing any of them.
   *
   * This is the read-only half of `produce`: the preview runs it to show what
   * the channel would post, and it writes nothing.
   */
  static async scan(asOf: Date): Promise<ScannedFinding[]> {
    const items = await InsightStore.featuresFor(asOf);
    if (items.length === 0) return [];
    return findingsOf(items);
  }

  /**
   * The features of one day, with the name of every item they belong to.
   *
   * Only the periods a card may claim about are read. A weekly row carries a
   * window and a span of its own, so a claim built from it describes a series
   * the daily queue never saw.
   */
  private static async featuresFor(
    asOf: Date,
    periods: Period[] = PERIODS,
  ): Promise<ScannedItem[]> {
    const rows = await InsightRepository.featuresFor(utcDay(asOf), periods);
    return rows.map((row) => ({ feature: toFeature(row), name: row.name }));
  }

  /**
   * Whether the features of one day are stored.
   *
   * The day counts as built when it holds a row of a period a card may claim
   * about: a day that only holds the weekly window has no daily row to read,
   * so the queue would find nothing where the day is really missing.
   */
  static async hasFeatureDay(asOf: Date, periods: Period[] = PERIODS): Promise<boolean> {
    return InsightRepository.hasFeatureDay(utcDay(asOf), periods);
  }

  /**
   * Queue one claim unless the item is still cooling down for this pattern.
   *
   * The partial unique index keeps one pending row per item and pattern, and
   * the cooldown keeps a claim that was already posted out of the queue while
   * it is still fresh.
   */
  private static async insert(finding: ScannedFinding, now: Date): Promise<boolean> {
    const body: InsightBody = {
      subject: finding.subject,
      claim: finding.claim,
      significance: finding.significance,
    };

    return InsightRepository.insertQueued({
      itemId: finding.itemId,
      pattern: finding.pattern,
      state: finding.claim.kind,
      score: finding.score,
      body: JSON.stringify(body),
      firedAt: now,
      windowEnd: finding.foundAt,
      cooldownMs: cooldownMs(finding.pattern),
    });
  }

  /** The claims this channel has not received yet (`UNDELIVERED`). */
  static async undeliveredFor(channelId: string): Promise<QueuedInsight[]> {
    const rows = await InsightRepository.undeliveredFor(channelId);
    return rows.map(toQueued);
  }

  /**
   * The digest signals of a guild that landed on the days these claims describe.
   *
   * The digest and the insight channel share a reader, so a card must not repeat
   * a move the digest announced about the same day. The window is exactly the
   * UTC days of the claims: a signal from another day describes another day.
   */
  static async digestEchoes(
    guildId: string,
    findings: Array<{ itemId: number; foundAt: Date }>,
  ): Promise<Array<{ itemId: number; direction: 'up' | 'down'; day: Date }>> {
    if (findings.length === 0) return [];

    const DAY = 24 * 60 * 60 * 1000;
    const days = findings.map((finding) => {
      const at = finding.foundAt;
      return Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
    });
    const from = new Date(Math.min(...days));
    const to = new Date(Math.max(...days) + DAY);

    const rows = await InsightRepository.digestEchoes(guildId, from, to);

    return rows.map((row) => ({
      itemId: row.item_id,
      direction: row.direction,
      day: row.last_signal_at,
    }));
  }

  /**
   * Record that a channel accepted these claims, so its next tick skips them.
   *
   * Written after a successful post, like `vault_deliveries`: a refused post is
   * retried instead of lost. `status` flips on the first delivery, which keeps
   * one pending row per item and pattern and keeps the cooldown honest.
   */
  static async markDelivered(channelId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;

    await InsightRepository.markDelivered(channelId, ids);
  }

  /**
   * What this channel has received: when it last heard about an item, and how
   * many cards it already has today.
   *
   * The first map is the cooldown of every item: the picker holds a claim back
   * while the item is still fresh. The count is the day's quota already spent,
   * so the second card of the day does not become a third.
   */
  static async deliveryState(
    channelId: string,
    now: Date,
  ): Promise<{ lastSentByItem: Map<number, Date>; postedToday: number }> {
    const rows = await InsightRepository.deliveryState(channelId, startOfUtcDay(now));

    const lastSentByItem = new Map<number, Date>();
    let postedToday = 0;

    for (const row of rows) {
      lastSentByItem.set(Number(row.item_id), new Date(row.last_delivered));
      postedToday += Number(row.delivered_today);
    }

    return { lastSentByItem, postedToday };
  }

  /**
   * Drop claims past the news horizon, and sent rows once the cooldown that
   * reads them has passed. Their deliveries go with them.
   */
  static async expire(): Promise<number> {
    return InsightRepository.expire(SENT_RETENTION_MS / 1000);
  }

  /** How many of them there are, for the channel's list line (`UNDELIVERED`). */
  static async pendingCount(channelId: string): Promise<number> {
    return InsightRepository.pendingCount(channelId);
  }
}
