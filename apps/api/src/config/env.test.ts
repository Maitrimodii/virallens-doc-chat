import { describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({ DATABASE_URL: 'postgres://x' });
    expect(env.API_PORT).toBe(4000);
    expect(env.STORAGE_DRIVER).toBe('local');
  });

  it('defaults DATABASE_URL to the local docker db outside production', () => {
    expect(loadEnv({}).DATABASE_URL).toContain('localhost:5432');
  });

  it('fails fast without DATABASE_URL in production', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
  });

  it('rejects the s3 storage driver, which is not implemented yet', () => {
    expect(() => loadEnv({ DATABASE_URL: 'postgres://x', STORAGE_DRIVER: 's3' })).toThrow(
      /STORAGE_DRIVER=s3 is not implemented yet/,
    );
  });

  it('secure cookies default on in production and can be turned off', () => {
    const base = { DATABASE_URL: 'postgres://x' };
    expect(loadEnv({ ...base, NODE_ENV: 'production' }).COOKIE_SECURE).toBe(true);
    expect(loadEnv({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'false' }).COOKIE_SECURE).toBe(
      false,
    );
    expect(loadEnv(base).COOKIE_SECURE).toBe(false);
  });
});
