import { hash, verify } from '@node-rs/argon2';

// Argon2id with OWASP-recommended parameters (19 MiB memory, 2 iterations).
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

/**
 * Hash of a random password, verified against when the email doesn't exist, so
 * "unknown email" and "wrong password" take the same time and can't be told apart.
 */
let dummyHash: Promise<string> | undefined;
export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword(crypto.randomUUID());
  return dummyHash;
}

let common: Set<string> | undefined;
/**
 * True for a password on the list of the most used ones (NIST SP 800-63B: check new
 * passwords against known-compromised values, rather than demand symbols or digits).
 * Case-insensitive, so "Password123" is caught as well as "password123".
 */
export async function isCommonPassword(password: string): Promise<boolean> {
  // Loaded on first use, so the 80 KB list isn't parsed at startup or in unrelated tests.
  common ??= new Set((await import('./common-passwords.js')).COMMON_PASSWORDS.split('\n'));
  return common.has(password.toLowerCase());
}
