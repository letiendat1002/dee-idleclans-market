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

/** A percent size the reader reads at a glance: `2.4`, `8`. */
const MULTIPLE = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });

/** A sub-1% move in two decimals, so a small move never rounds to a flat `0%`. */
const PCT_SMALL = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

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

/** A return as the percent a reader compares moves by: `5`, `0.42`. */
function pctText(ret: number): string {
  const pct = Math.abs(ret * 100);
  return (pct < 1 ? PCT_SMALL : MULTIPLE).format(pct);
}

/** The move's size in its own unit: `fell 5%`, or null when there was no move. */
function moveClause(ret: number | null): string | null {
  if (ret === null || ret === 0) return null;
  return `${direction(ret)} ${pctText(ret)}%`;
}

/** Where an isolated-move multiple saturates into words: bands, never a printed ratio. */
const FAR_MULTIPLE = 5;

/** The band above {@link FAR_MULTIPLE}: a multiple past this is exceptional, however far past. */
const EXCEPTIONAL_MULTIPLE = 15;

/**
 * How much larger than usual an isolated move was, in words.
 *
 * The multiple is sigmas of the item's own market-adjusted fluctuation, so
 * printing it as `100×` reads as a price multiplied a hundredfold. The band
 * saturates: the absolute move carries the magnitude, the words carry only
 * that the move was unusual -- and for what, its usual daily move.
 */
function usualDailyMove(multiple: number, one: 'day' | 'week'): string {
  const usual = one === 'day' ? 'daily' : 'weekly';
  if (multiple >= EXCEPTIONAL_MULTIPLE) return `exceptionally larger than its usual ${usual} move`;
  if (multiple >= FAR_MULTIPLE) return `far larger than its usual ${usual} move`;
  return `larger than its usual ${usual} move`;
}

/** The hot bucket as a span: `15 minutes`, or `1 hour` for an hourly bucket. */
function bucketSpan(minutes: number): string {
  return minutes === 60 ? '1 hour' : `${minutes} minutes`;
}

/** The hot bucket as an adjective: `15-minute`, or `1-hour` for an hourly bucket. */
function bucketWord(minutes: number): string {
  return minutes === 60 ? '1-hour' : `${minutes}-minute`;
}

/**
 * How much larger than usual a hot move was, in words.
 *
 * The robust z is sigmas against the item's trailing bucket returns, not a
 * multiple of the price or of the move, so it is never printed as one. A hot
 * card only exists once the detector's bar has passed, so the wording is the
 * far band by construction -- no precision the baseline cannot support. The
 * bucket width arrives on the subject from the detector's own constant, so
 * the card prints the bucket the move was read on, never a re-typed one.
 */
function usualHotMove(minutes: number): string {
  return `far larger than its usual ${bucketWord(minutes)} move`;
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
      return `**Lowest trade average in ${countLabel(count, one, many)}**`;
    case 'range_high':
      return `**Highest trade average in ${countLabel(count, one, many)}**`;
    case 'percentile':
      return `**Lowest 10% of its ${count}-${one} trade averages**`;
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
 * Line 2: the evidence behind the fact -- the price, then the move's size or
 * the share, and the volume baseline an event was measured against.
 */
function evidence(finding: Finding, subject: InsightSubject): string {
  const { kind } = finding.claim;
  const { count, one, many } = windowUnit(subject);
  const parts: string[] = [];

  // The unit travels with the number: a bare 48g under "Lowest trade average" reads as an ask.
  if (subject.price !== null) parts.push(`**${gold(subject.price)}** trade average`);

  if (kind === 'volume') {
    const moved = moveClause(subject.ret);
    if (moved !== null) parts.push(moved);
    const rate =
      subject.unitsPerHour === null
        ? null
        : `about ${NUMBER.format(Math.round(subject.unitsPerHour * HOURS_PER_DAY))} units a day`;
    const span = `over the previous ${numberWord(count)} ${count === 1 ? one : many}`;
    const baseline = [rate, span].filter((part): part is string => part !== null).join(' ');
    if (baseline.length > 0) parts.push(baseline);
  } else if (kind === 'percentile') {
    if (subject.pctRank !== null && subject.pctRank !== undefined) {
      parts.push(
        `${percent(1 - subject.pctRank)}% of its ${count}-${one} trade averages were higher`,
      );
    }
  } else if (kind === 'isolated') {
    const moved = moveClause(subject.ret);
    if (moved !== null) parts.push(moved);
    if (subject.multiple !== null) parts.push(usualDailyMove(subject.multiple, one));
  } else if (kind === 'range_low' || kind === 'range_high') {
    if (subject.rangePos !== null && subject.rangePos !== undefined) {
      const position =
        subject.rangePos <= 0.5
          ? `in the bottom ${percent(subject.rangePos)}% of its ${count}-${one} price range`
          : `in the top ${percent(1 - subject.rangePos)}% of its ${count}-${one} price range`;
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
  return `${icon} **${formatMoney(subject.price)}** sell price · ${move} ${pctText(subject.ret)}% in ${bucketSpan(subject.windowMinutes)} · ${usualHotMove(subject.windowMinutes)}`;
}

/** The trade-average context line of a hot card, when a feature row exists. */
function hotContext(subject: HotSubject): string | null {
  const context = subject.context;
  if (context === null) return null;

  const head = `-# trade avg ${formatMoney(context.tradeAvg)}`;
  if (context.rangePos === null) return head;

  const share =
    context.rangePos <= 0.5
      ? `in the bottom ${percent(context.rangePos)}%`
      : `in the top ${percent(1 - context.rangePos)}%`;
  return `${head} · ${share} of its ${context.windowDays}-day price range`;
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
