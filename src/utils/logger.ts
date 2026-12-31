/**
 * Simple structured logger for Dee IdleClans Market.
 * Outputs to stdout with level, timestamp, and tag — suitable for Docker logging driver.
 *
 * Discord identifiers, email addresses, URLs and mentions are not diagnostic
 * events. The logger removes them from the message and the metadata before a
 * line reaches stdout; structured event names and sanitized error names remain
 * useful for finding the fault without keeping the person in the log.
 */
type LogLevel = 'info' | 'warn' | 'error' | 'debug';

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const CURRENT_LEVEL: LogLevel = (process.env.LOG_LEVEL as LogLevel) ?? 'info';

/** Metadata keys whose value identifies a person, a place or a payload. */
const REDACTED_KEYS =
  /^(?:user_?id|user_?ids|discord_?id|discord_?user_?id|application_?id|bot_?id|author_?id|owner_?id|member_?id|guild_?id|guild_?ids|channel_?id|channel_?ids|dm_?channel_?id|created_?by|username|member_?username|email|emails|token|secret|password|authorization|message|content|mentions|payload|body|data|raw|raw_?error|request_?body|request_?data|response_?body|response_?data|request|response|error_?body|error_?response|error_?message|error_?text|stack|cause|reason|note|notes|text|detail|details|description|summary|headers|cookies|components|embeds|attachments|files|interaction|user|member|guild|channel|client|application|owner|ip|address)$/i;

/** Error class names that are safe to keep; an unrecognized name becomes `Error`. */
const SAFE_ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'EvalError',
  'URIError',
  'AggregateError',
  'AbortError',
  'TimeoutError',
  'DeeError',
  'JobTimeoutError',
  'IdleClansApiError',
  'DiscordAPIError',
  'HTTPError',
  'RateLimitError',
  'RequestAbortError',
]);

/** Keep only a known error name, never free-form error text. */
function safeErrorName(name: string): string {
  return SAFE_ERROR_NAMES.has(name) ? name : 'Error';
}
/** Replace identifiers and contact details a free-form string may carry. */
export function sanitizeLogText(value: string): string {
  return value
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '[email]')
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, '[url]')
    .replace(/<@!?\d+>|<#\d+>|<:\w+:\d+>/g, '[mention]')
    .replace(/\b\d{17,20}\b/g, '[id]');
}

/** Turn one value into its log-safe form; JSON.stringify walks the nesting. */
function sanitizeValue(key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return { name: safeErrorName(value.name), message: '[redacted]' };
  }
  if (key !== '' && REDACTED_KEYS.test(key)) return '[redacted]';
  if (key.toLowerCase() === 'error') return '[redacted]';
  if (typeof value === 'string') return sanitizeLogText(value);
  if (typeof value === 'bigint') return value.toString();
  return value;
}

/** Serialize metadata without leaking IDs; nil and unserializable values add no suffix. */
function formatMeta(meta: unknown): string {
  if (meta === null || meta === undefined) return '';
  try {
    const text = JSON.stringify(meta, sanitizeValue);
    return text === undefined ? '' : ` ${text}`;
  } catch {
    return ' [unserializable]';
  }
}

function formatLog(level: LogLevel, tag: string, message: string, meta?: unknown): string {
  const ts = new Date().toISOString();
  const metaStr = formatMeta(meta);
  return `[${ts}] [${level.toUpperCase()}] [${tag}] ${sanitizeLogText(message)}${metaStr}`;
}

export class Logger {
  constructor(private readonly tag: string) {}

  debug(message: string, meta?: unknown): void {
    if (LEVEL_ORDER[CURRENT_LEVEL] <= LEVEL_ORDER.debug) {
      console.log(formatLog('debug', this.tag, message, meta));
    }
  }

  info(message: string, meta?: unknown): void {
    if (LEVEL_ORDER[CURRENT_LEVEL] <= LEVEL_ORDER.info) {
      console.log(formatLog('info', this.tag, message, meta));
    }
  }

  warn(message: string, meta?: unknown): void {
    if (LEVEL_ORDER[CURRENT_LEVEL] <= LEVEL_ORDER.warn) {
      console.warn(formatLog('warn', this.tag, message, meta));
    }
  }

  error(message: string, meta?: unknown): void {
    if (LEVEL_ORDER[CURRENT_LEVEL] <= LEVEL_ORDER.error) {
      console.error(formatLog('error', this.tag, message, meta));
    }
  }
}

export function createLogger(tag: string): Logger {
  return new Logger(tag);
}
