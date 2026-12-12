import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beat } from './heartbeat.js';

const dir = mkdtempSync(join(tmpdir(), 'dee-heartbeat-'));

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('beat', () => {
  it('stamps the file with the moment the cycle finished', () => {
    const file = join(dir, 'alive');

    beat(file, new Date('2026-11-15T12:00:00Z'));

    expect(readFileSync(file, 'utf8').trim()).toBe('2026-11-15T12:00:00.000Z');
  });

  it('does not throw when the file cannot be written, so a bad path is only a health signal', () => {
    expect(() => beat(join(dir, 'missing', 'alive'))).not.toThrow();
  });
});

describe('beat healthcheck ping', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('pings at most once per five minutes of beats', async () => {
    vi.stubEnv('BOT_HEALTHCHECK_URL', 'https://hc.example/ping');
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { beat: freshBeat } = await import('./heartbeat.js');
    const t0 = new Date('2026-12-12T00:00:00Z');
    const file = join(dir, 'alive');

    freshBeat(file, t0);
    freshBeat(file, new Date(t0.getTime() + 60_000));
    freshBeat(file, new Date(t0.getTime() + 299_000));
    freshBeat(file, new Date(t0.getTime() + 300_000));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledWith('https://hc.example/ping');
  });

  it('does not ping without a configured URL', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { beat: freshBeat } = await import('./heartbeat.js');

    freshBeat(join(dir, 'alive'), new Date('2026-12-12T00:00:00Z'));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('swallows a failed ping instead of failing the beat', async () => {
    vi.stubEnv('BOT_HEALTHCHECK_URL', 'https://hc.example/ping');
    const fetchMock = vi.fn(async () => {
      throw new Error('unreachable');
    });
    vi.stubGlobal('fetch', fetchMock);
    const { beat: freshBeat } = await import('./heartbeat.js');

    expect(() => freshBeat(join(dir, 'alive'), new Date('2026-12-12T00:00:00Z'))).not.toThrow();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});
