import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { credentialsSchema } from '@virallens/shared';
import type { Database } from '../db/client.js';
import { HttpError, parseOrThrow } from '../http/errors.js';
import { dummyPasswordHash, hashPassword, verifyPassword } from '../auth/password.js';
import { createSession, deleteSession } from '../auth/sessions.js';
import {
  clearSessionCookie,
  currentUser,
  requireAuth,
  sessionToken,
  setSessionCookie,
} from '../auth/middleware.js';
import { createUser, findUserByEmail } from '../repos/users.js';

export interface AuthRouterOptions {
  cookieSecure: boolean;
  /** Max sign-in/sign-up attempts per IP per 15 minutes. */
  authRateLimit: number;
  /** Max sign-in attempts per email per 15 minutes (holds even if IPs are spoofed or rotated). */
  accountRateLimit: number;
}

export function authRouter(db: Database, opts: AuthRouterOptions): Router {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: opts.authRateLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
  });

  const accountLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: opts.accountRateLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => {
      const email: unknown = req.body?.email;
      return `login:${typeof email === 'string' ? email.toLowerCase().trim() : ''}`;
    },
    // Only failed attempts count, so a user who signs in normally is never locked out.
    skipSuccessfulRequests: true,
    message: { error: 'Too many sign-in attempts for this account. Please wait a few minutes.' },
  });

  router.post('/auth/signup', limiter, async (req, res) => {
    const { email, password } = parseOrThrow(credentialsSchema, req.body);
    const user = await createUser(db, email, await hashPassword(password));
    if (!user) throw new HttpError(409, 'An account with this email already exists');
    const { token } = await createSession(db, user.id);
    setSessionCookie(res, token, opts.cookieSecure);
    res.status(201).json({ user });
  });

  router.post('/auth/login', limiter, accountLimiter, async (req, res) => {
    const { email, password } = parseOrThrow(credentialsSchema, req.body);
    const user = await findUserByEmail(db, email);
    const ok = user
      ? await verifyPassword(user.passwordHash, password)
      : await verifyPassword(await dummyPasswordHash(), password).then(() => false);
    if (!user || !ok) throw new HttpError(401, 'Invalid email or password');
    const { token } = await createSession(db, user.id);
    setSessionCookie(res, token, opts.cookieSecure);
    res.json({ user: { id: user.id, email: user.email } });
  });

  router.post('/auth/logout', async (req, res) => {
    const token = sessionToken(req);
    if (token) await deleteSession(db, token);
    clearSessionCookie(res, opts.cookieSecure);
    res.status(204).end();
  });

  router.get('/auth/me', requireAuth(db), (req, res) => {
    res.json({ user: currentUser(req) });
  });

  return router;
}
