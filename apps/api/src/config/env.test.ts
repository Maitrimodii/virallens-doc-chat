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

  it('the s3 driver needs a bucket and credentials, and a valid endpoint', () => {
    const base = { DATABASE_URL: 'postgres://x', STORAGE_DRIVER: 's3' };
    expect(() => loadEnv(base)).toThrow(
      /s3 needs S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY/,
    );
    const full = {
      ...base,
      S3_BUCKET: 'docs',
      S3_ACCESS_KEY_ID: 'id',
      S3_SECRET_ACCESS_KEY: 'secret',
      S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com',
    };
    expect(loadEnv(full)).toMatchObject({ STORAGE_DRIVER: 's3', S3_REGION: 'auto' });
    expect(loadEnv({ ...full, S3_ENDPOINT: '' }).S3_ENDPOINT).toBeUndefined(); // AWS default
    expect(() => loadEnv({ ...full, S3_ENDPOINT: 'r2.example' })).toThrow(/S3_ENDPOINT/);
  });

  it('secure cookies default on in production and can be turned off', () => {
    const base = { DATABASE_URL: 'postgres://x' };
    expect(loadEnv({ ...base, NODE_ENV: 'production' }).COOKIE_SECURE).toBe(true);
    expect(loadEnv({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'false' }).COOKIE_SECURE).toBe(
      false,
    );
    expect(loadEnv(base).COOKIE_SECURE).toBe(false);
  });

  it('EMBED_DIM must match the embedding column; the keyword floor has a default', () => {
    const base = { DATABASE_URL: 'postgres://x' };
    expect(loadEnv(base)).toMatchObject({ EMBED_DIM: 768, RETRIEVAL_KEYWORD_MIN_SIMILARITY: 0.5 });
    expect(() => loadEnv({ ...base, EMBED_DIM: '1536' })).toThrow(/EMBED_DIM: must be 768/);
    expect(() => loadEnv({ ...base, RETRIEVAL_KEYWORD_MIN_SIMILARITY: '2' })).toThrow(
      /RETRIEVAL_KEYWORD_MIN_SIMILARITY/,
    );
  });
});
