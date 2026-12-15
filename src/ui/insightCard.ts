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
import type { Finding } from '../domain/insight/patterns.js';
import type { HotSubject, InsightSubject } from '../domain/insight/types.js';

/** Gold and counts, grouped the way the game writes them: `1,234.5`. */
const NUMBER = new Intl.NumberFormat('en-GB');

/** A percent size the reader reads at a glance: `2.4`, `8`. */
const MULTIPLE = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });

/** A sub-1% move in two decimals, so a small move never rounds to a flat `0%`. */
const PCT_SMALL = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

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

/** A share of a range or a history, rounded to a whole percent. */
function percent(share: number): number {
  return Math.round(share * 100);
}

/**
 * Where the price sits in its range: `in the bottom 4%`, `at the bottom`,
 * `in the top 4%`, `at the top`.
 *
 * A share that rounds to zero percent is printed as the edge it is: "bottom
 * 0%" reads as a missing number, not as the lowest price.
 */
function rangeShare(rangePos: number): string {
  if (rangePos <= 0.5) {
    const pct = percent(rangePos);
    return pct === 0 ? 'at the bottom' : `in the bottom ${pct}%`;
  }
  const pct = percent(1 - rangePos);
  return pct === 0 ? 'at the top' : `in the top ${pct}%`;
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
function usualDailyMove(multiple: number): string {
  if (multiple >= EXCEPTIONAL_MULTIPLE) return 'exceptionally larger than its usual daily move';
  if (multiple >= FAR_MULTIPLE) return 'far larger than its usual daily move';
  return 'larger than its usual daily move';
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

/** Exhaustiveness guard: a claim kind without a headline fails here, not as a blank line. */
function assertNever(value: never): never {
  throw new Error(`unhandled claim kind: ${String(value)}`);
}

/** Line 1: the fact, shaped by the claim. A state leads with its duration, an event with its move. */
function headline(finding: Finding, subject: InsightSubject): string {
  const { kind } = finding.claim;
  const days = Math.round(subject.windowDays);

  switch (kind) {
    case 'range_low':
      return `**Lowest trade average in ${countLabel(days, 'day', 'days')}**`;
    case 'range_high':
      return `**Highest trade average in ${countLabel(days, 'day', 'days')}**`;
    case 'percentile':
      return `**Lowest 10% of its ${days}-day trade averages**`;
    case 'new_low':
      return `**Reached its ${days}-day low**`;
    case 'new_high':
      return `**Reached its ${days}-day high**`;
    case 'streak': {
      const run = Math.abs(Math.round(finding.claim.value));
      const verb = finding.claim.value > 0 ? 'Rose' : 'Fell';
      return `**${verb} ${countLabel(run, 'day', 'days')} in a row**`;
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
  const days = Math.round(subject.windowDays);
  const parts: string[] = [];

  // The unit travels with the number: a bare 48g under "Lowest trade average" reads as an ask.
  if (subject.price !== null) parts.push(`**${gold(subject.price)}** trade average`);

  if (kind === 'isolated') {
    const moved = moveClause(subject.ret);
    if (moved !== null) parts.push(moved);
    if (subject.multiple !== null) parts.push(usualDailyMove(subject.multiple));
  } else if (kind === 'range_low' || kind === 'range_high') {
    if (subject.rangePos !== null && subject.rangePos !== undefined) {
      parts.push(`${rangeShare(subject.rangePos)} of its ${days}-day price range`);
    }
  }

  return parts.join(' · ');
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

  return `${head} · ${rangeShare(context.rangePos)} of its ${context.windowDays}-day price range`;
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
