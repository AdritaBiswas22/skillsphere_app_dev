import { validateEnv } from './env.validation.js';

const REQUIRED = {
  DATABASE_URL: 'postgresql://user:s3cret-pass@localhost:5432/db?schema=public',
  JWT_ACCESS_SECRET: 'test-only-secret-that-is-long-enough-123456',
};

describe('validateEnv', () => {
  it('accepts a minimal config and applies defaults', () => {
    const env = validateEnv({ ...REQUIRED });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3001']);
    expect(env.SWAGGER_ENABLED).toBe(true);
    expect(env.THROTTLE_LIMIT).toBe(100);
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.REFRESH_TOKEN_TTL_DAYS).toBe(30);
    expect(env.MAIL_TRANSPORT).toBe('smtp');
    expect(env.SMTP_HOST).toBe('localhost');
    expect(env.SMTP_PORT).toBe(1025);
  });

  it('converts string values from .env into proper types', () => {
    const env = validateEnv({
      ...REQUIRED,
      PORT: '4000',
      SWAGGER_ENABLED: 'false',
      CORS_ORIGINS: 'http://a.test, http://b.test ,',
      SMTP_SECURE: 'true',
    });

    expect(env.PORT).toBe(4000);
    expect(env.SWAGGER_ENABLED).toBe(false);
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
    expect(env.SMTP_SECURE).toBe(true);
  });

  it('rejects a missing DATABASE_URL with a readable message', () => {
    expect(() =>
      validateEnv({ JWT_ACCESS_SECRET: REQUIRED.JWT_ACCESS_SECRET }),
    ).toThrow(/DATABASE_URL is required/);
  });

  it('rejects a non-PostgreSQL DATABASE_URL', () => {
    expect(() =>
      validateEnv({ ...REQUIRED, DATABASE_URL: 'mysql://u:p@h/db' }),
    ).toThrow(/must start with postgresql/);
  });

  it('rejects an invalid PORT', () => {
    expect(() => validateEnv({ ...REQUIRED, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('trusts no proxy unless an exact, small number is given', () => {
    expect(validateEnv({ ...REQUIRED }).TRUST_PROXY_HOPS).toBe(0);
    expect(
      validateEnv({ ...REQUIRED, TRUST_PROXY_HOPS: '2' }).TRUST_PROXY_HOPS,
    ).toBe(2);
    for (const value of ['true', '-1', '1.5', '6', 'loopback', '*']) {
      expect(() =>
        validateEnv({ ...REQUIRED, TRUST_PROXY_HOPS: value }),
      ).toThrow(/TRUST_PROXY_HOPS/);
    }
  });

  it('requires a JWT secret of at least 32 characters', () => {
    expect(() => validateEnv({ DATABASE_URL: REQUIRED.DATABASE_URL })).toThrow(
      /JWT_ACCESS_SECRET is required/,
    );
    expect(() =>
      validateEnv({ ...REQUIRED, JWT_ACCESS_SECRET: 'too-short' }),
    ).toThrow(/at least 32 characters/);
  });

  it('refuses a non-local SMTP server outside production (no real emails in development)', () => {
    expect(() =>
      validateEnv({ ...REQUIRED, SMTP_HOST: 'smtp.example.com' }),
    ).toThrow(/SMTP_HOST must be localhost/);
    expect(
      validateEnv({
        ...REQUIRED,
        SMTP_HOST: 'smtp.example.com',
        MAIL_TRANSPORT: 'memory',
      }).MAIL_TRANSPORT,
    ).toBe('memory');
  });

  it('allows a real SMTP server in production but not the memory transport', () => {
    expect(
      validateEnv({
        ...REQUIRED,
        NODE_ENV: 'production',
        SMTP_HOST: 'smtp.example.com',
      }).SMTP_HOST,
    ).toBe('smtp.example.com');
    expect(() =>
      validateEnv({
        ...REQUIRED,
        NODE_ENV: 'production',
        MAIL_TRANSPORT: 'memory',
      }),
    ).toThrow(/cannot be used in production/);
  });

  it('needs all Cloudinary values or none, and never repeats them', () => {
    const CLOUDINARY = {
      CLOUDINARY_CLOUD_NAME: 'test-cloud',
      CLOUDINARY_API_KEY: '123456789012345',
      CLOUDINARY_API_SECRET: 'test-only-cloudinary-secret',
    };
    expect(validateEnv({ ...REQUIRED, ...CLOUDINARY })).toMatchObject(
      CLOUDINARY,
    );
    for (const name of Object.keys(CLOUDINARY)) {
      expect(() =>
        validateEnv({ ...REQUIRED, ...CLOUDINARY, [name]: '' }),
      ).toThrow(
        `${name}: is missing. Set all three CLOUDINARY values, or leave all three empty`,
      );
    }
    // The wrong value in the wrong place, e.g. the whole CLOUDINARY_URL.
    for (const name of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY']) {
      const wrong = { [name]: 'cloudinary://1:leaked@x' };
      expect(() =>
        validateEnv({ ...REQUIRED, ...CLOUDINARY, ...wrong }),
      ).toThrow(/^(?!.*leaked)[^]*CLOUDINARY_/);
    }
  });

  it('needs all LiveKit values or none', () => {
    const LIVEKIT = {
      LIVEKIT_URL: 'wss://project.livekit.example',
      LIVEKIT_API_KEY: 'test-key',
      LIVEKIT_API_SECRET: 'test-only-livekit-secret-123456789',
    };
    expect(validateEnv({ ...REQUIRED, ...LIVEKIT })).toMatchObject(LIVEKIT);
    const off = {
      LIVEKIT_URL: '',
      LIVEKIT_API_KEY: '',
      LIVEKIT_API_SECRET: '',
    };
    expect(validateEnv({ ...REQUIRED, ...off })).toMatchObject(off);

    for (const name of Object.keys(LIVEKIT)) {
      expect(() =>
        validateEnv({ ...REQUIRED, ...LIVEKIT, [name]: '' }),
      ).toThrow(`${name}: is missing`);
    }
    expect(() =>
      validateEnv({ ...REQUIRED, ...LIVEKIT, LIVEKIT_URL: 'http://x.example' }),
    ).toThrow(/must start with wss/);
    expect(() =>
      validateEnv({ ...REQUIRED, ...LIVEKIT, LIVEKIT_API_SECRET: 'cut-off' }),
    ).toThrow(/^(?!.*cut-off)[^]*LIVEKIT_API_SECRET is incomplete/);
  });

  it('never includes secret values in the error message', () => {
    try {
      validateEnv({
        DATABASE_URL: 'mysql://user:TOP-SECRET@host/db',
        JWT_ACCESS_SECRET: 'SHORT-SECRET',
      });
      expect.unreachable('validateEnv should have thrown');
    } catch (error) {
      expect((error as Error).message).not.toContain('TOP-SECRET');
      expect((error as Error).message).not.toContain('SHORT-SECRET');
    }
  });
});
