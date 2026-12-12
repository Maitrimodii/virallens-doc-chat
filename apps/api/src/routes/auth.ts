import { Router, type Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { credentialsSchema } from '@virallens/shared';
import type { Database } from '../db/client.js';
import { HttpError, parseOrThrow } from '../http/errors.js';
import {
  dummyPasswordHash,
  hashPassword,
  isCommonPassword,
  verifyPassword,
} from '../auth/password.js';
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
  /**
   * Max failed sign-ins per account from one IP per 15 minutes. From all IPs together the
   * limit is ACCOUNT_WIDE_FACTOR times higher.
   */
  accountRateLimit: number;
}

const ACCOUNT_WIDE_FACTOR = 10;

export function authRouter(db: Database, opts: AuthRouterOptions): Router {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: opts.authRateLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
  });

  const emailOf = (req: { body?: { email?: unknown } }) => {
    const email = req.body?.email;
    return typeof email === 'string' ? email.toLowerCase().trim() : '';
  };
  // Failed sign-ins per account. Keyed on account and IP, so someone guessing from one
  // address is stopped without locking the owner out everywhere (a limit on the account
  // alone let anyone block a sign-in by sending wrong passwords for it). A looser limit on
  // the account alone still caps guessing spread across many addresses.
  // IPv6 addresses are grouped by subnet (ipKeyGenerator): one client usually holds a whole
  // /64, so keying on the full address would give a guesser a fresh limit per attempt.
  const failedSignIns = (key: string, limit: number) =>
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      keyGenerator: (req) =>
        `${key}:${emailOf(req)}:${key === 'login-ip' && req.ip ? ipKeyGenerator(req.ip) : ''}`,
      // Only failed attempts count, so a user who signs in normally is never limited.
      skipSuccessfulRequests: true,
      message: { error: 'Too many sign-in attempts for this account. Please wait a few minutes.' },
    });
  const accountFromIpLimiter = failedSignIns('login-ip', opts.accountRateLimit);
  const accountLimiter = failedSignIns('login', opts.accountRateLimit * ACCOUNT_WIDE_FACTOR);

  /**
   * Signing in (or up) while a session cookie is present ends that session: the new cookie
   * replaces it in the browser, so the old one would otherwise stay valid, unused, for days.
   */
  const endPreviousSession = async (req: Request) => {
    const previous = sessionToken(req);
    if (previous) await deleteSession(db, previous);
  };

  router.post('/auth/signup', limiter, async (req, res) => {
    const { email, password } = parseOrThrow(credentialsSchema, req.body);
    if (await isCommonPassword(password)) {
      throw new HttpError(
        400,
        'This password is one of the most commonly used, so it is easy to guess. Please choose another.',
      );
    }
    const user = await createUser(db, email, await hashPassword(password));
    if (!user) throw new HttpError(409, 'An account with this email already exists');
    await endPreviousSession(req);
    const { token } = await createSession(db, user.id);
    setSessionCookie(res, token, opts.cookieSecure);
    res.status(201).json({ user });
  });

  router.post('/auth/login', limiter, accountFromIpLimiter, accountLimiter, async (req, res) => {
    const { email, password } = parseOrThrow(credentialsSchema, req.body);
    const user = await findUserByEmail(db, email);
    const ok = user
      ? await verifyPassword(user.passwordHash, password)
      : await verifyPassword(await dummyPasswordHash(), password).then(() => false);
    if (!user || !ok) throw new HttpError(401, 'Invalid email or password');
    await endPreviousSession(req);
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
