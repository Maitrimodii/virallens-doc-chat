import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { sessions, users } from '../db/schema.js';
import { SESSION_IDLE_MS, SESSION_TTL_MS } from '../auth/sessions.js';
import { signUp, useTestApp } from '../test/harness.js';

const ctx = useTestApp();

function sidCookie(res: request.Response): string {
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const sid = cookies.find((c) => c.startsWith('sid='));
  if (!sid) throw new Error('no sid cookie');
  return sid;
}

describe('signup', () => {
  it('creates the user and sets an httpOnly, SameSite=Lax session cookie', async () => {
    const res = await request(ctx.app)
      .post('/auth/signup')
      .send({ email: 'Ana@Example.com', password: 'long enough pw' })
      .expect(201);

    expect(res.body.user.email).toBe('ana@example.com');
    expect(res.body.user).not.toHaveProperty('passwordHash');
    const cookie = sidCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('stores an argon2id hash, never the password, and never the raw session token', async () => {
    const res = await request(ctx.app)
      .post('/auth/signup')
      .send({ email: 'ben@example.com', password: 'long enough pw' })
      .expect(201);
    const [user] = await ctx.db.select().from(users).where(eq(users.email, 'ben@example.com'));
    expect(user?.passwordHash).toMatch(/^\$argon2id\$/);

    const token = decodeURIComponent(sidCookie(res).split(';')[0]!.slice('sid='.length));
    const stored = await ctx.db.select().from(sessions).where(eq(sessions.userId, user!.id));
    expect(stored).toHaveLength(1);
    expect(stored[0]!.id).not.toBe(token);
  });

  it('rejects a duplicate email, case-insensitively', async () => {
    await signUp(ctx.app, 'cara@example.com');
    const res = await request(ctx.app)
      .post('/auth/signup')
      .send({ email: 'CARA@example.com', password: 'another password' });
    expect(res.status).toBe(409);
  });

  it.each(['password123', 'Password123', 'qwerty123', 'iloveyou'])(
    'rejects the common password %j with a clear 400',
    async (password) => {
      const res = await request(ctx.app)
        .post('/auth/signup')
        .send({ email: 'dee@example.com', password })
        .expect(400);
      expect(res.body.error).toMatch(/commonly used/);
      expect(await ctx.db.select().from(users)).toHaveLength(0);
    },
  );

  it.each([
    [{ email: 'not-an-email', password: 'long enough pw' }],
    [{ email: 'dan@example.com', password: 'short' }],
    [{}],
  ])('rejects invalid input %j with 400', async (body) => {
    const res = await request(ctx.app).post('/auth/signup').send(body);
    expect(res.status).toBe(400);
    expect(typeof res.body.error).toBe('string');
  });
});

describe('login', () => {
  it('logs in with the right password', async () => {
    await signUp(ctx.app, 'eve@example.com', 'right password');
    const res = await request(ctx.app)
      .post('/auth/login')
      .send({ email: 'eve@example.com', password: 'right password' })
      .expect(200);
    expect(res.body.user.email).toBe('eve@example.com');
    sidCookie(res);
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    await signUp(ctx.app, 'fay@example.com', 'right password');
    const wrong = await request(ctx.app)
      .post('/auth/login')
      .send({ email: 'fay@example.com', password: 'wrong password' });
    const unknown = await request(ctx.app)
      .post('/auth/login')
      .send({ email: 'nobody@example.com', password: 'wrong password' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });
});

describe('sessions', () => {
  it('GET /auth/me requires a session', async () => {
    await request(ctx.app).get('/auth/me').expect(401);
    await request(ctx.app).get('/auth/me').set('cookie', 'sid=forged-token').expect(401);
  });

  it('each user sees only themselves', async () => {
    const a = await signUp(ctx.app, 'a@example.com');
    const b = await signUp(ctx.app, 'b@example.com');
    expect((await a.agent.get('/auth/me').expect(200)).body.user.id).toBe(a.user.id);
    expect((await b.agent.get('/auth/me').expect(200)).body.user.id).toBe(b.user.id);
  });

  it('logout revokes the session server-side, so a copied cookie stops working', async () => {
    const res = await request(ctx.app)
      .post('/auth/signup')
      .send({ email: 'gus@example.com', password: 'long enough pw' })
      .expect(201);
    const cookie = sidCookie(res).split(';')[0]!;

    await request(ctx.app).get('/auth/me').set('cookie', cookie).expect(200);
    await request(ctx.app).post('/auth/logout').set('cookie', cookie).expect(204);
    await request(ctx.app).get('/auth/me').set('cookie', cookie).expect(401);
  });

  it('rejects expired sessions', async () => {
    const { agent, user } = await signUp(ctx.app, 'hal@example.com');
    await ctx.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.userId, user.id));
    await agent.get('/auth/me').expect(401);
  });

  it('expires a session after a week without use, and extends one that is used', async () => {
    const { agent, user } = await signUp(ctx.app, 'ida@example.com');
    const expiry = async () =>
      (await ctx.db.select().from(sessions).where(eq(sessions.userId, user.id)))[0]!.expiresAt;
    const initial = (await expiry()).getTime();
    expect(initial).toBeGreaterThan(Date.now() + SESSION_IDLE_MS - 60_000);
    expect(initial).toBeLessThanOrEqual(Date.now() + SESSION_IDLE_MS);

    // Used again an hour before its idle expiry: pushed back to a week from now.
    await ctx.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() + 60 * 60 * 1000) })
      .where(eq(sessions.userId, user.id));
    await agent.get('/auth/me').expect(200);
    expect((await expiry()).getTime()).toBeGreaterThan(Date.now() + SESSION_IDLE_MS - 60_000);
  });

  it('never extends a session past 30 days from sign-in, however active', async () => {
    const { agent, user } = await signUp(ctx.app, 'jo@example.com');
    const createdAt = new Date(Date.now() - SESSION_TTL_MS + 3 * 60 * 60 * 1000); // 29 days 21 h ago
    await ctx.db
      .update(sessions)
      .set({ createdAt, expiresAt: new Date(Date.now() + 60_000) })
      .where(eq(sessions.userId, user.id));
    await agent.get('/auth/me').expect(200);
    const [row] = await ctx.db.select().from(sessions).where(eq(sessions.userId, user.id));
    expect(row!.expiresAt.getTime()).toBe(createdAt.getTime() + SESSION_TTL_MS);
  });

  it('signing in again ends the session the browser had before', async () => {
    const first = await request(ctx.app)
      .post('/auth/signup')
      .send({ email: 'kit@example.com', password: 'long enough pw' })
      .expect(201);
    const oldCookie = sidCookie(first).split(';')[0]!;
    const second = await request(ctx.app)
      .post('/auth/login')
      .set('cookie', oldCookie)
      .send({ email: 'kit@example.com', password: 'long enough pw' })
      .expect(200);
    const newCookie = sidCookie(second).split(';')[0]!;

    await request(ctx.app).get('/auth/me').set('cookie', oldCookie).expect(401);
    await request(ctx.app).get('/auth/me').set('cookie', newCookie).expect(200);
  });

  it('a failed sign-in leaves the current session alone', async () => {
    const res = await request(ctx.app)
      .post('/auth/signup')
      .send({ email: 'lou@example.com', password: 'long enough pw' })
      .expect(201);
    const cookie = sidCookie(res).split(';')[0]!;
    await request(ctx.app)
      .post('/auth/login')
      .set('cookie', cookie)
      .send({ email: 'lou@example.com', password: 'wrong password' })
      .expect(401);
    await request(ctx.app).get('/auth/me').set('cookie', cookie).expect(200);
  });

  it('deleting a user removes their sessions (cascade)', async () => {
    const { agent, user } = await signUp(ctx.app, 'ivy@example.com');
    await ctx.db.delete(users).where(eq(users.id, user.id));
    await agent.get('/auth/me').expect(401);
    expect(await ctx.db.select().from(sessions).where(eq(sessions.userId, user.id))).toHaveLength(
      0,
    );
  });
});

describe('request hardening', () => {
  it('blocks cross-origin state-changing requests', async () => {
    const res = await request(ctx.app)
      .post('/auth/login')
      .set('origin', 'https://evil.example')
      .send({ email: 'x@example.com', password: 'whatever pw' });
    expect(res.status).toBe(403);
  });

  it('allows same-origin requests that came through the web proxy', async () => {
    await signUp(ctx.app, 'jo@example.com', 'right password');
    await request(ctx.app)
      .post('/auth/login')
      .set('origin', 'http://localhost:3000')
      .set('x-forwarded-host', 'localhost:3000')
      .send({ email: 'jo@example.com', password: 'right password' })
      .expect(200);
  });
});
