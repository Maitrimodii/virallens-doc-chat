import type { SessionUser } from '../auth/sessions.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. The ONLY source of the acting user's id. */
      user?: SessionUser;
    }
  }
}

export {};
