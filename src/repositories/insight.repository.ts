/**
 * The SQL of the insight queue: the `insights` table and the `insight_deliveries`
 * table.
 *
 * The queue is read and written here, and so are the rows it reads to know what
 * it may still offer: the features of the day, the day a channel subscribed and
 * the digest signals of a guild. The store decides which claims are news and
 * when a channel has received them; neither of them writes SQL.
 */
import { query } from '../db/pool.js';

/** A queued claim that never earned a slot in a day is not news any more. */
const QUEUE_TTL = '24 hours';

/**
 * The claims a channel has not received yet, as a WHERE fragment on `insights i`.
 *
 * `$1` is the channel id. A claim older than the channel itself is skipped, so a
 * server that subscribes at noon never receives the market state of the previous
 * evening. A post that fails is retried: the delivery table records success.
 */
const UNDELIVERED = `i.fired_at > NOW() - INTERVAL '${QUEUE_TTL}'
         AND i.fired_at >= (
           SELECT ic.created_at FROM insight_channels ic WHERE ic.channel_id = $1::bigint
         )
         AND NOT EXISTS (
           SELECT 1 FROM insight_deliveries d
           WHERE d.insight_id = i.id AND d.channel_id = $1
         )`;

/** A row of `item_features` as Postgres returns it: numeric columns come back as strings. */
export interface FeatureDbRow {
  item_id: string | number;
  period: string;
  as_of: Date | string;
  buckets: string | number;
  price: string | number | null;
  pct_rank: string | number | null;
  range_pos: string | number | null;
  robust_z: string | number | null;
  ret: string | number | null;
  beta: string | number | null;
  residual: string | number | null;
  fluctuation: string | number | null;
  multiple: string | number | null;
  units_per_hour: string | number | null;
  volume_ratio: string | number | null;
  scale: string | number | null;
  span_days: string | number | null;
  trust: string | number;
  events: EventsBody | string;
  name: string;
}

/** The `events` column: the extremes of the window and the run of moves. */
export interface EventsBody {
  low: { value: number; at: string } | null;
  high: { value: number; at: string } | null;
  streak: number;
}

/**
 * A queued row as Postgres returns it.
 *
 * The `body` column holds the claim the domain stores, so its content is the
 * caller's type: the repository hands it back as it found it.
 */
export interface InsightDbRow {
  id: string | number;
  item_id: string | number;
  pattern: string;
  score: string | number;
  body: unknown;
  fired_at: Date | string;
  window_end: Date | string;
}

/** What a channel received of one item: the last card and the cards of the day. */
export interface DeliveryStateDbRow {
  item_id: string | number;
  last_delivered: Date | string;
  delivered_today: string | number;
}

/** A digest signal of a guild. The statement admits the two price directions only. */
export interface DigestEchoDbRow {
  item_id: number;
  direction: 'up' | 'down';
  last_signal_at: Date;
}

/** The claim a row of the queue carries. */
export interface QueuedClaim {
  itemId: number;
  pattern: string;
  state: string;
  score: number;
  body: string;
  firedAt: Date;
  windowEnd: Date;
  cooldownMs: number;
}

export class InsightRepository {
  /** The features of one day, with the name of every item they belong to. */
  static async featuresFor(day: string, periods: string[]): Promise<FeatureDbRow[]> {
    const res = await query<FeatureDbRow>(
      `SELECT f.item_id, f.period, f.as_of, f.buckets, f.price, f.pct_rank, f.range_pos,
              f.robust_z, f.ret, f.beta, f.residual, f.fluctuation, f.multiple,
              f.units_per_hour, f.volume_ratio, f.scale, f.span_days, f.trust, f.events,
              i.name
       FROM item_features f
       JOIN items i ON i.item_id = f.item_id
       WHERE f.as_of = $1 AND f.method_version = 'v2' AND f.period = ANY($2::text[])
       ORDER BY f.item_id, f.period`,
      [day, periods],
    );

    return res.rows;
  }

  /** Whether the features of one day are stored. */
  static async hasFeatureDay(day: string, periods: string[]): Promise<boolean> {
    const res = await query<{ day: string }>(
      `SELECT 1 AS day FROM item_features
       WHERE as_of = $1 AND method_version = 'v2' AND period = ANY($2::text[]) LIMIT 1`,
      [day, periods],
    );
    return res.rows.length > 0;
  }

  /** Queue one claim, unless a claim of the same item and pattern was sent recently. */
  static async insertQueued(claim: QueuedClaim): Promise<boolean> {
    const res = await query(
      `INSERT INTO insights (item_id, pattern, state, score, body, fired_at, window_end)
       SELECT $1, $2, $3, $4, $5::jsonb, $6, $7
       WHERE NOT EXISTS (
         SELECT 1 FROM insights
         WHERE item_id = $1 AND pattern = $2 AND status = 'sent'
           AND sent_at > NOW() - make_interval(secs => $8::double precision / 1000)
       )
       ON CONFLICT (pattern, item_id) WHERE status = 'queued' DO NOTHING`,
      [
        claim.itemId,
        claim.pattern,
        claim.state,
        claim.score,
        claim.body,
        claim.firedAt,
        claim.windowEnd,
        claim.cooldownMs,
      ],
    );
    return (res.rowCount ?? 0) > 0;
  }

  /** The claims a channel has not received yet (`UNDELIVERED`). */
  static async undeliveredFor(channelId: string): Promise<InsightDbRow[]> {
    const res = await query<InsightDbRow>(
      `SELECT i.id, i.item_id, i.pattern, i.score, i.body, i.fired_at, i.window_end
       FROM insights i
       WHERE ${UNDELIVERED}
       ORDER BY i.score DESC, i.fired_at`,
      [channelId],
    );

    return res.rows;
  }

  /** The digest signals of a guild between two moments. */
  static async digestEchoes(guildId: string, from: Date, to: Date): Promise<DigestEchoDbRow[]> {
    const res = await query<DigestEchoDbRow>(
      `SELECT item_id, direction, last_signal_at FROM alert_cooldowns
       WHERE guild_id = $1::bigint AND direction IN ('up', 'down')
         AND last_signal_at >= $2 AND last_signal_at < $3`,
      [guildId, from, to],
    );

    return res.rows;
  }

  /** Record the delivery of these claims and flip the rows that were sent. */
  static async markDelivered(channelId: string, ids: string[]): Promise<void> {
    await query(
      `INSERT INTO insight_deliveries (insight_id, channel_id)
       SELECT unnest($1::bigint[]), $2
       ON CONFLICT DO NOTHING`,
      [ids, channelId],
    );
    await query(
      `UPDATE insights SET status = 'sent', sent_at = COALESCE(sent_at, NOW()), channel_id = COALESCE(channel_id, $1)
       WHERE id = ANY($2::bigint[]) AND status = 'queued'`,
      [channelId, ids],
    );
  }

  /** What a channel received: when it last heard about an item, and how many cards today. */
  static async deliveryState(channelId: string, dayStart: Date): Promise<DeliveryStateDbRow[]> {
    const res = await query<DeliveryStateDbRow>(
      `SELECT i.item_id,
              max(d.delivered_at) AS last_delivered,
              count(*) FILTER (WHERE d.delivered_at >= $2) AS delivered_today
       FROM insight_deliveries d
       JOIN insights i ON i.id = d.insight_id
       WHERE d.channel_id = $1
       GROUP BY i.item_id`,
      [channelId, dayStart],
    );

    return res.rows;
  }

  /** Drop the claims past the news horizon, and the sent rows past their retention. */
  static async expire(sentRetentionSeconds: number): Promise<number> {
    const queued = await query(
      `DELETE FROM insights WHERE status = 'queued' AND fired_at < NOW() - INTERVAL '${QUEUE_TTL}'`,
    );
    const sent = await query(
      `DELETE FROM insights WHERE status = 'sent' AND sent_at < NOW() - make_interval(secs => ${sentRetentionSeconds})`,
    );
    return (queued.rowCount ?? 0) + (sent.rowCount ?? 0);
  }

  /** How many claims a channel may still receive (`UNDELIVERED`). */
  static async pendingCount(channelId: string): Promise<number> {
    const res = await query<{ count: string }>(
      `SELECT count(*) AS count FROM insights i
       WHERE ${UNDELIVERED}`,
      [channelId],
    );
    return Number(res.rows[0]?.count ?? 0);
  }
}
