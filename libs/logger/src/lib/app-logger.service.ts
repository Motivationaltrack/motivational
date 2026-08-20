import { Injectable, LoggerService, Scope } from '@nestjs/common';
import { getCurrentRequestId } from './correlation-id.store';

type LogLevel = 'log' | 'error' | 'warn' | 'debug' | 'verbose';

const SECRET_KEY_PATTERN = /token|password|secret|otp|authorization/i;

/**
 * Structured JSON logger. Never pass raw OTP/password/JWT/secret values as the
 * `message` or `meta` — `redact()` only catches known key names in `meta`
 * objects, it cannot scrub free-text messages (see docs/SECURITY.md, Phase 14).
 */
@Injectable({ scope: Scope.TRANSIENT })
export class AppLoggerService implements LoggerService {
  private context?: string;

  setContext(context: string): void {
    this.context = context;
  }

  log(message: string, meta?: Record<string, unknown>): void {
    this.write('log', message, meta);
  }

  error(message: string, trace?: string, meta?: Record<string, unknown>): void {
    this.write('error', message, { ...meta, trace });
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.write('warn', message, meta);
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    this.write('debug', message, meta);
  }

  verbose(message: string, meta?: Record<string, unknown>): void {
    this.write('verbose', message, meta);
  }

  private write(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service: process.env.SERVICE_NAME ?? 'unknown-service',
      context: this.context,
      requestId: getCurrentRequestId(),
      message,
      ...this.redact(meta),
    };
    console[level === 'log' ? 'log' : level === 'verbose' ? 'log' : level](JSON.stringify(entry));
  }

  private redact(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!meta) return undefined;
    const redacted: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(meta)) {
      redacted[key] = SECRET_KEY_PATTERN.test(key) ? '[REDACTED]' : value;
    }
    return redacted;
  }
}
