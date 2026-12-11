import { describe, expect, it } from 'vitest';
import { TokenBudget } from './rate-limit.js';
import { l2Normalise } from './types.js';
import { FakeEmbedder } from './fake.js';

describe('TokenBudget', () => {
  it('lets calls through until the per-minute budget is used, then waits for the window to slide', async () => {
    let now = 0;
    const waits: number[] = [];
    const budget = new TokenBudget(
      1000,
      () => now,
      async (ms) => {
        waits.push(ms);
        now += ms;
      },
    );
    await budget.take(600);
    now = 10_000;
    await budget.take(300);
    expect(waits).toEqual([]);
    await budget.take(300); // 1200 > 1000: wait until the first take leaves the window
    expect(waits).toEqual([50_000]);
    expect(now).toBe(60_000);
  });

  it('never deadlocks on a request bigger than the whole budget', async () => {
    const budget = new TokenBudget(
      100,
      () => 0,
      async () => undefined,
    );
    await budget.take(5000);
  });

  /** A budget on a fake clock; `waits` records every sleep. */
  function fakeBudget(perMinute: number) {
    const clock = { now: 0 };
    const waits: number[] = [];
    const budget = new TokenBudget(
      perMinute,
      () => clock.now,
      async (ms) => {
        waits.push(ms);
        clock.now += ms;
      },
    );
    return { budget, clock, waits };
  }

  it('records an oversized request at its real size, so the next one waits', async () => {
    const { budget, waits } = fakeBudget(1000);
    await budget.take(4000); // fills an empty window on its own
    expect(waits).toEqual([]);
    await budget.take(10);
    expect(waits).toEqual([60_000]); // before: it was recorded as 1000, i.e. under-counted
  });

  it('an oversized request waits for an empty window', async () => {
    const { budget, waits } = fakeBudget(1000);
    await budget.take(100);
    await budget.take(4000);
    expect(waits).toEqual([60_000]);
  });

  it('records without waiting when asked to', async () => {
    const { budget, waits } = fakeBudget(1000);
    await budget.take(1000);
    await budget.take(20, { wait: false }); // a question: no queueing
    expect(waits).toEqual([]);
    await budget.take(1000); // but it still counts
    expect(waits).toEqual([60_000]);
  });
});

describe('embedding helpers', () => {
  it('l2Normalise makes unit vectors', () => {
    expect(Math.hypot(...l2Normalise([3, 4]))).toBeCloseTo(1);
  });

  it('FakeEmbedder ranks texts sharing words as more similar', () => {
    const e = new FakeEmbedder();
    const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
    const q = e.vector('monthly rent amount');
    expect(dot(q, e.vector('The rent amount is $1,200 monthly'))).toBeGreaterThan(
      dot(q, e.vector('Pets are not allowed in the building')),
    );
  });
});
