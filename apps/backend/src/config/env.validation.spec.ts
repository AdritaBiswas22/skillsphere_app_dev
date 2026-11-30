import { validateEnv } from './env.validation.js';

const VALID_URL =
  'postgresql://user:s3cret-pass@localhost:5432/db?schema=public';

describe('validateEnv', () => {
  it('accepts a minimal config and applies defaults', () => {
    const env = validateEnv({ DATABASE_URL: VALID_URL });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3001']);
    expect(env.SWAGGER_ENABLED).toBe(true);
    expect(env.THROTTLE_LIMIT).toBe(100);
  });

  it('converts string values from .env into proper types', () => {
    const env = validateEnv({
      DATABASE_URL: VALID_URL,
      PORT: '4000',
      SWAGGER_ENABLED: 'false',
      CORS_ORIGINS: 'http://a.test, http://b.test ,',
    });

    expect(env.PORT).toBe(4000);
    expect(env.SWAGGER_ENABLED).toBe(false);
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('rejects a missing DATABASE_URL with a readable message', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL is required/);
  });

  it('rejects a non-PostgreSQL DATABASE_URL', () => {
    expect(() => validateEnv({ DATABASE_URL: 'mysql://u:p@h/db' })).toThrow(
      /must start with postgresql/,
    );
  });

  it('rejects an invalid PORT', () => {
    expect(() => validateEnv({ DATABASE_URL: VALID_URL, PORT: 'abc' })).toThrow(
      /PORT/,
    );
  });

  it('never includes secret values in the error message', () => {
    try {
      validateEnv({ DATABASE_URL: 'mysql://user:TOP-SECRET@host/db' });
      expect.unreachable('validateEnv should have thrown');
    } catch (error) {
      expect((error as Error).message).not.toContain('TOP-SECRET');
    }
  });
});
