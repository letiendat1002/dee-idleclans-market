import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SITE = path.resolve(process.cwd(), 'site');

type JsonObject = Record<string, unknown>;

interface ArchiveItem {
  id: number;
  name: string;
  days: Array<{ day: string; close: number }>;
  storedDays: number;
  latest: {
    snapshotAt: string;
    sellPrice: number | null;
    sellUnits: number | null;
    buyOrder: number | null;
    buyUnits: number | null;
  } | null;
}

interface ArchiveData {
  generatedAt: string;
  source: string;
  window: { start: string; end: string; days: number };
  items: ArchiveItem[];
  marketPulse: Array<{
    day: string;
    dailyMedianReturn: number;
    contributors: number;
    methodVersion: string;
  }>;
}

function readJson(): ArchiveData {
  return JSON.parse(
    fs.readFileSync(path.join(SITE, 'assets/archive-data.json'), 'utf8'),
  ) as ArchiveData;
}

function utcDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

describe('X01 static archive assets', () => {
  const html = fs.readFileSync(path.join(SITE, 'archive.html'), 'utf8');
  const script = fs.readFileSync(path.join(SITE, 'assets/archive.js'), 'utf8');
  const css = fs.readFileSync(path.join(SITE, 'assets/archive.css'), 'utf8');
  const index = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const data = readJson();

  it('is a page reading only its static JSON data file', () => {
    expect(html).toContain('assets/archive.js');
    expect(html).toContain('assets/archive.css');
    expect(script).toContain("var DATA_URL = 'assets/archive-data.json';");
    expect(script.match(/fetch\(/g)).toHaveLength(1);
    expect(script).toContain('fetch(DATA_URL)');
    expect(script).not.toMatch(/XMLHttpRequest|\/api\b|api\.|https?:\/\//i);
    expect(html).not.toMatch(/<script[^>]*>[^<]*fetch|XMLHttpRequest|\/api\b/i);
    expect(script).not.toMatch(/id="[^"]*"[^>]*>\s*fetch/i);
  });

  it('is linked from the landing page and does not require a backend', () => {
    expect(index).toMatch(/href="archive\.html"/);
    expect(html).toContain('no public runtime API');
    expect(html).toContain('The page is a static read');
    expect(script).toContain('the static archive data file');
  });

  it('keeps the page free of Liquid or server-side query brackets', () => {
    expect(html).not.toContain('{{');
    expect(html).not.toContain('{%');
    expect(script).not.toContain('{{');
    expect(css).not.toContain('{{');
  });

  it('exports the allowlisted envelope and window', () => {
    expect(Object.keys(data).sort()).toEqual([
      'generatedAt',
      'items',
      'marketPulse',
      'source',
      'window',
    ]);
    expect(data.source).toBe('Idle Clans public market API');
    expect(Object.keys(data.window).sort()).toEqual(['days', 'end', 'start']);
    expect(data.window.days).toBe(45);

    const generated = new Date(data.generatedAt);
    expect(Number.isFinite(generated.getTime())).toBe(true);
    const expectedEnd = utcDay(
      new Date(
        Date.UTC(generated.getUTCFullYear(), generated.getUTCMonth(), generated.getUTCDate()) -
          86_400_000,
      ),
    );
    expect(data.window.end).toBe(expectedEnd);
    expect(
      new Date(data.window.start + 'T00:00:00Z') <= new Date(data.window.end + 'T00:00:00Z'),
    ).toBe(true);
    expect(data.items.length).toBeGreaterThan(0);
  });

  it('contains only daily sell-price closes and a separate snapshot per item', () => {
    const start = Date.parse(data.window.start + 'T00:00:00Z');
    const end = Date.parse(data.window.end + 'T00:00:00Z');
    const seenIds = new Set<number>();

    for (const item of data.items) {
      expect(Number.isSafeInteger(item.id) && item.id >= 0).toBe(true);
      expect(seenIds.has(item.id)).toBe(false);
      seenIds.add(item.id);
      expect(typeof item.name).toBe('string');
      expect(item.name.trim().length).toBeGreaterThan(0);
      expect(Object.keys(item).sort()).toEqual(['days', 'id', 'latest', 'name', 'storedDays']);
      expect(item.storedDays).toBe(item.days.length);
      expect(item.days.length).toBeGreaterThan(0);

      const seenDays = new Set<string>();
      let previous = '';
      for (const day of item.days) {
        expect(Object.keys(day).sort()).toEqual(['close', 'day']);
        expect(Number.isSafeInteger(day.close) && day.close > 0).toBe(true);
        expect(seenDays.has(day.day)).toBe(false);
        seenDays.add(day.day);
        const at = Date.parse(day.day + 'T00:00:00Z');
        expect(Number.isFinite(at)).toBe(true);
        expect(at).toBeGreaterThanOrEqual(start);
        expect(at).toBeLessThanOrEqual(end);
        expect(day.day > previous).toBe(true);
        previous = day.day;
      }

      if (item.latest !== null) {
        expect(Object.keys(item.latest).sort()).toEqual([
          'buyOrder',
          'buyUnits',
          'sellPrice',
          'sellUnits',
          'snapshotAt',
        ]);
        expect(Number.isFinite(new Date(item.latest.snapshotAt).getTime())).toBe(true);
        expect(
          item.latest.sellPrice === null ||
            (Number.isSafeInteger(item.latest.sellPrice) && item.latest.sellPrice > 0),
        ).toBe(true);
        expect(
          item.latest.buyOrder === null ||
            (Number.isSafeInteger(item.latest.buyOrder) && item.latest.buyOrder > 0),
        ).toBe(true);
        expect(
          item.latest.sellUnits === null ||
            (Number.isFinite(item.latest.sellUnits) && item.latest.sellUnits >= 0),
        ).toBe(true);
        expect(
          item.latest.buyUnits === null ||
            (Number.isFinite(item.latest.buyUnits) && item.latest.buyUnits >= 0),
        ).toBe(true);
      }
    }
  });

  it('keeps market pulse rows labelled as daily returns with contributors and method', () => {
    const start = Date.parse(data.window.start + 'T00:00:00Z');
    const end = Date.parse(data.window.end + 'T00:00:00Z');
    const seen = new Set<string>();
    let previous = '';
    for (const row of data.marketPulse) {
      expect(Object.keys(row).sort()).toEqual([
        'contributors',
        'dailyMedianReturn',
        'day',
        'methodVersion',
      ]);
      expect(seen.has(row.day)).toBe(false);
      seen.add(row.day);
      expect(row.day > previous).toBe(true);
      previous = row.day;
      const at = Date.parse(row.day + 'T00:00:00Z');
      expect(at).toBeGreaterThanOrEqual(start);
      expect(at).toBeLessThanOrEqual(end);
      expect(Number.isFinite(row.dailyMedianReturn)).toBe(true);
      expect(Number.isSafeInteger(row.contributors) && row.contributors >= 0).toBe(true);
      expect(row.methodVersion.trim().length).toBeGreaterThan(0);
    }
  });

  it('has no raw history or internal identifier fields in the public JSON', () => {
    const allowed = new Set([
      'generatedAt',
      'source',
      'window',
      'start',
      'end',
      'days',
      'items',
      'id',
      'name',
      'latest',
      'storedDays',
      'day',
      'close',
      'snapshotAt',
      'sellPrice',
      'sellUnits',
      'buyOrder',
      'buyUnits',
      'marketPulse',
      'dailyMedianReturn',
      'contributors',
      'methodVersion',
    ]);
    const forbidden = (name: string) =>
      /bid|open|high|low|sample|ask|depth|volume|tradeAvg|average/i.test(name);

    const visit = (value: unknown, trail: string): void => {
      if (Array.isArray(value)) {
        value.forEach((child, index) => visit(child, `${trail}[${index}]`));
        return;
      }
      if (!isObject(value)) return;
      for (const key of Object.keys(value)) {
        expect(allowed.has(key), `${trail}.${key}`).toBe(true);
        expect(forbidden(key), `${trail}.${key}`).toBe(false);
        visit(value[key], `${trail}.${key}`);
      }
    };
    visit(data, 'archive');
  });
});
