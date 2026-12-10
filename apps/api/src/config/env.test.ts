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

  it('requires S3 settings when the s3 driver is selected', () => {
    expect(() => loadEnv({ DATABASE_URL: 'postgres://x', STORAGE_DRIVER: 's3' })).toThrow(
      /S3_ENDPOINT/,
    );
  });
});
