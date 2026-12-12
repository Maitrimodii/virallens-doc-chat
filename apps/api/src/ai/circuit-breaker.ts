/**
 * Stops calling a Gemini model (or endpoint) for a while once it is clearly out of quota or
 * overloaded, so each question fails (or falls back) at once instead of spending its whole
 * deadline on calls that can't succeed. It also stops hammering a quota that is already gone.
 *
 * Opens when:
 * - Gemini asks for a wait longer than the caller is willing to spend (a quota cool-down), or
 * - `threshold` transient failures (429, 5xx, timeouts) happen in a row, across requests.
 * After the cool-down, calls go through again; the first failure re-opens it straight away,
 * because the failure count only resets on a success.
 *
 * State is per process. With several API instances, each learns about an outage on its own.
 */
export interface BreakerOptions {
  /** Consecutive transient failures that open the breaker. */
  threshold?: number;
  /** How long it stays open when Gemini didn't say how long to wait. */
  cooldownMs?: number;
  /** Longest it stays open, whatever Gemini suggests: then one call probes again. */
  maxCooldownMs?: number;
  now?: () => number;
}

export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;
  private readonly threshold: number;
  private readonly cooldownMs: number;
  private readonly maxCooldownMs: number;
  private readonly now: () => number;

  constructor(opts: BreakerOptions = {}) {
    this.threshold = opts.threshold ?? 3;
    this.cooldownMs = opts.cooldownMs ?? 30_000;
    this.maxCooldownMs = opts.maxCooldownMs ?? 10 * 60_000;
    this.now = opts.now ?? Date.now;
  }

  /** True while calls should be skipped. */
  isOpen(): boolean {
    return this.now() < this.openUntil;
  }

  /** Milliseconds until calls are allowed again (0 when closed). */
  remainingMs(): number {
    return Math.max(0, this.openUntil - this.now());
  }

  succeeded(): void {
    this.failures = 0;
    this.openUntil = 0;
  }

  /** A transient failure; `openForMs` opens the breaker regardless of the count (a quota cool-down). */
  failed(openForMs?: number): void {
    this.failures++;
    const ms =
      openForMs !== undefined ? openForMs : this.failures >= this.threshold ? this.cooldownMs : 0;
    if (ms > 0) this.openFor(ms);
  }

  private openFor(ms: number): void {
    const until = this.now() + Math.min(ms, this.maxCooldownMs);
    this.openUntil = Math.max(this.openUntil, until);
  }
}
