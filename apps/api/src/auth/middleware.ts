import type { CookieOptions, Request, RequestHandler, Response } from 'express';
import type { Database } from '../db/client.js';
import { HttpError } from '../http/errors.js';
import { SESSION_COOKIE, SESSION_TTL_MS, findSessionUser, type SessionUser } from './sessions.js';

export function sessionCookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: SESSION_TTL_MS };
}

export function setSessionCookie(res: Response, token: string, secure: boolean): void {
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions(secure));
}

export function clearSessionCookie(res: Response, secure: boolean): void {
  const { maxAge: _maxAge, ...opts } = sessionCookieOptions(secure);
  res.clearCookie(SESSION_COOKIE, opts);
}

export function sessionToken(req: Request): string | undefined {
  const value: unknown = req.cookies?.[SESSION_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Rejects unauthenticated requests with 401 and attaches req.user otherwise. */
export function requireAuth(db: Database): RequestHandler {
  return async (req, _res, next) => {
    const token = sessionToken(req);
    const user = token ? await findSessionUser(db, token) : null;
    if (!user) throw new HttpError(401, 'Please sign in');
    req.user = user;
    next();
  };
}

/** The authenticated user. Use only on routes behind requireAuth. */
export function currentUser(req: Request): SessionUser {
  if (!req.user) throw new HttpError(401, 'Please sign in');
  return req.user;
}

/**
 * CSRF defence in depth (SameSite=Lax is the first layer): state-changing requests
 * that carry an Origin header must come from the host they are sent to.
 */
export const sameOriginWrites: RequestHandler = (req, _res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.get('origin');
  if (!origin) return next();
  const host = req.get('x-forwarded-host') ?? req.get('host');
  let originHost: string | undefined;
  try {
    originHost = new URL(origin).host;
  } catch {
    originHost = undefined;
  }
  if (!host || originHost !== host) throw new HttpError(403, 'Cross-origin request blocked');
  next();
};
