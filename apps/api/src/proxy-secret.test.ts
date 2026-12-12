import request from 'supertest';
import { describe, it } from 'vitest';
import { useTestApp } from './test/harness.js';

const SECRET = 's'.repeat(40);

describe('PROXY_SHARED_SECRET', () => {
  const ctx = useTestApp({ proxySecret: SECRET });

  it('refuses requests that did not come through the web proxy', async () => {
    await request(ctx.app).get('/auth/me').expect(403);
    await request(ctx.app).get('/auth/me').set('x-proxy-secret', 'wrong').expect(403);
    await request(ctx.app)
      .post('/auth/login')
      .send({ email: 'a@example.com', password: 'whatever pass' })
      .expect(403);
  });

  it('lets proxied requests through to the routes', async () => {
    await request(ctx.app).get('/auth/me').set('x-proxy-secret', SECRET).expect(401);
  });

  it('keeps /health open for the host health check', async () => {
    await request(ctx.app).get('/health').expect(200);
  });
});
