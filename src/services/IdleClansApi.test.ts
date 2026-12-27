import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { logger, cacheGet, cacheSet, consumeBudget } = vi.hoisted(() => {
  process.env.IDLECLANS_CLIENT_ID = 'client-1';
  process.env.IDLECLANS_API_BASE = 'https://api.test';
  return {
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    cacheGet: vi.fn(),
    cacheSet: vi.fn(),
    consumeBudget: vi.fn(),
  };
});

vi.mock('../utils/logger.js', () => ({ createLogger: () => logger }));
vi.mock('../cache/CacheService.js', () => ({
  cacheService: { get: cacheGet, set: cacheSet, consumeBudget },
}));

import {
  get,
  getBuildVersions,
  getPriceAveragesCached,
  getPriceAveragesCachedOnly,
  getOfferBookCached,
  getTradePulseCached,
  getPricesLatest,
  IdleClansApiError,
} from './IdleClansApi.js';

const fetchMock = vi.fn();

/** A fetch response stub. */
function response(
  body: unknown,
  init: { ok?: boolean; status?: number; headers?: Record<string, string> } = {},
): {
  ok: boolean;
  status: number;
  headers: Headers;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
} {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    headers: new Headers(init.headers),
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('IdleClansApi.get', () => {
  it('requests the path with the client id and a timeout signal', async () => {
    fetchMock.mockResolvedValue(response({ ok: true }));

    const body = await get<{ ok: boolean }>('/X');

    expect(body).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.test/X');
    expect(init.headers).toEqual({ Accept: 'application/json', ClientId: 'client-1' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('throws a typed error with the status and the rate-limit headers', async () => {
    fetchMock.mockResolvedValue(
      response('too many', {
        ok: false,
        status: 429,
        headers: {
          'X-RateLimit-Limit': '50',
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': '60',
        },
      }),
    );

    const error = (await get('/X').catch((err: unknown) => err)) as IdleClansApiError;

    expect(error).toBeInstanceOf(IdleClansApiError);
    expect(error.status).toBe(429);
    expect(error.rateLimit).toEqual({ limit: 50, remaining: 0, reset: 60 });
    expect(logger.error).toHaveBeenCalled();
  });

  it('reports a null rate limit when the headers are absent', async () => {
    fetchMock.mockResolvedValue(response('boom', { ok: false, status: 500 }));

    const error = (await get('/X').catch((err: unknown) => err)) as IdleClansApiError;

    expect(error.rateLimit).toBeNull();
  });
});

describe('IdleClansApi endpoints', () => {
  it('keys the latest prices by item id', async () => {
    fetchMock.mockResolvedValue(
      response([
        { itemId: 46, lowestSellPrice: 3_389, highestBuyPrice: 3_340 },
        { itemId: 0, lowestSellPrice: 15, highestBuyPrice: 11 },
      ]),
    );

    const prices = await getPricesLatest();

    expect(Object.keys(prices).sort()).toEqual(['0', '46']);
    expect(prices['46'].lowestSellPrice).toBe(3_389);
    expect(prices['0'].highestBuyPrice).toBe(11);
  });

  it('reads the latest build version', async () => {
    fetchMock.mockResolvedValue(response({ latestBuildVersion: '1.6800' }));

    const build = await getBuildVersions();

    expect(build.latestBuildVersion).toBe('1.6800');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.test/Configuration/build-versions');
  });
});

const comprehensiveFetchedAt = Date.parse('2026-11-21T07:00:00Z');
const comprehensiveAverages = { avg1d: 100, avg7d: 110, avg30d: 120, tradeVolume1d: 5 };
const comprehensiveBook = {
  asks: [
    { price: 100, units: 5 },
    { price: 101, units: 11 },
  ],
  bids: [{ price: 95, units: 7 }],
};
const comprehensiveSnapshot = {
  schemaVersion: 2,
  averages: comprehensiveAverages,
  book: comprehensiveBook,
  fetchedAt: comprehensiveFetchedAt,
};
const comprehensivePayload = {
  averagePrice1Day: 100,
  averagePrice7Days: 110,
  averagePrice30Days: 120,
  tradeVolume1Day: 5,
  lowestSellPricesWithVolume: [
    { key: 101, value: 11 },
    { key: 100, value: 5 },
  ],
  highestBuyPricesWithVolume: [{ key: 95, value: 7 }],
};

describe('IdleClansApi.getPriceAveragesCached', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-21T07:00:00Z'));
    cacheGet.mockResolvedValue(null);
    cacheSet.mockResolvedValue(undefined);
    consumeBudget.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers from the comprehensive cache without calling upstream', async () => {
    cacheGet.mockResolvedValue(comprehensiveSnapshot);

    const averages = await getPriceAveragesCached(46);

    expect(averages).toEqual(comprehensiveAverages);
    expect(cacheGet).toHaveBeenCalledWith('dee:comprehensive:46');
    expect(cacheGet).not.toHaveBeenCalledWith('dee:averages:46');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches once and caches the comprehensive snapshot', async () => {
    fetchMock.mockResolvedValue(response(comprehensivePayload));

    const averages = await getPriceAveragesCached(46);

    expect(averages).toEqual(comprehensiveAverages);
    expect(cacheSet).toHaveBeenCalledWith('dee:comprehensive:46', comprehensiveSnapshot, 300);
  });

  it('answers null instead of throwing when upstream fails', async () => {
    fetchMock.mockResolvedValue(response('down', { ok: false, status: 503 }));

    await expect(getPriceAveragesCached(46)).resolves.toBeNull();
  });

  it('spends the shared averages budget before calling upstream', async () => {
    consumeBudget.mockResolvedValue(false);
    fetchMock.mockResolvedValue(response(comprehensivePayload));

    await expect(getPriceAveragesCached(46)).resolves.toBeNull();

    expect(consumeBudget).toHaveBeenCalledWith('averages', 20, 60_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads cached averages only and never spends the upstream budget', async () => {
    cacheGet.mockResolvedValue(comprehensiveSnapshot);

    await expect(getPriceAveragesCachedOnly(46)).resolves.toEqual(comprehensiveAverages);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(consumeBudget).not.toHaveBeenCalled();
  });

  it('returns null for a cache-only miss without calling upstream', async () => {
    cacheGet.mockResolvedValue(null);

    await expect(getPriceAveragesCachedOnly(46)).resolves.toBeNull();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(consumeBudget).not.toHaveBeenCalled();
  });

  it('answers null once the shared budget is spent, without calling upstream', async () => {
    fetchMock.mockResolvedValue(response(comprehensivePayload));
    for (let index = 0; index < 20; index += 1) await getPriceAveragesCached(1_000 + index);
    consumeBudget.mockResolvedValue(false);
    fetchMock.mockClear();

    const averages = await getPriceAveragesCached(2_000);

    expect(averages).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches again after the shared budget is available', async () => {
    consumeBudget.mockResolvedValueOnce(false);
    await expect(getPriceAveragesCached(2_000)).resolves.toBeNull();

    consumeBudget.mockResolvedValueOnce(true);
    fetchMock.mockResolvedValue(response(comprehensivePayload));

    await expect(getPriceAveragesCached(2_000)).resolves.toMatchObject({ avg1d: 100 });
  });
});

describe('IdleClansApi.getOfferBookCached', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-21T07:00:00Z'));
    cacheGet.mockResolvedValue(null);
    cacheSet.mockResolvedValue(undefined);
    consumeBudget.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches the comprehensive payload once and returns the book with its fetch time', async () => {
    fetchMock.mockResolvedValue(response(comprehensivePayload));

    await expect(getOfferBookCached(46)).resolves.toEqual({
      book: comprehensiveBook,
      fetchedAt: comprehensiveFetchedAt,
    });

    expect(cacheSet).toHaveBeenCalledWith('dee:comprehensive:46', comprehensiveSnapshot, 300);
    expect(consumeBudget).toHaveBeenCalledWith('averages', 20, 60_000);
  });

  it('returns the cached book and fetch time without calling upstream', async () => {
    cacheGet.mockResolvedValue(comprehensiveSnapshot);

    await expect(getOfferBookCached(46)).resolves.toEqual({
      book: comprehensiveBook,
      fetchedAt: comprehensiveFetchedAt,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(consumeBudget).not.toHaveBeenCalled();
  });

  it('shares the cached snapshot with the averages reader', async () => {
    cacheGet.mockResolvedValue(comprehensiveSnapshot);

    const book = await getOfferBookCached(46);
    const averages = await getPriceAveragesCached(46);

    expect(book?.book).toEqual(comprehensiveBook);
    expect(averages).toEqual(comprehensiveAverages);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches once when both readers miss', async () => {
    let stored: unknown = null;
    cacheGet.mockImplementation(async () => stored);
    cacheSet.mockImplementation(async (_key: string, value: unknown) => {
      stored = value;
    });
    fetchMock.mockResolvedValue(response(comprehensivePayload));

    await getOfferBookCached(46);
    await getPriceAveragesCached(46);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cacheSet).toHaveBeenCalledTimes(1);
  });

  it('answers null when upstream fails', async () => {
    fetchMock.mockResolvedValue(response('down', { ok: false, status: 503 }));

    await expect(getOfferBookCached(46)).resolves.toBeNull();
  });

  it('answers null when the shared budget is spent', async () => {
    consumeBudget.mockResolvedValue(false);
    fetchMock.mockResolvedValue(response(comprehensivePayload));

    await expect(getOfferBookCached(46)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails closed on a malformed book but keeps the averages readable', async () => {
    fetchMock.mockResolvedValue(
      response({ ...comprehensivePayload, highestBuyPricesWithVolume: 'not-an-array' }),
    );

    await expect(getOfferBookCached(46)).resolves.toEqual({
      book: null,
      fetchedAt: comprehensiveFetchedAt,
    });
    expect(cacheSet).toHaveBeenCalledWith(
      'dee:comprehensive:46',
      { ...comprehensiveSnapshot, book: null },
      300,
    );

    cacheGet.mockResolvedValue(cacheSet.mock.calls[0]?.[1] as unknown);
    await expect(getPriceAveragesCached(46)).resolves.toEqual(comprehensiveAverages);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps a valid book even when no averages are published', async () => {
    fetchMock.mockResolvedValue(
      response({
        lowestSellPricesWithVolume: [{ key: 138, value: 5 }],
        highestBuyPricesWithVolume: [{ key: 134, value: 2 }],
      }),
    );

    await expect(getOfferBookCached(46)).resolves.toEqual({
      book: { asks: [{ price: 138, units: 5 }], bids: [{ price: 134, units: 2 }] },
      fetchedAt: comprehensiveFetchedAt,
    });
    expect(cacheSet).toHaveBeenCalledWith(
      'dee:comprehensive:46',
      {
        schemaVersion: 2,
        averages: null,
        book: { asks: [{ price: 138, units: 5 }], bids: [{ price: 134, units: 2 }] },
        fetchedAt: comprehensiveFetchedAt,
      },
      300,
    );

    cacheGet.mockResolvedValue(cacheSet.mock.calls[0]?.[1] as unknown);
    await expect(getPriceAveragesCached(46)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keys the cache and upstream URL by the real item id 0', async () => {
    fetchMock.mockResolvedValue(response(comprehensivePayload));

    await getOfferBookCached(0);

    expect(cacheGet).toHaveBeenCalledWith('dee:comprehensive:0');
    expect(cacheSet.mock.calls[0]?.[0]).toBe('dee:comprehensive:0');
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.test/PlayerMarket/items/prices/latest/comprehensive/0',
    );
  });
});

describe('IdleClansApi comprehensive cache validation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-21T07:00:00Z'));
    cacheGet.mockResolvedValue(null);
    cacheSet.mockResolvedValue(undefined);
    consumeBudget.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['a wrong schema version', { ...comprehensiveSnapshot, schemaVersion: 1 }],
    ['a zero fetched time', { ...comprehensiveSnapshot, fetchedAt: 0 }],
    [
      'a malformed book',
      { ...comprehensiveSnapshot, book: { asks: [{ price: 138, units: 1.5 }], bids: [] } },
    ],
    [
      'a malformed average field',
      { ...comprehensiveSnapshot, averages: { ...comprehensiveAverages, avg1d: '100' } },
    ],
  ])('treats %s in the cache as a miss and refetches', async (_label, cached) => {
    cacheGet.mockResolvedValue(cached);
    fetchMock.mockResolvedValue(response(comprehensivePayload));

    await expect(getPriceAveragesCached(46)).resolves.toEqual(comprehensiveAverages);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cacheSet).toHaveBeenCalledWith('dee:comprehensive:46', comprehensiveSnapshot, 300);
  });

  it('refetches the book when the cached book is malformed', async () => {
    cacheGet.mockResolvedValue({
      ...comprehensiveSnapshot,
      book: { asks: [], bids: [{ price: 134, units: 1.5 }] },
    });
    fetchMock.mockResolvedValue(response(comprehensivePayload));

    await expect(getOfferBookCached(46)).resolves.toEqual({
      book: comprehensiveBook,
      fetchedAt: comprehensiveFetchedAt,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('answers null to the cache-only reader for an invalid envelope without fetching', async () => {
    cacheGet.mockResolvedValue({ ...comprehensiveSnapshot, schemaVersion: 1 });

    await expect(getPriceAveragesCachedOnly(46)).resolves.toBeNull();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(consumeBudget).not.toHaveBeenCalled();
  });

  it('keeps a cached malformed-book snapshot for the depth card without fetching', async () => {
    cacheGet.mockResolvedValue({ ...comprehensiveSnapshot, book: null });

    await expect(getOfferBookCached(46)).resolves.toEqual({
      book: null,
      fetchedAt: comprehensiveFetchedAt,
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const pulseFetchedAt = Date.parse('2026-11-21T07:00:00Z');
const pulsePayload = {
  '0': {
    itemId: 0,
    tradeVolume: 300,
    lastTradeTimestamp: '2026-11-21T06:30:00Z',
    maxTradePrice: 90,
    averagePrice: 1,
    prices: [1],
    volumes: [1],
  },
  '8': {
    itemId: 8,
    tradeVolume: 500,
    lastTradeTimestamp: '2026-11-21T07:00:00Z',
    maxTradePrice: 120,
  },
};
const pulseSnapshot = {
  schemaVersion: 1,
  mostTraded: [
    { itemId: 8, tradeVolume: 500, maxTradePrice: 120 },
    { itemId: 0, tradeVolume: 300, maxTradePrice: 90 },
  ],
  highestPriced: [
    { itemId: 8, tradeVolume: 500, maxTradePrice: 120 },
    { itemId: 0, tradeVolume: 300, maxTradePrice: 90 },
  ],
  itemsTraded: 2,
  totalUnits: 800,
  latestTradeAt: Date.parse('2026-11-21T07:00:00Z'),
  fetchedAt: pulseFetchedAt,
};

describe('IdleClansApi.getTradePulseCached', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(pulseFetchedAt);
    cacheGet.mockResolvedValue(null);
    cacheSet.mockResolvedValue(undefined);
    consumeBudget.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers from a valid period cache without spending the budget', async () => {
    cacheGet.mockResolvedValue(pulseSnapshot);

    await expect(getTradePulseCached('7d')).resolves.toEqual(pulseSnapshot);

    expect(cacheGet).toHaveBeenCalledWith('dee:tradepulse:7d');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(consumeBudget).not.toHaveBeenCalled();
  });

  it.each([
    ['1d', 120],
    ['7d', 600],
    ['30d', 1800],
    ['1y', 7200],
  ])('uses the summary URL and TTL for %s', async (period, ttl) => {
    fetchMock.mockResolvedValue(response(pulsePayload));

    await expect(getTradePulseCached(period as '1d' | '7d' | '30d' | '1y')).resolves.toEqual(
      pulseSnapshot,
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `https://api.test/PlayerMarket/items/prices/summary?period=${period}`,
    );
    expect(consumeBudget).toHaveBeenCalledWith('tradePulse', 10, 60_000);
    expect(cacheSet).toHaveBeenCalledWith(`dee:tradepulse:${period}`, pulseSnapshot, ttl);
  });

  it('treats an invalid cache entry as a miss and refetches', async () => {
    cacheGet.mockResolvedValue({ ...pulseSnapshot, schemaVersion: 2 });
    fetchMock.mockResolvedValue(response(pulsePayload));

    await expect(getTradePulseCached('1d')).resolves.toEqual(pulseSnapshot);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('trade pulse cache entry ignored', { period: '1d' });
  });

  it('treats a cache entry with a truncated ranking as a miss and refetches', async () => {
    cacheGet.mockResolvedValue({
      ...pulseSnapshot,
      mostTraded: pulseSnapshot.mostTraded.slice(0, 1),
    });
    fetchMock.mockResolvedValue(response(pulsePayload));

    await expect(getTradePulseCached('1d')).resolves.toEqual(pulseSnapshot);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('trade pulse cache entry ignored', { period: '1d' });
  });

  it('spends the shared budget before fetching and answers null when it is spent', async () => {
    consumeBudget.mockResolvedValue(false);
    fetchMock.mockResolvedValue(response(pulsePayload));

    await expect(getTradePulseCached('30d')).resolves.toBeNull();

    expect(consumeBudget).toHaveBeenCalledWith('tradePulse', 10, 60_000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('trade summary skipped: the minute budget is spent', {
      period: '30d',
    });
  });

  it.each([429, 500, 503])(
    'answers null and does not cache when upstream returns %s',
    async (status) => {
      fetchMock.mockResolvedValue(response('down', { ok: false, status }));

      await expect(getTradePulseCached('7d')).resolves.toBeNull();

      expect(cacheSet).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith('trade summary unavailable', {
        period: '7d',
        error: expect.stringContaining(String(status)),
      });
    },
  );

  it('answers null and does not cache a summary missing a trade field', async () => {
    fetchMock.mockResolvedValue(
      response({ ...pulsePayload, '8': { ...pulsePayload['8'], tradeVolume: undefined } }),
    );

    await expect(getTradePulseCached('7d')).resolves.toBeNull();

    expect(cacheSet).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('trade summary malformed', { period: '7d' });
  });

  it('answers null when the request throws', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));

    await expect(getTradePulseCached('1y')).resolves.toBeNull();

    expect(logger.warn).toHaveBeenCalledWith('trade summary unavailable', {
      period: '1y',
      error: 'network down',
    });
  });

  it('still fetches and answers when every Redis operation throws', async () => {
    cacheGet.mockRejectedValue(new Error('redis down'));
    consumeBudget.mockRejectedValue(new Error('redis down'));
    cacheSet.mockRejectedValue(new Error('redis down'));
    fetchMock.mockResolvedValue(response(pulsePayload));

    await expect(getTradePulseCached('30d')).resolves.toEqual(pulseSnapshot);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('trade pulse cache read unavailable', {
      period: '30d',
      error: 'redis down',
    });
    expect(logger.warn).toHaveBeenCalledWith(
      'trade pulse budget check unavailable; allowing the fetch',
      {
        period: '30d',
        error: 'redis down',
      },
    );
    expect(logger.warn).toHaveBeenCalledWith('trade pulse cache write unavailable', {
      period: '30d',
      error: 'redis down',
    });
  });
});
