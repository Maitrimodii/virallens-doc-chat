import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { signUp, useTestApp } from '../test/harness.js';

describe('per-IP auth rate limiting', () => {
  const ctx = useTestApp({ authRateLimit: 3 });

  it('returns 429 once the per-IP limit is used up', async () => {
    const attempt = () =>
      request(ctx.app)
        .post('/auth/login')
        .send({ email: 'k@example.com', password: 'wrong password' });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const res = await attempt();
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/too many/i);
  });
});

describe('per-account sign-in rate limiting', () => {
  const ctx = useTestApp({ accountRateLimit: 3 });

  const attempt = (ip: string, password: string, email = 'TARGET@example.com') =>
    request(ctx.app).post('/auth/login').set('x-forwarded-for', ip).send({ email, password });

  it('stops repeated failures for an account from one address', async () => {
    await signUp(ctx.app, 'target@example.com', 'right password');
    for (let i = 0; i < 3; i++)
      expect((await attempt('10.0.0.1', 'wrong password')).status).toBe(401);
    expect((await attempt('10.0.0.1', 'wrong password')).status).toBe(429);
    expect((await attempt('10.0.0.1', 'right password')).status).toBe(429);
  });

  it("doesn't let someone else's failures lock the owner out", async () => {
    await signUp(ctx.app, 'owner@example.com', 'right password');
    for (let i = 0; i < 4; i++) await attempt('10.0.0.1', 'wrong password', 'owner@example.com');
    // Before: the account was locked for everyone, the owner included.
    expect((await attempt('192.168.1.5', 'right password', 'owner@example.com')).status).toBe(200);
  });

  it('still caps guessing spread across many addresses', async () => {
    // Its own account: the limiters' counts outlive each test's database reset.
    await signUp(ctx.app, 'spread@example.com', 'right password');
    // 3 per address is allowed; 10× that per account in total.
    for (let i = 0; i < 30; i++)
      expect((await attempt(`10.0.${i}.1`, 'wrong password', 'spread@example.com')).status).toBe(
        401,
      );
    expect((await attempt('10.0.99.1', 'wrong password', 'spread@example.com')).status).toBe(429);
  });

  it('treats IPv6 addresses in the same subnet as one address', async () => {
    await signUp(ctx.app, 'v6@example.com', 'right password');
    // A new address from the same /64 for every attempt still hits the per-address limit.
    for (let i = 1; i <= 3; i++)
      expect((await attempt(`2001:db8:1:2::${i}`, 'wrong password', 'v6@example.com')).status).toBe(
        401,
      );
    expect((await attempt('2001:db8:1:2::99', 'wrong password', 'v6@example.com')).status).toBe(
      429,
    );
    // Another network isn't affected.
    expect((await attempt('2001:db8:ffff::1', 'right password', 'v6@example.com')).status).toBe(
      200,
    );
  });

  it('does not count successful sign-ins', async () => {
    await signUp(ctx.app, 'regular@example.com', 'right password');
    for (let i = 0; i < 5; i++) {
      await request(ctx.app)
        .post('/auth/login')
        .send({ email: 'regular@example.com', password: 'right password' })
        .expect(200);
    }
  });
});
