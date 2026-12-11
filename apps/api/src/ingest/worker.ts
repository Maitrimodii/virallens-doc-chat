import { eq, sql } from 'drizzle-orm';
import { AiConfigError } from '../ai/types.js';
import { chunks, documentVersions } from '../db/schema.js';
import { logger } from '../logger.js';
import { PermanentIngestError } from './blocks.js';
import {
  heartbeat,
  ingestVersion,
  LeaseLostError,
  ownedBy,
  type Lease,
  type PipelineDeps,
} from './pipeline.js';
import type { IngestQueue } from './queue.js';
import { sweepScheduledFiles } from '../storage/removal.js';

export interface WorkerOptions {
  /** Versions processed in parallel. Keep low on Gemini's free tier. */
  concurrency?: number;
  pollMs?: number;
  /** A job whose heartbeat is older than this is assumed crashed and is re-queued. */
  staleAfterMs?: number;
  maxAttempts?: number;
  /** Retry delays grow as base × 4^(attempt-1): 30s, 2m, 8m… */
  retryBaseMs?: number;
}

const GENERIC_FAILURE =
  'Processing failed after several attempts. Please try uploading the file again.';
const CONFIG_FAILURE =
  "Processing failed because the server's AI service isn't configured correctly. Please contact the administrator.";

/**
 * Postgres-backed ingestion worker. There is no separate job table: a version with
 * status "queued" IS the job, so an upload can never be saved without its job, and
 * a crash can never lose one.
 */
export class IngestWorker implements IngestQueue {
  private readonly opts: Required<WorkerOptions>;
  private stopping = false;
  private loops: Promise<void>[] = [];
  private wakers: (() => void)[] = [];
  private sweepTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly deps: PipelineDeps,
    opts: WorkerOptions = {},
  ) {
    this.opts = {
      concurrency: opts.concurrency ?? 1,
      pollMs: opts.pollMs ?? 5000,
      staleAfterMs: opts.staleAfterMs ?? 2 * 60_000,
      maxAttempts: opts.maxAttempts ?? 3,
      retryBaseMs: opts.retryBaseMs ?? 30_000,
    };
  }

  start(): void {
    this.stopping = false;
    void this.sweep();
    this.sweepTimer = setInterval(() => void this.sweep(), 60_000);
    this.sweepTimer.unref();
    for (let i = 0; i < this.opts.concurrency; i++) this.loops.push(this.loop());
  }

  /** Periodic housekeeping: re-queue stale jobs, and retry file removals left over by deletes. */
  private async sweep(): Promise<void> {
    await this.recoverStale().catch((err) =>
      logger.error({ err }, 'stale ingestion recovery failed'),
    );
    await sweepScheduledFiles(this.deps.db, this.deps.storage).catch((err) =>
      logger.error({ err }, 'stored file removal sweep failed'),
    );
  }

  async stop(): Promise<void> {
    this.stopping = true;
    clearInterval(this.sweepTimer);
    this.wakeAll();
    await Promise.all(this.loops);
    this.loops = [];
  }

  /** IngestQueue: a version was just saved as "queued"; wake an idle loop to pick it up now. */
  async enqueue(): Promise<void> {
    this.wakeAll();
  }

  private wakeAll() {
    const wakers = this.wakers;
    this.wakers = [];
    wakers.forEach((w) => w());
  }

  private async loop(): Promise<void> {
    while (!this.stopping) {
      let worked = false;
      try {
        worked = await this.runOnce();
      } catch (err) {
        logger.error({ err }, 'ingestion loop error');
      }
      if (!worked && !this.stopping) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, this.opts.pollMs);
          this.wakers.push(() => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
    }
  }

  /** Claims and processes one queued version. Returns false when the queue is empty. */
  async runOnce(): Promise<boolean> {
    const claimed = await this.deps.db.execute<{ id: string; attempts: number }>(sql`
      UPDATE document_versions
      SET status = 'parsing', attempts = attempts + 1, locked_at = now(), progress = 0, error = NULL
      WHERE id = (
        SELECT id FROM document_versions
        WHERE status = 'queued' AND next_attempt_at <= now()
        ORDER BY next_attempt_at, created_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING id, attempts
    `);
    const job = claimed.rows[0];
    if (!job) return false;
    const lease: Lease = { versionId: job.id, attempts: job.attempts };

    // Heartbeat on a timer, not only between steps: a single step (a rate-limit wait, Gemini
    // retries, a long PDF) can outlast staleAfterMs, and a live job must never look crashed.
    const keepAlive = setInterval(
      () => void heartbeat(this.deps.db, lease).catch(() => undefined),
      Math.max(250, Math.floor(this.opts.staleAfterMs / 4)),
    );
    keepAlive.unref();
    const started = Date.now();
    try {
      const activated = await ingestVersion(this.deps, lease);
      logger.info({ versionId: job.id, ms: Date.now() - started, activated }, 'ingestion finished');
    } catch (err) {
      await this.handleFailure(lease, err);
    } finally {
      clearInterval(keepAlive);
    }
    return true;
  }

  private async handleFailure(lease: Lease, err: unknown) {
    const { versionId, attempts } = lease;
    if (err instanceof LeaseLostError) {
      logger.warn({ versionId, attempts }, 'ingestion abandoned: job re-queued or deleted');
      return;
    }
    const permanent = err instanceof PermanentIngestError || err instanceof AiConfigError;
    const retry = !permanent && attempts < this.opts.maxAttempts;
    const delay = this.opts.retryBaseMs * 4 ** (attempts - 1);
    const message =
      err instanceof PermanentIngestError
        ? err.message
        : err instanceof AiConfigError
          ? CONFIG_FAILURE
          : GENERIC_FAILURE;

    // Only touch the version if this run still owns it: after a stale re-queue another run may
    // have claimed it, or even activated it, and its chunks must not be deleted from under it.
    const owned = await this.deps.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: documentVersions.id })
        .from(documentVersions)
        .where(ownedBy(lease))
        .for('update');
      if (!row) return false;
      // A retry keeps the chunks already embedded and stored, and embeds only the rest.
      if (!retry) await tx.delete(chunks).where(eq(chunks.versionId, versionId));
      await tx
        .update(documentVersions)
        .set(
          retry
            ? {
                status: 'queued',
                lockedAt: null,
                progress: 0,
                nextAttemptAt: sql`now() + ${`${delay} milliseconds`}::interval`,
              }
            : { status: 'failed', error: message, lockedAt: null, progress: 0 },
        )
        .where(eq(documentVersions.id, versionId));
      return true;
    });

    if (!owned) logger.info({ versionId }, 'version deleted or re-queued during ingestion');
    else if (retry)
      logger.warn({ versionId, attempts, delay, err }, 'ingestion failed, will retry');
    else logger.warn({ versionId, attempts, err }, 'ingestion failed permanently');
  }

  /** Re-queues jobs whose worker died mid-way (no heartbeat), or fails them if out of attempts. */
  async recoverStale(): Promise<number> {
    // Re-queued jobs keep their stored chunks (the retry reuses them); failed ones lose them.
    const res = await this.deps.db.execute<{ recovered: number }>(sql`
      WITH recovered AS (
        UPDATE document_versions
        SET status = CASE WHEN attempts >= ${this.opts.maxAttempts} THEN 'failed'::version_status ELSE 'queued'::version_status END,
            error = CASE WHEN attempts >= ${this.opts.maxAttempts} THEN ${GENERIC_FAILURE} ELSE NULL END,
            locked_at = NULL,
            progress = 0,
            next_attempt_at = now()
        WHERE status IN ('parsing', 'embedding')
          AND locked_at < now() - ${`${this.opts.staleAfterMs} milliseconds`}::interval
        RETURNING id, status
      ), dropped AS (
        DELETE FROM chunks
        WHERE version_id IN (SELECT id FROM recovered WHERE status = 'failed')
      )
      SELECT count(*)::int AS recovered FROM recovered
    `);
    const count = res.rows[0]?.recovered ?? 0;
    if (count) logger.warn({ count }, 'recovered stale ingestion jobs');
    return count;
  }
}
