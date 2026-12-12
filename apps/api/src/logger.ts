import pino from 'pino';

/**
 * Logs must never contain document content, credentials or session tokens.
 * Request bodies are not logged at all, and known-sensitive fields are redacted
 * as a second line of defence.
 */

/** Stack frames only: the stack's first line repeats the message. */
function framesOnly(stack: string | undefined): string | undefined {
  return stack
    ?.split('\n')
    .filter((l) => /^\s+at /.test(l))
    .join('\n');
}

/**
 * Error serializer that keeps only fields known to be safe. Errors can carry user content:
 * a failed drizzle query's message is the SQL plus every bound value (chunk text, questions,
 * answers), and pg's own messages and `detail` quote values ('invalid input syntax for type
 * integer: "..."'). So database errors keep only their SQLSTATE code and schema names, and
 * every other error keeps type, message, code, status, stack frames and cause.
 */
export function serializeErr(err: unknown, depth = 0): Record<string, unknown> | undefined {
  if (err === null || err === undefined) return undefined;
  if (!(err instanceof Error)) return { type: typeof err };
  const e = err as Error & Record<string, unknown>;
  const type = e.constructor?.name ?? 'Error';
  const stack = framesOnly(e.stack);
  const cause = depth < 3 ? serializeErr(e.cause, depth + 1) : undefined;

  if (typeof e.query === 'string' && 'params' in e) {
    return { type, message: 'database query failed', stack, cause };
  }
  if (typeof e.severity === 'string' && typeof e.code === 'string') {
    const out: Record<string, unknown> = {
      type,
      message: `postgres error ${e.code}`,
      code: e.code,
    };
    for (const k of ['table', 'column', 'constraint', 'routine'])
      if (typeof e[k] === 'string') out[k] = e[k];
    return out;
  }
  const out: Record<string, unknown> = { type, message: e.message, stack };
  if (typeof e.code === 'string' || typeof e.code === 'number') out.code = e.code;
  if (typeof e.status === 'number') out.status = e.status;
  if (cause) out.cause = cause;
  return out;
}

/**
 * Set LOG_CAPTURE=1 (tests only) to collect every log line in memory, so a test can prove
 * that nothing sensitive is ever logged.
 */
export const capturedLogs: string[] | null = process.env.LOG_CAPTURE ? [] : null;

export const logger = pino(
  {
    level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
    serializers: { err: serializeErr },
    redact: {
      paths: [
        'req.headers.cookie',
        'req.headers.authorization',
        'req.headers["x-proxy-secret"]',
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
