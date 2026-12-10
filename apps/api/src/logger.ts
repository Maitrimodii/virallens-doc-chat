import pino from 'pino';

/**
 * Logs must never contain document content, credentials or session tokens.
 * Request bodies are not logged at all, and known-sensitive fields are redacted
 * as a second line of defence.
 */
/**
 * Set LOG_CAPTURE=1 (tests only) to collect every log line in memory, so a test can prove
 * that nothing sensitive is ever logged.
 */
export const capturedLogs: string[] | null = process.env.LOG_CAPTURE ? [] : null;

export const logger = pino(
  {
    level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
    redact: {
      paths: [
        'req.headers.cookie',
        'req.headers.authorization',
        'res.headers["set-cookie"]',
        '*.password',
        '*.content',
        '*.text',
      ],
      censor: '[redacted]',
    },
    transport:
      process.env.NODE_ENV === 'development' && !capturedLogs
        ? { target: 'pino-pretty', options: { colorize: true } }
        : undefined,
  },
  capturedLogs ? { write: (line: string) => void capturedLogs.push(line) } : undefined,
);
