import { describe, it, expect, vi, beforeEach } from 'vitest';

const { queryMock, warnMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  warnMock: vi.fn(),
}));

vi.mock('../db/pool.js', () => ({ query: queryMock, pool: { connect: vi.fn() } }));
vi.mock('../utils/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: warnMock, error: vi.fn() }),
}));

import { recordCommand, recordGuilds } from './BotStats.js';

const NOON = new Date('2026-12-02T12:00:00Z');

type Call = [string, unknown[]];

// The SQL text is compared without its layout: line breaks and letter case are
// formatting, not behaviour, so the assertion must not fail over them.
const sqlText = (sql: string): string => sql.replace(/\s+/g, ' ').trim().toLowerCase();

beforeEach(() => {
  queryMock.mockReset();
  warnMock.mockReset();
  queryMock.mockResolvedValue({ rows: [] });
});

describe('recordGuilds', () => {
  it('upserts the count of the UTC day', async () => {
    await recordGuilds(1, NOON);

    const [[sql, params]] = queryMock.mock.calls as Call[];
    expect(sqlText(sql)).toContain('insert into bot_daily');
    expect(sqlText(sql)).toContain(
      sqlText('ON CONFLICT (day) DO UPDATE SET guilds = excluded.guilds'),
    );
    expect(params).toEqual(['2026-12-02', 1]);
  });

  it('puts an evening UTC timestamp in the same day', async () => {
    await recordGuilds(3, new Date('2026-12-02T23:59:00Z'));
    const [[, params]] = queryMock.mock.calls as Call[];
    expect(params[0]).toBe('2026-12-02');
  });
});

describe('recordCommand', () => {
  it('increments the counter without touching the guild count', () => {
    recordCommand(NOON);

    const [[sql, params]] = queryMock.mock.calls as Call[];
    expect(sqlText(sql)).toContain(
      sqlText('ON CONFLICT (day) DO UPDATE SET commands = bot_daily.commands + 1'),
    );
    // Only an assignment changes the count; a column list may name `guilds`.
    expect(sqlText(sql)).not.toMatch(/guilds\s*=/);
    expect(params).toEqual(['2026-12-02']);
  });

  it('does not throw when the write fails', async () => {
    queryMock.mockRejectedValue(new Error('db down'));

    expect(() => recordCommand(NOON)).not.toThrow();
    await Promise.resolve();
    expect(warnMock).toHaveBeenCalledWith('Command not counted', { error: expect.any(Error) });
  });
});
