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

  it('treats REDIS_URL as optional, and checks it is a redis:// address', () => {
    const base = { DATABASE_URL: 'postgres://x' };
    expect(loadEnv(base).REDIS_URL).toBeUndefined();
    expect(loadEnv({ ...base, REDIS_URL: '' }).REDIS_URL).toBeUndefined();
    expect(loadEnv({ ...base, REDIS_URL: 'redis://redis:6379' }).REDIS_URL).toBe(
      'redis://redis:6379',
    );
    expect(loadEnv({ ...base, REDIS_URL: 'rediss://cache.example:6380' }).REDIS_URL).toBeDefined();
    expect(() => loadEnv({ ...base, REDIS_URL: 'http://redis:6379' })).toThrow(/REDIS_URL/);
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
