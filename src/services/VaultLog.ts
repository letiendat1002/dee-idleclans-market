/**
 * The clan vault: the channels that follow a clan, and the clan-log entries
 * that were already posted.
 *
 * Two tables, one owner. `vault_channels` is one row per (guild, channel,
 * clan) that asked for the vault of a clan; `vault_events` is the dedupe
 * table of the clan log, one row per entry the game published, keyed by a
 * hash of the member, the message and the moment. The table keeps only the
 * non-identifying facts (kind, item, quantity, tiers, moment); the member name
 * and the raw line are read from the live log when a post is built.
 *
 * The dedupe table is per clan and not per channel: one fetch of a clan log
 * serves every channel that follows that clan, and the same entry the game
 * publishes again on the next poll never posts twice.
 *
 * Every statement of the three tables lives in the vault repository; this
 * service parses the clan log and shapes the rows.
 */
import { createHash } from 'node:crypto';
import {
  VaultRepository,
  type VaultChannelDbRow,
  type VaultEventDbRow,
} from '../repositories/vault.repository.js';
import { createLogger } from '../utils/logger.js';
import { DeeError, ErrCodes } from '../utils/errors.js';
import type { ClanLogEntry } from './IdleClansApi.js';

const logger = createLogger('VAULT');

/** The most channels one guild may follow with the clan vault. */
export const MAX_VAULT_CHANNELS_PER_GUILD = 5;

/** The kinds a clan-log line can have in the vault. */
export const VAULT_EVENT_KINDS = ['deposit', 'withdraw', 'move', 'other'] as const;

/** The kind of a clan-log line in the vault. */
export type VaultEventKind = (typeof VAULT_EVENT_KINDS)[number];

/** One channel that follows the vault of a clan. */
export interface VaultSubscription {
  guildId: string;
  channelId: string;
  clanName: string;
  createdAt: Date;
  lastPostedAt: Date | null;
}

/** One entry of the clan log, parsed. */
export interface VaultEvent {
  clanName: string;
  eventKey: string;
  memberUsername: string;
  message: string;
  kind: VaultEventKind;
  itemName: string;
  quantity: number;
  fromTier: number | null;
  toTier: number | null;
  happenedAt: Date;
}

/** One stored event of the vault: the non-identifying facts kept in the database. */
export interface VaultStoredEvent {
  clanName: string;
  eventKey: string;
  kind: VaultEventKind;
  itemName: string;
  quantity: number;
  fromTier: number | null;
  toTier: number | null;
  happenedAt: Date;
}

/** A clan-log line the vault understands. */
export interface ParsedVaultLine {
  kind: 'deposit' | 'withdraw' | 'move';
  itemName: string;
  quantity: number;
  fromTier: number | null;
  toTier: number | null;
}

/** One item's net movement in one vault tier over the recorded window. */
export interface VaultTierItem {
  itemName: string;
  net: number;
}

/** The recorded net change of one vault tier, capped to the items that matter. */
export interface VaultTier {
  tier: number;
  items: VaultTierItem[];
  omitted: number;
}

/** The net change recorded for a clan, and the moment the record starts. */
export interface VaultRollup {
  since: Date | null;
  tiers: VaultTier[];
}

/** The most items one tier line prints before it counts the rest. */
const MAX_TIER_ITEMS = 3;

/**
 * `USERNAME added 300710x Gold (tier 2).` and the older `USERNAME added 300710x Gold.`
 *
 * The tier sits at the end of the line, so the item is read lazily and the
 * tier suffix is anchored: an item name may carry parentheses of its own.
 */
const DEPOSIT_RE = /^added (\d+)x (.+?)(?: \(tier (\d+)\))?\.$/;

/** `USERNAME withdrew 5x Gold from tier 2.` and the older `USERNAME withdrew 5x Gold.` */
const WITHDRAW_RE = /^withdrew (\d+)x (.+?)(?: from tier (\d+))?\.$/;

/** `USERNAME moved 5x Gold from tier 1 to tier 2.` */
const MOVE_RE = /^moved (\d+)x (.+?) from tier (\d+) to tier (\d+)\.$/;

/** Turn a stored timestamp into a date. */
function toDate(value: Date | string | null): Date {
  if (value === null || value === undefined) return new Date(0);
  return value instanceof Date ? value : new Date(value);
}

/** Turn a stored row into the row the callers use. */
function toSubscription(row: VaultChannelDbRow): VaultSubscription {
  return {
    guildId: String(row.guild_id),
    channelId: String(row.channel_id),
    clanName: row.clan_name,
    createdAt: toDate(row.created_at),
    lastPostedAt: row.last_post_at ? toDate(row.last_post_at) : null,
  };
}

/** Turn a stored row into the non-identifying event the callers use. */
function toStoredEvent(row: VaultEventDbRow): VaultStoredEvent {
  return {
    clanName: row.clan_name,
    eventKey: row.event_key,
    kind: row.kind as VaultEventKind,
    itemName: row.item_name ?? '',
    quantity: row.quantity ?? 0,
    fromTier: row.from_tier,
    toTier: row.to_tier,
    happenedAt: toDate(row.happened_at),
  };
}

/**
 * The line without the name of the member in front of it.
 *
 * The game writes the member in front of every line, and the member of the
 * entry is the author. The name of the entry wins over the name in the text,
 * so the prefix is cut with it and, when the two disagree, with the first word
 * of the line.
 */
function stripAuthor(message: string, memberUsername: string): string {
  const prefix = `${memberUsername} `;
  if (message.startsWith(prefix)) return message.slice(prefix.length);

  const space = message.indexOf(' ');
  return space === -1 ? message : message.slice(space + 1);
}

/**
 * The tier numbers a clan-log line names: `(tier 1)` on a deposit, `from tier 1`
 * on a withdrawal, `from tier 1 to tier 2` on a move.
 *
 * The suffix is anchored: an item name may carry parentheses of its own.
 */
export function parseVaultTiers(message: string): {
  fromTier: number | null;
  toTier: number | null;
} {
  const match = /\s*(?:\(tier (\d+)\)|from tier (\d+) to tier (\d+)|from tier (\d+))\.?\s*$/.exec(
    message,
  );
  if (!match) return { fromTier: null, toTier: null };
  if (match[1] !== undefined) return { fromTier: null, toTier: Number(match[1]) };
  if (match[2] !== undefined) {
    return { fromTier: Number(match[2]), toTier: Number(match[3]) };
  }
  return { fromTier: Number(match[4]), toTier: null };
}

/**
 * Read a clan-log line.
 *
 * Returns null for a line the vault does not care about, such as a member who
 * joined the clan.
 */
export function parseVaultLine(message: string, memberUsername: string): ParsedVaultLine | null {
  const line = stripAuthor(message ?? '', memberUsername ?? '').trim();
  const tiers = parseVaultTiers(line);

  const move = MOVE_RE.exec(line);
  if (move) return { kind: 'move', quantity: Number(move[1]), itemName: move[2], ...tiers };

  const deposit = DEPOSIT_RE.exec(line);
  if (deposit)
    return { kind: 'deposit', quantity: Number(deposit[1]), itemName: deposit[2], ...tiers };

  const withdraw = WITHDRAW_RE.exec(line);
  if (withdraw) {
    return { kind: 'withdraw', quantity: Number(withdraw[1]), itemName: withdraw[2], ...tiers };
  }

  return null;
}

/**
 * Whether a line the parser could not read still looks like a vault line.
 *
 * A line about the vault that the bot cannot read is a gap in the parser and
 * not a line to drop: it is logged with its length, never its raw text.
 */
export function looksLikeVaultLine(message: string): boolean {
  return /\b(added|withdrew|moved)\b/.test(message ?? '');
}

/** The key of an entry: a hash of the non-identifying facts and moment. */
export function eventKey(
  clanName: string,
  kind: VaultEventKind,
  itemName: string,
  quantity: number,
  fromTier: number | null,
  toTier: number | null,
  happenedAt: Date,
): string {
  return createHash('sha256')
    .update(
      [
        clanName,
        kind,
        itemName,
        String(quantity),
        fromTier === null ? '' : String(fromTier),
        toTier === null ? '' : String(toTier),
        happenedAt.toISOString(),
      ].join('|'),
    )
    .digest('hex');
}

/** Read one entry of the clan log, or null when it is not a vault entry. */
function toParsedEvent(clanName: string, entry: ClanLogEntry): VaultEvent | null {
  const message = entry?.message ?? '';
  const memberUsername = entry?.memberUsername ?? '';
  const parsed = parseVaultLine(message, memberUsername);
  if (!parsed) return null;

  const happenedAt = new Date(entry?.timestamp ?? '');
  if (Number.isNaN(happenedAt.getTime())) return null;

  return {
    clanName,
    eventKey: eventKey(
      clanName,
      parsed.kind,
      parsed.itemName,
      parsed.quantity,
      parsed.fromTier,
      parsed.toTier,
      happenedAt,
    ),
    memberUsername,
    message,
    kind: parsed.kind,
    itemName: parsed.itemName,
    quantity: parsed.quantity,
    fromTier: parsed.fromTier,
    toTier: parsed.toTier,
    happenedAt,
  };
}

export class VaultLog {
  /**
   * Subscribe a channel to the vault of a clan.
   *
   * Subscribing the same channel for the same clan twice changes nothing. A
   * guild may follow at most `MAX_VAULT_CHANNELS_PER_GUILD` channels; the
   * sixth is refused with a message the caller can show.
   */
  static async subscribe(
    guildId: string,
    channelId: string,
    clanName: string,
  ): Promise<VaultSubscription> {
    const existing = await VaultLog.listSubscriptions(guildId);

    const known = existing.find((row) => row.channelId === channelId && row.clanName === clanName);
    if (known) return known;

    const channels = new Set(existing.map((row) => row.channelId));
    if (channels.size >= MAX_VAULT_CHANNELS_PER_GUILD) {
      throw new DeeError(
        `A server can subscribe at most ${MAX_VAULT_CHANNELS_PER_GUILD} channels to the clan vault. Remove one first.`,
        'E1',
        ErrCodes.INVALID_INPUT,
      );
    }

    await VaultRepository.addChannel(guildId, channelId, clanName);

    const rows = (await VaultRepository.readSubscription(guildId, channelId, clanName)).map(
      toSubscription,
    );
    return (
      rows[0] ?? {
        guildId,
        channelId,
        clanName,
        createdAt: new Date(),
        lastPostedAt: null,
      }
    );
  }

  /**
   * Unsubscribe one channel from the vault of a clan and return how many rows went.
   *
   * The guild is part of the condition: the vault of another guild is none of
   * the caller's business.
   */
  static async unsubscribe(guildId: string, channelId: string, clanName: string): Promise<number> {
    return VaultRepository.removeChannel(guildId, channelId, clanName);
  }

  /**
   * Remove every row of one channel in one guild.
   *
   * The notifier deletes a subscription it can prove is gone; scoping the
   * statement by guild means a channel id from another guild can never be
   * deleted by mistake.
   */
  static async removeChannel(guildId: string, channelId: string): Promise<number> {
    return VaultRepository.removeChannelOfGuild(guildId, channelId);
  }

  /** Remove every row of a channel, whatever guild or clan it belonged to. */
  static async removeChannelById(channelId: string): Promise<number> {
    return VaultRepository.removeChannelById(channelId);
  }

  /** Return the channels of a guild that follow a clan vault. */
  static async listSubscriptions(guildId: string): Promise<VaultSubscription[]> {
    const rows = await VaultRepository.listSubscriptions(guildId);

    return rows.map(toSubscription);
  }

  /** Return the names of every clan a guild or a channel follows. */
  static async listClans(): Promise<string[]> {
    const rows = await VaultRepository.listClans();

    return rows.map((row) => row.clan_name);
  }

  /** Return every channel that follows the vault of one clan. */
  static async listTargetsForClan(clanName: string): Promise<VaultSubscription[]> {
    const rows = await VaultRepository.listTargetsForClan(clanName);

    return rows.map(toSubscription);
  }

  /** Parse one fetched clan log into the events the vault understands, oldest first. */
  static parseClanLog(clanName: string, entries: ClanLogEntry[]): VaultEvent[] {
    const events: VaultEvent[] = [];

    for (const entry of entries ?? []) {
      const event = toParsedEvent(clanName, entry);
      if (!event) {
        if (looksLikeVaultLine(entry?.message ?? '')) {
          logger.warn('clan vault line not understood', {
            clanName,
            messageLength: (entry?.message ?? '').length,
          });
        }
        continue;
      }
      events.push(event);
    }

    return events.sort((left, right) => left.happenedAt.getTime() - right.happenedAt.getTime());
  }

  /**
   * Record the entries of a clan log that nobody posted yet.
   *
   * Only the non-identifying facts are persisted; the member name and the raw
   * message of the live log build the post and are never stored. Entries older
   * than `since` are left out, as are entries already in the table. The return
   * value holds the parsed live events of the inserted rows.
   */
  static async recordEvents(
    clanName: string,
    liveEvents: VaultEvent[],
    since: Date,
  ): Promise<VaultEvent[]> {
    const events = liveEvents.filter((event) => event.happenedAt.getTime() >= since.getTime());
    if (events.length === 0) return [];

    const byKey = new Map(events.map((event) => [event.eventKey, event]));
    const rows = await VaultRepository.insertEvents(
      clanName,
      events.map((event) => ({
        eventKey: event.eventKey,
        kind: event.kind,
        itemName: event.itemName,
        quantity: event.quantity,
        fromTier: event.fromTier,
        toTier: event.toTier,
        happenedAt: event.happenedAt,
      })),
    );

    return rows
      .map((row) => byKey.get(row.event_key))
      .filter((event): event is VaultEvent => event !== undefined)
      .sort((left, right) => left.happenedAt.getTime() - right.happenedAt.getTime());
  }

  /**
   * Record the entries of a clan log that nobody posted yet.
   *
   * The parsed events carry the live member name and raw message for display;
   * the table keeps only the non-identifying columns and the event key.
   */
  static async recordNewEvents(
    clanName: string,
    entries: ClanLogEntry[],
    since: Date,
  ): Promise<VaultEvent[]> {
    return VaultLog.recordEvents(clanName, VaultLog.parseClanLog(clanName, entries), since);
  }

  /**
   * Delete the events older than the given number of days and return how many
   * were removed.
   *
   * The game keeps fourteen days of the clan log, so an event older than that
   * can never be posted again.
   */
  /**
   * The newest entries of one clan, oldest first, at most `limit`.
   *
   * `/vault recent` reads the live game clan log for the line text, so the
   * stored rows never need the member name or raw message.
   */
  static recentFromLog(clanName: string, entries: ClanLogEntry[], limit: number): VaultEvent[] {
    return VaultLog.parseClanLog(clanName, entries)
      .sort((left, right) => {
        const byTime = right.happenedAt.getTime() - left.happenedAt.getTime();
        return byTime !== 0 ? byTime : right.eventKey.localeCompare(left.eventKey);
      })
      .slice(0, Math.max(0, limit))
      .reverse();
  }

  /**
   * The net change recorded for one clan, per vault tier.
   *
   * It sums the entries the bot has stored, never a balance: the game
   * publishes deltas only, so `since` is the oldest entry the table still
   * holds and the caller labels the block with it.
   */
  static async rollup(clanName: string): Promise<VaultRollup> {
    // Stored rows hold the tier columns; the caps and ordering are applied
    // here so the embed stays a single query.
    const rows = await VaultRepository.rollupRows(clanName);
    if (rows.length === 0) return { since: null, tiers: [] };

    const byTier = new Map<number, Map<string, number>>();
    const add = (tier: number | null, itemName: string, amount: number): void => {
      if (tier === null || amount === 0) return;
      const items = byTier.get(tier) ?? new Map<string, number>();
      items.set(itemName, (items.get(itemName) ?? 0) + amount);
      byTier.set(tier, items);
    };

    for (const row of rows) {
      const fromTier = row.from_tier;
      const toTier = row.to_tier;
      const quantity = row.quantity ?? 0;
      const itemName = row.item_name ?? '';

      if (row.kind === 'deposit') add(toTier, itemName, quantity);
      else if (row.kind === 'withdraw') add(fromTier, itemName, -quantity);
      else if (row.kind === 'move') {
        add(fromTier, itemName, -quantity);
        add(toTier, itemName, quantity);
      }
    }

    const tiers: VaultTier[] = [...byTier.entries()]
      .sort(([left], [right]) => left - right)
      .map(([tier, items]) => {
        const sorted = [...items.entries()]
          .filter(([, net]) => net !== 0)
          .sort(
            ([leftName, leftNet], [rightName, rightNet]) =>
              Math.abs(rightNet) - Math.abs(leftNet) || leftName.localeCompare(rightName),
          );
        const shown = sorted.slice(0, MAX_TIER_ITEMS).map(([itemName, net]) => ({ itemName, net }));
        return { tier, items: shown, omitted: sorted.length - shown.length };
      })
      .filter((tier) => tier.items.length > 0);

    const since = rows.reduce((oldest, row) => {
      const moment = toDate(row.happened_at);
      return moment < oldest ? moment : oldest;
    }, toDate(rows[0].happened_at));

    return { since, tiers };
  }

  /**
   * The events of one clan that a channel has not been given yet, oldest first.
   *
   * The `since` bound is the subscription's `created_at`: a channel that
   * subscribes today is never handed the log from before it subscribed.
   */
  static async undeliveredFor(
    clanName: string,
    channelId: string,
    since: Date,
  ): Promise<VaultStoredEvent[]> {
    const rows = await VaultRepository.undeliveredFor(clanName, since, channelId);

    return rows.map(toStoredEvent);
  }

  /**
   * Record that a channel accepted these events, so the next tick skips them.
   */
  static async markDelivered(
    clanName: string,
    eventKeys: string[],
    channelId: string,
  ): Promise<void> {
    if (eventKeys.length === 0) return;

    await VaultRepository.markDelivered(clanName, eventKeys, channelId);
  }

  /** Record that a channel accepted a post, so `/vault list` can show it. */
  static async markPosted(guildId: string, channelId: string, clanName: string): Promise<void> {
    await VaultRepository.markPosted(guildId, channelId, clanName);
  }

  static async pruneOlderThanDays(days: number): Promise<number> {
    const deleted = await VaultRepository.pruneEvents(days);
    await VaultRepository.pruneDeliveries();

    logger.info('clan vault events pruned', { deleted, days });

    return deleted;
  }
}
