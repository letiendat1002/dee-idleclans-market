/**
 * One finding, one body, two transports.
 *
 * A finding says what the market did; it carries no price, no item name and no
 * window, so the caller builds an `InsightSubject` from `item_features` and the
 * catalogue and hands it in. The card is the item and the day its numbers
 * describe as the title, then two lines: the fact shaped by the claim, and the
 * evidence behind it.
 *
 * The module is pure: no clock, no database, no network. Every number it prints
 * is one the subject already carries, so no line invents a share or a window.
 */
import { EmbedBuilder } from 'discord.js';

import { COLORS, ICONS, brandAuthor, formatMoney, formatUtcDayMonth } from './theme.js';
import type { Period } from '../domain/market.js';
import type { Finding } from '../domain/insight/patterns.js';
import type { HotSubject, InsightSubject } from '../domain/insight/types.js';

/** Gold and counts, grouped the way the game writes them: `1,234.5`. */
const NUMBER = new Intl.NumberFormat('en-GB');

/** A multiple the reader reads as a multiple, not a division: `2.4`. */
const MULTIPLE = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });

/** Hours in a day, to turn an hourly rate into the daily rate line 2 prints. */
const HOURS_PER_DAY = 24;

/** Days in a week, to read a weekly window as weeks instead of days. */
const DAYS_PER_WEEK = 7;

const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
] as const;

/** `six days`, because the volume baseline reads as prose, not a figure. */
function numberWord(value: number): string {
  const rounded = Math.round(value);
  return rounded >= 0 && rounded < NUMBER_WORDS.length ? NUMBER_WORDS[rounded] : String(rounded);
}

/**
 * A gold amount: `48g`, `1,234.5g`, never `0 g`.
 *
 * A trade average is a mean of whole-price trades, so it is often fractional;
 * `formatMoney` rounds by design because it formats a price a player can type,
 * and the plan pins the fraction (`1,234.5g`). This path keeps it.
 */
function gold(value: number): string {
  return NUMBER.format(value) + 'g';
}

/** `1 day`, `37 days`: the window in its own unit, never a bare number. */
function countLabel(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The window in the unit its buckets are actually measured in.
 *
 * A `1y` window is weekly buckets, so it reads as weeks rather than as days that
 * could be mistaken for daily points (Review Focus 4).
 */
function windowUnit(subject: InsightSubject): {
  count: number;
  one: 'day' | 'week';
  many: 'days' | 'weeks';
} {
  if (subject.period === '1y') {
    return { count: Math.round(subject.windowDays / DAYS_PER_WEEK), one: 'week', many: 'weeks' };
  }
  return { count: Math.round(subject.windowDays), one: 'day', many: 'days' };
}

/** A share of a range or a history, rounded to a whole percent. */
function percent(share: number): number {
  return Math.round(share * 100);
}

/** The direction of the last move, as the past tense an event is written in. */
function direction(ret: number | null): 'rose' | 'fell' | 'moved' {
  if (ret === null || ret === 0) return 'moved';
  return ret > 0 ? 'rose' : 'fell';
}

/**
 * The weekly-bucket note.
 *
 * A `1y` window is weekly buckets, so the copy says weekly and never claims the
 * daily unit the buckets do not have (Review Focus 4).
 */
function bucketUnit(period: Period): string {
  return period === '1y' ? ' · weekly buckets' : '';
}

/** Exhaustiveness guard: a claim kind without a headline fails here, not as a blank line. */
function assertNever(value: never): never {
  throw new Error(`unhandled claim kind: ${String(value)}`);
}

/** Line 1: the fact, shaped by the claim. A state leads with its duration, an event with its move. */
function headline(finding: Finding, subject: InsightSubject): string {
  const { kind } = finding.claim;
  const { count, one, many } = windowUnit(subject);

  switch (kind) {
    case 'range_low':
      return `**Lowest in ${countLabel(count, one, many)}**`;
    case 'range_high':
      return `**Highest in ${countLabel(count, one, many)}**`;
    case 'percentile':
      return `**Lowest 10% in ${countLabel(count, one, many)}**`;
    case 'new_low':
      return `**Reached its ${count}-${one} low**`;
    case 'new_high':
      return `**Reached its ${count}-${one} high**`;
    case 'streak': {
      const run = Math.abs(Math.round(finding.claim.value));
      const verb = finding.claim.value > 0 ? 'Rose' : 'Fell';
      return `**${verb} ${countLabel(run, one, many)} in a row**`;
    }
    case 'isolated':
    case 'volume':
      return `**Trade average ${direction(subject.ret)}**`;
    default:
      return assertNever(kind);
  }
}

/**
 * Line 2: the evidence behind the fact -- the price, then the share or
 * multiple, or the volume baseline an event was measured against.
 */
function evidence(finding: Finding, subject: InsightSubject): string {
  const { kind } = finding.claim;
  const { count, one, many } = windowUnit(subject);
  const parts: string[] = [];

  // The unit travels with the number: a bare 48g under "Lowest in 30 days" reads as an ask.
  if (subject.price !== null) parts.push(`**${gold(subject.price)}** trade average`);

  if (kind === 'volume') {
    const rate =
      subject.unitsPerHour === null
        ? null
        : `${NUMBER.format(subject.unitsPerHour * HOURS_PER_DAY)} a day`;
    const span = `over the previous ${numberWord(count)} ${count === 1 ? one : many}`;
    const baseline = [rate, span].filter((part): part is string => part !== null).join(' ');
    if (baseline.length > 0) parts.push(baseline);
  } else if (kind === 'percentile') {
    if (subject.pctRank !== null && subject.pctRank !== undefined) {
      parts.push(`${percent(1 - subject.pctRank)}% of its ${count}-${one} prices were higher`);
    }
  } else if (kind === 'isolated') {
    if (subject.multiple !== null)
      parts.push(`${MULTIPLE.format(subject.multiple)}× its usual move`);
  } else if (kind === 'range_low' || kind === 'range_high') {
    if (subject.rangePos !== null && subject.rangePos !== undefined) {
      const position =
        subject.rangePos <= 0.5
          ? `bottom ${percent(subject.rangePos)}% of its ${count}-${one} range`
          : `top ${percent(1 - subject.rangePos)}% of its ${count}-${one} range`;
      parts.push(position);
    }
  }

  return parts.join(' · ') + bucketUnit(subject.period);
}

/** The finding as one public embed: the item and day as the title, the fact and its evidence below. */
export function renderPublic(
  finding: Finding,
  subject: InsightSubject,
): { embeds: EmbedBuilder[] } {
  const embed = new EmbedBuilder()
    .setColor(COLORS.brand)
    .setAuthor(brandAuthor(null))
    .setTitle(`${subject.name} — ${formatUtcDayMonth(finding.foundAt)}`)
    .setDescription(`${headline(finding, subject)}\n${evidence(finding, subject)}`);

  return { embeds: [embed] };
}

/** The clock time a hot card was read at, in the title's own unit. */
function utcClock(at: Date): string {
  const hours = String(at.getUTCHours()).padStart(2, '0');
  const minutes = String(at.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes} UTC`;
}

/** The evidence line of a hot card: the sell price, the move, and its usual size. */
function hotEvidence(subject: HotSubject): string {
  const icon = subject.ret >= 0 ? ICONS.up : ICONS.down;
  const move = subject.ret >= 0 ? 'up' : 'down';
  const pct = MULTIPLE.format(Math.abs(subject.ret * 100));
  const multiple = MULTIPLE.format(Math.abs(subject.robustZ));
  return `${icon} **${formatMoney(subject.price)}** sell price · ${move} ${pct}% in 15 minutes · ${multiple}× its usual 15-minute move`;
}

/** The trade-average context line of a hot card, when a feature row exists. */
function hotContext(subject: HotSubject): string | null {
  const context = subject.context;
  if (context === null) return null;

  const head = `-# trade avg ${formatMoney(context.tradeAvg)}`;
  if (context.rangePos === null) return head;

  const share =
    context.rangePos <= 0.5
      ? `bottom ${percent(context.rangePos)}%`
      : `top ${percent(1 - context.rangePos)}%`;
  return `${head} · ${share} of its ${context.windowDays}-day range`;
}

/** The hot finding as one public embed: item and minute as the title, fact, evidence, context. */
export function renderHot(subject: HotSubject): { embeds: EmbedBuilder[] } {
  const lines = [`**Sell price ${direction(subject.ret)}**`, hotEvidence(subject)];
  const context = hotContext(subject);
  if (context !== null) lines.push(context);

  const embed = new EmbedBuilder()
    .setColor(COLORS.brand)
    .setAuthor(brandAuthor(null))
    .setTitle(`${subject.name} — ${utcClock(subject.foundAt)}`)
    .setDescription(lines.join('\n'));

  return { embeds: [embed] };
}
