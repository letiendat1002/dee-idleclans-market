import { describe, it, expect } from 'vitest';

import type { Claim, Finding } from '../domain/insight/patterns.js';
import { renderHot, renderPublic } from './insightCard.js';
import { COLORS } from './theme.js';
import type { HotSubject, InsightSubject } from '../domain/insight/types.js';

/** The moment the pinned range_low card was found. */
const FOUND_AT = new Date('2026-11-08T12:00:00Z');

/** Every claim kind the renderer must carry. */
const KINDS: Claim['kind'][] = [
  'range_low',
  'range_high',
  'percentile',
  'isolated',
  'volume',
  'new_low',
  'new_high',
  'streak',
];

/** A subject for Iron ore, the item every pinned string names. */
function subject(overrides: Partial<InsightSubject> = {}): InsightSubject {
  return {
    name: 'Iron ore',
    period: '30d',
    windowDays: 30,
    price: 48,
    ret: -0.05,
    multiple: null,
    unitsPerHour: 100,
    rangePos: 0.04,
    pctRank: 0.04,
    ...overrides,
  };
}

/** The pattern each claim kind belongs to, so a fixture never lies about it. */
const PATTERNS: Record<Claim['kind'], Finding['pattern']> = {
  range_low: 'history_position',
  range_high: 'history_position',
  percentile: 'history_position',
  isolated: 'isolated_move',
  volume: 'volume_regime',
  new_low: 'timeline_event',
  new_high: 'timeline_event',
  streak: 'timeline_event',
};

/** A finding of one claim kind about Iron ore. */
function finding(kind: Claim['kind'], overrides: Partial<Finding> = {}): Finding {
  const value = kind === 'volume' ? 130 : kind === 'streak' ? 4 : 48;
  const claim: Claim = { kind, value, windowBuckets: 30, windowDays: 30 };
  return {
    itemId: 1,
    pattern: PATTERNS[kind],
    significance: 0.5,
    claim,
    foundAt: FOUND_AT,
    score: 0.5,
    ...overrides,
  };
}

/**
 * The card's text as one string: the title, then the description.
 *
 * The embed is the only transport, so the copy assertions read the string a
 * reader sees rather than a second renderer that no longer exists.
 */
function textOf(found: Finding, item: InsightSubject): string {
  const data = renderPublic(found, item).embeds[0]!.toJSON();
  return `${data.title}\n${data.description}`;
}

describe('the card text', () => {
  it('renders the pinned range_low card character for character', () => {
    expect(textOf(finding('range_low'), subject())).toBe(
      'Iron ore — 8 Nov\n' +
        '**Lowest trade average in 30 days**\n' +
        '**48g** trade average · in the bottom 4% of its 30-day price range',
    );
  });

  it('states a streak with its direction and length', () => {
    expect(textOf(finding('streak'), subject())).toBe(
      'Iron ore — 8 Nov\n' + '**Rose 4 days in a row**\n' + '**48g** trade average',
    );
  });

  it('names the top of the range when the price sits high in it', () => {
    expect(textOf(finding('range_high'), subject({ rangePos: 0.96 }))).toBe(
      'Iron ore — 8 Nov\n' +
        '**Highest trade average in 30 days**\n' +
        '**48g** trade average · in the top 4% of its 30-day price range',
    );
  });

  it('renders the pinned percentile card character for character', () => {
    expect(textOf(finding('percentile'), subject())).toBe(
      'Iron ore — 8 Nov\n' +
        '**Lowest 10% of its 30-day trade averages**\n' +
        '**48g** trade average · 96% of its 30-day trade averages were higher',
    );
  });

  it('renders the pinned volume card character for character', () => {
    const volume = finding('volume', {
      claim: { kind: 'volume', value: 130, windowBuckets: 6, windowDays: 6 },
    });

    expect(
      textOf(volume, subject({ buckets: 6, windowDays: 6, ret: -0.2, unitsPerHour: 130 })),
    ).toBe(
      'Iron ore — 8 Nov\n' +
        '**Trade average fell**\n' +
        '**48g** trade average · fell 20% · about 3,120 units a day over the previous six days',
    );
  });

  it('leads an isolated move with its absolute size, never a printed multiple', () => {
    const cases: Array<[number, string]> = [
      [2.6, 'larger than its usual daily move'],
      [8, 'far larger than its usual daily move'],
      [100, 'exceptionally larger than its usual daily move'],
    ];

    for (const [multiple, words] of cases) {
      const text = textOf(finding('isolated'), subject({ multiple, ret: -0.05 }));

      expect(text, `multiple ${multiple}`).toContain(`fell 5% · ${words}`);
      expect(text, `multiple ${multiple}`).not.toContain('×');
      expect(text, `multiple ${multiple}`).not.toContain(`${multiple}×`);
    }
  });

  it('keeps two decimals on a sub-1% isolated move instead of rounding it to zero', () => {
    const text = textOf(finding('isolated'), subject({ multiple: 50, ret: -0.0042 }));

    expect(text).toContain('fell 0.42%');
    expect(text).not.toContain('fell 0%');
  });

  it('renders three non-empty lines and no footer for every claim kind', () => {
    for (const kind of KINDS) {
      const lines = textOf(finding(kind), subject()).split('\n');

      expect(lines).toHaveLength(3);
      expect(lines.every((line) => line.length > 0)).toBe(true);
      expect(renderPublic(finding(kind), subject()).embeds[0]!.toJSON().footer).toBeUndefined();
    }
  });

  it('states a state claim with its duration and an event claim with its move', () => {
    const STATE: Claim['kind'][] = ['range_low', 'range_high', 'percentile'];
    const EVENT: Claim['kind'][] = ['isolated', 'volume', 'new_low', 'new_high', 'streak'];

    for (const kind of STATE) {
      const [, fact] = textOf(finding(kind), subject()).split('\n');
      expect(fact).toMatch(/^\*\*(Lowest|Highest)/);
      expect(fact).not.toContain('Iron ore');
    }
    for (const kind of EVENT) {
      const [, fact] = textOf(finding(kind), subject()).split('\n');
      expect(fact).toMatch(/^\*\*(Trade average|Reached|Rose|Fell)/);
      expect(fact).not.toContain('Iron ore');
    }
  });

  it('says weekly, never daily, on a yearly window and never claims 90 days', () => {
    const text = textOf(
      finding('range_low'),
      subject({ period: '1y', windowDays: 84, buckets: 13 }),
    );

    expect(text).toContain('weekly');
    expect(text).not.toContain('daily');
    expect(text).not.toContain('90');
  });

  it('keeps the day in the title and off the evidence, without leaking a null', () => {
    const text = textOf(finding('range_low'), subject({ price: null }));
    const [, , evidence] = text.split('\n');

    expect(text.split('\n')[0]).toBe('Iron ore — 8 Nov');
    expect(evidence).not.toContain('Nov');
    expect(text).not.toMatch(/null|NaN|undefined/);
  });

  it('leaves the percentile share out when the rank is unknown instead of inventing one', () => {
    const text = textOf(finding('percentile'), subject({ pctRank: undefined }));
    const [, , evidence] = text.split('\n');

    expect(text.split('\n')).toHaveLength(3);
    expect(evidence).not.toContain('%');
    expect(text).not.toMatch(/null|undefined/);
  });

  it('writes a fractional price with its separator and a zero without a space', () => {
    expect(textOf(finding('range_low'), subject({ price: 1234.5 }))).toContain('1,234.5g');

    const zero = textOf(finding('range_low'), subject({ price: 0 }));
    expect(zero).toContain('0g');
    expect(zero).not.toContain('0 g');
  });
});

describe('renderPublic', () => {
  it('names the item and the day its numbers describe in the title, with no footer', () => {
    const found = finding('range_low', { foundAt: new Date('2026-11-29T09:00:00Z') });
    const item = subject();
    const { embeds } = renderPublic(found, item);

    expect(embeds).toHaveLength(1);

    const data = embeds[0].toJSON();
    const lines = textOf(found, item).split('\n');

    expect(data.title).toBe('Iron ore — 29 Nov');
    expect(data.description).toBe(lines.slice(1).join('\n'));
    expect(data.footer).toBeUndefined();
  });
});

describe('the copy contract', () => {
  const BANNED = [
    'ask',
    'bid',
    'score',
    'pct',
    'z-score',
    'bucket_at',
    'method_version',
    'significance',
    'null',
    'NaN',
    'undefined',
    'Infinity',
    'buy',
    'sell',
    'invest',
    'profit',
    'should',
  ];

  const VIETNAMESE = /[àáảãạăâđêôơưÀÁẢÃẠĂÂĐÊÔƠƯ]/;

  it('renders no banned word, database name or Vietnamese diacritic for any kind', () => {
    for (const kind of KINDS) {
      const found = finding(kind);
      const item = subject();
      const data = renderPublic(found, item).embeds[0].toJSON();
      const text = [
        textOf(found, item),
        data.title,
        data.description,
        data.footer?.text,
        data.author?.name,
      ]
        .join('\n')
        .toLowerCase();

      for (const word of BANNED) expect(text).not.toContain(word.toLowerCase());
      expect(text).not.toMatch(VIETNAMESE);
    }
  });

  it('never says traded about a number that is not a volume claim', () => {
    for (const kind of KINDS) {
      const body = textOf(finding(kind), subject());

      if (kind === 'volume') expect(body).toContain('a day');
      else expect(body).not.toContain('traded');
    }
  });
});

describe('the copy a published card ships', () => {
  /** A Vietnamese letter, in either case: the card is written in English. */
  const VIETNAMESE = /[ăâđêôơưĂÂĐÊÔƠƯàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/;

  /** A word that turns a fact into advice. */
  const ADVICE = /\b(buy|sell now|should|recommend|advice|profit|guaranteed|best time)\b/i;

  /** A card the engine can publish: the claims it carries and the subject of each. */
  interface Card {
    name: string;
    claims: Array<[Finding, InsightSubject]>;
  }

  /** One card per pattern, plus the card that carries two claims. */
  const CARDS: Card[] = [
    { name: 'history_position, range_low', claims: [[finding('range_low'), subject()]] },
    {
      name: 'history_position, range_high',
      claims: [[finding('range_high'), subject({ rangePos: 0.96 })]],
    },
    {
      name: 'isolated_move',
      claims: [[finding('isolated'), subject({ multiple: 2.6 })]],
    },
    {
      name: 'volume_regime',
      claims: [[finding('volume'), subject({ ret: -0.2, unitsPerHour: 130 })]],
    },
    { name: 'timeline_event, new_low', claims: [[finding('new_low'), subject()]] },
    { name: 'timeline_event, streak', claims: [[finding('streak'), subject()]] },
    {
      name: 'two claims',
      claims: [
        [finding('range_low'), subject()],
        [finding('isolated'), subject({ multiple: 2.6 })],
      ],
    },
  ];

  /**
   * Every string a published card shows the reader.
   *
   * The title, the description, the footer and the author line are the whole
   * card, so a word that hides in any of them is caught. A card may carry more
   * than one claim -- the preview posts a day's claims in one message -- so the
   * strings of every claim are read together.
   */
  function cardText(card: Card): string {
    return card.claims
      .map(([found, item]) => {
        const data = renderPublic(found, item).embeds[0].toJSON();
        return [
          data.title ?? '',
          data.description ?? '',
          data.footer?.text ?? '',
          data.author?.name ?? '',
        ].join('\n');
      })
      .join('\n');
  }

  it.each(CARDS)('speaks no Vietnamese in the $name card', (card) => {
    expect(cardText(card)).not.toMatch(VIETNAMESE);
  });

  it.each(CARDS)('gives no advice in the $name card', (card) => {
    expect(cardText(card)).not.toMatch(ADVICE);
  });
});

describe('a price is said once', () => {
  it('does not repeat a price the headline already carries', () => {
    for (const kind of KINDS) {
      const body = textOf(finding(kind), subject());

      expect(body.split('48g').length - 1, kind).toBe(1);
    }
  });
});

describe('renderHot', () => {
  /** A hot subject for Iron ore with its daily context attached. */
  function hotSubject(overrides: Partial<HotSubject> = {}): HotSubject {
    return {
      name: 'Iron ore',
      foundAt: FOUND_AT,
      price: 115,
      ret: 0.08,
      robustZ: 54,
      windowMinutes: 15,
      context: { tradeAvg: 48, rangePos: 0.04, windowDays: 30 },
      ...overrides,
    };
  }

  it('titles the card with the minute and states the sell price move', () => {
    const data = renderHot(hotSubject()).embeds[0].toJSON();

    expect(data.title).toBe('Iron ore — 12:00 UTC');
    expect(data.description).toContain('**Sell price rose**');
    expect(data.description).toContain(
      '**115g** sell price · up 8% in 15 minutes · far larger than its usual 15-minute move',
    );
    expect(data.description).toContain('<:');
    expect(data.description).toContain(
      '-# trade avg 48g · in the bottom 4% of its 30-day price range',
    );
    expect(data.description).not.toMatch(/\bask\b|\bbid\b/i);
  });

  it('never prints the robust z as a price multiple, however large it is', () => {
    const data = renderHot(hotSubject({ robustZ: 100 })).embeds[0].toJSON();

    expect(data.description).toContain('far larger than its usual 15-minute move');
    expect(data.description).not.toContain('×');
    expect(data.description).not.toContain('100');
  });

  it('prints the bucket the subject was read on, never a re-typed width', () => {
    const data = renderHot(hotSubject({ windowMinutes: 60 })).embeds[0].toJSON();

    expect(data.description).toContain('up 8% in 1 hour · far larger than its usual 1-hour move');
  });

  it('reads a falling sell price in the past tense', () => {
    const data = renderHot(hotSubject({ ret: -0.05, robustZ: -3.2 })).embeds[0].toJSON();

    expect(data.description).toContain('**Sell price fell**');
    expect(data.description).toContain('down 5% in 15 minutes');
  });

  it('omits the context line when no daily feature row exists', () => {
    const data = renderHot(hotSubject({ context: null })).embeds[0].toJSON();

    expect(data.description?.split('\n')).toHaveLength(2);
    expect(data.description).not.toContain('trade avg');
  });

  it('stays in the brand colour and speaks no advice', () => {
    const data = renderHot(hotSubject()).embeds[0].toJSON();

    expect(data.color).toBe(COLORS.brand);
    const text = `${data.title ?? ''} ${data.description ?? ''}`;
    expect(text).not.toMatch(/\b(buy|invest|profit|should|recommend|forecast|guaranteed)\b/i);
  });
});
