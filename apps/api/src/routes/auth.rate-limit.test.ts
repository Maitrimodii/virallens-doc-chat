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

  it('locks out an account after repeated failures even when the IP changes', async () => {
    await signUp(ctx.app, 'target@example.com', 'right password');
    const attempt = (ip: string, password: string) =>
      request(ctx.app)
        .post('/auth/login')
        .set('x-forwarded-for', ip)
        .send({ email: 'TARGET@example.com', password });

    for (let i = 0; i < 3; i++)
      expect((await attempt(`10.0.0.${i}`, 'wrong password')).status).toBe(401);
    expect((await attempt('10.0.0.99', 'wrong password')).status).toBe(429);
    // Even the right password is refused while the account is cooling down.
    expect((await attempt('10.0.0.100', 'right password')).status).toBe(429);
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
