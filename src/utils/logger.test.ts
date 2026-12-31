import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { createLogger, sanitizeLogText } from './logger.js';

let logSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetModules();
  delete process.env.LOG_LEVEL;
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('logger', () => {
  it('formats level, tag, message and JSON metadata', () => {
    createLogger('TAG').info('hello', { a: 1 });

    expect(logSpy).toHaveBeenCalledTimes(1);
    const line = String(logSpy.mock.calls[0][0]);
    expect(line).toMatch(/^\[\d{4}-\d{2}-\d{2}T/);
    expect(line).toContain('[INFO] [TAG] hello {"a":1}');
  });

  it('omits the metadata suffix when there is none', () => {
    createLogger('TAG').info('hello');

    expect(String(logSpy.mock.calls[0][0])).toMatch(/\[INFO\] \[TAG\] hello$/);
  });

  it('suppresses debug at the default info level', () => {
    createLogger('TAG').debug('hidden');

    expect(logSpy).not.toHaveBeenCalled();
  });

  it('routes warn and error to their console streams', () => {
    const logger = createLogger('TAG');
    logger.warn('w');
    logger.error('e');

    expect(String(warnSpy.mock.calls[0][0])).toContain('[WARN] [TAG] w');
    expect(String(errorSpy.mock.calls[0][0])).toContain('[ERROR] [TAG] e');
  });

  it('emits debug when LOG_LEVEL is debug', async () => {
    process.env.LOG_LEVEL = 'debug';
    const { createLogger: freshFactory } = await import('./logger.js');

    freshFactory('TAG').debug('visible');

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(String(logSpy.mock.calls[0][0])).toContain('[DEBUG] [TAG] visible');
  });

  it('redacts identifiers, contact details and payloads from a log line', () => {
    const logger = createLogger('TAG');
    logger.warn('failed for <@123456789012345678> user@example.com https://example.test/a', {
      userId: '123456789012345678',
      email: 'user@example.com',
      guildId: '999',
      error: new Error('bad request for user@example.com'),
      nested: { content: 'secret', channelId: '123' },
      body: 'raw response body',
    });

    const line = String(warnSpy.mock.calls[0][0]);
    expect(line).not.toContain('123456789012345678');
    expect(line).not.toContain('user@example.com');
    expect(line).not.toContain('example.test');
    expect(line).not.toContain('secret');
    expect(line).toContain('"userId":"[redacted]"');
    expect(line).toContain('"email":"[redacted]"');
    expect(line).toContain('"content":"[redacted]"');
    expect(line).toContain('"body":"[redacted]"');
    expect(line).toContain('"error":{"name":"Error","message":"[redacted]"}');
  });

  it('drops nested Discord-style error and response payloads', () => {
    const error = Object.assign(new Error('discord said no'), {
      rawError: { message: 'token for 123456789012345678', requestBody: { content: 'secret' } },
    });
    createLogger('TAG').error('request failed', { error, response: { body: 'secret' } });

    const line = String(errorSpy.mock.calls[0][0]);
    expect(line).not.toContain('secret');
    expect(line).not.toContain('123456789012345678');
    expect(line).toContain('"error":{"name":"Error","message":"[redacted]"}');
    expect(line).toContain('"response":"[redacted]"');
  });

  it('drops personal text that is not an identifier from error fields and free-text metadata', () => {
    const error = new Error('Alice asked about her divorce in district 7');
    error.name = 'AlicePersonalNote';
    error.stack = 'AlicePersonalNote: Alice asked about her divorce in district 7';
    createLogger('TAG').error('request failed', {
      error,
      reason: 'Alice said she lives near district 7',
      stack: 'Alice asked about her divorce',
    });

    const line = String(errorSpy.mock.calls[0][0]);
    expect(line).not.toContain('Alice');
    expect(line).not.toContain('divorce');
    expect(line).not.toContain('district');
    expect(line).toContain('"error":{"name":"Error","message":"[redacted]"}');
    expect(line).toContain('"reason":"[redacted]"');
    expect(line).toContain('"stack":"[redacted]"');
  });

  it('redacts a free-form error string instead of keeping its message', () => {
    createLogger('TAG').warn('request failed', { error: 'Alice asked about her divorce' });

    const line = String(warnSpy.mock.calls[0][0]);
    expect(line).not.toContain('Alice');
    expect(line).not.toContain('divorce');
    expect(line).toContain('"error":"[redacted]"');
  });

  it('sanitizes identifiers in free-form text', () => {
    expect(sanitizeLogText('user 123456789012345678 at a@b.co')).toBe('user [id] at [email]');
  });
});
