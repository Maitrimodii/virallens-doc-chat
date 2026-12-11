/**
 * Sliding one-minute token budget. Gemini's free tier enforces tokens-per-minute;
 * waiting up front is much cheaper than retrying a storm of 429s.
 */
export class TokenBudget {
  private readonly used: { at: number; tokens: number }[] = [];

  constructor(
    private readonly tokensPerMinute: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
  ) {}

  /**
   * Records `tokens` as spent, first waiting until they fit in the window. A request bigger
   * than the whole budget waits for an empty window and is recorded at its real size, so
   * the calls after it wait their turn too.
   *
   * With `wait: false` the tokens are recorded without waiting: for a question someone is
   * waiting on, which is tiny and shouldn't queue behind a document's batches.
   */
  async take(tokens: number, { wait = true }: { wait?: boolean } = {}): Promise<void> {
    for (;;) {
      const cutoff = this.now() - 60_000;
      while (this.used.length && this.used[0]!.at <= cutoff) this.used.shift();
      const inWindow = this.used.reduce((n, u) => n + u.tokens, 0);
      const fits =
        inWindow + tokens <= this.tokensPerMinute ||
        (tokens > this.tokensPerMinute && inWindow === 0);
      if (!wait || fits) {
        this.used.push({ at: this.now(), tokens });
        return;
      }
      const oldest = this.used[0]!;
      await this.sleep(Math.max(50, oldest.at + 60_000 - this.now()));
    }
  }
}
