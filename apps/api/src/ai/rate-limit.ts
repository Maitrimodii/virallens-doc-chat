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

  async take(tokens: number): Promise<void> {
    const want = Math.min(tokens, this.tokensPerMinute);
    for (;;) {
      const cutoff = this.now() - 60_000;
      while (this.used.length && this.used[0]!.at <= cutoff) this.used.shift();
      const inWindow = this.used.reduce((n, u) => n + u.tokens, 0);
      if (inWindow + want <= this.tokensPerMinute) {
        this.used.push({ at: this.now(), tokens: want });
        return;
      }
      const oldest = this.used[0]!;
      await this.sleep(Math.max(50, oldest.at + 60_000 - this.now()));
    }
  }
}
