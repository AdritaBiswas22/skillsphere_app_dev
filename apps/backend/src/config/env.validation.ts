import { z } from 'zod';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1'];

/**
 * Every environment variable the backend understands, with its rules and
 * default value. If a value is missing or invalid the app refuses to start
 * and prints a readable list of problems (see `validateEnv`).
 */
const baseEnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),

  /** Port the HTTP server listens on. */
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  /** PostgreSQL connection string. Secret - lives only in .env. */
  DATABASE_URL: z
    .string({ error: 'DATABASE_URL is required (see .env.example)' })
    .min(1, 'DATABASE_URL is required (see .env.example)')
    .refine(
      (v) => v.startsWith('postgresql://') || v.startsWith('postgres://'),
      'DATABASE_URL must start with postgresql://',
    ),

  /** Comma-separated list of browser origins allowed to call the API (admin dashboard). */
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3001')
    .transform((v) =>
      v
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),

  /** Serve interactive API docs at /api/docs. */
  SWAGGER_ENABLED: z.stringbool().default(true),

  /** Rate limiting: at most THROTTLE_LIMIT requests per THROTTLE_TTL_MS per client. */
  THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),

  /** How long the health check waits for the database before reporting it down. */
  HEALTH_DB_TIMEOUT_MS: z.coerce.number().int().positive().default(3_000),

  // ── Authentication ──────────────────────────────────────────────────────────

  /** Secret that signs access tokens (JWT, HS256). Secret - at least 32 random characters. */
  JWT_ACCESS_SECRET: z
    .string({ error: 'JWT_ACCESS_SECRET is required (see .env.example)' })
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  /** Access-token lifetime in seconds (default 15 minutes). */
  JWT_ACCESS_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(86_400)
    .default(900),
  JWT_ISSUER: z.string().min(1).default('skillsphere-api'),
  JWT_AUDIENCE: z.string().min(1).default('skillsphere-app'),
  /** Refresh-token lifetime in days. Each refresh issues a new token with a fresh lifetime. */
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  /** How long an email-verification link works. */
  EMAIL_VERIFICATION_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(168)
    .default(24),
  /** How long a password-reset link works. */
  PASSWORD_RESET_TTL_MINUTES: z.coerce
    .number()
    .int()
    .min(5)
    .max(1_440)
    .default(30),
  /** Minimum gap between two verification/reset emails to the same account. */
  AUTH_EMAIL_COOLDOWN_SECONDS: z.coerce.number().int().min(0).default(60),

  /** Per-IP limit on each auth endpoint: AUTH_THROTTLE_LIMIT requests per AUTH_THROTTLE_TTL_MS. */
  AUTH_THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  AUTH_THROTTLE_LIMIT: z.coerce.number().int().positive().default(10),
  /** Per-email limit on login/register/resend/forgot: ACCOUNT_THROTTLE_LIMIT per ACCOUNT_THROTTLE_TTL_MS. */
  ACCOUNT_THROTTLE_TTL_MS: z.coerce.number().int().positive().default(900_000),
  ACCOUNT_THROTTLE_LIMIT: z.coerce.number().int().positive().default(5),

  // ── Email ───────────────────────────────────────────────────────────────────

  /** "smtp" sends through SMTP_HOST (Mailpit in development); "memory" only keeps emails in memory (tests). */
  MAIL_TRANSPORT: z.enum(['smtp', 'memory']).default('smtp'),
  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_SECURE: z.stringbool().default(false),
  SMTP_USER: z.string().optional(),
  /** Secret (production only). */
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z
    .string()
    .min(3)
    .default('SkillSphere <no-reply@skillsphere.example>'),
  /** Start of the links in emails, e.g. {base}/verify-email?token=... (the mobile app opens these in Phase 5). */
  EMAIL_LINK_BASE_URL: z.url().default('https://app.skillsphere.example'),
});

/** Rules that involve more than one variable. */
export const envSchema = baseEnvSchema.superRefine((env, ctx) => {
  const isProduction = env.NODE_ENV === 'production';
  if (
    !isProduction &&
    env.MAIL_TRANSPORT === 'smtp' &&
    !LOCAL_HOSTS.includes(env.SMTP_HOST)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['SMTP_HOST'],
      message:
        'outside production SMTP_HOST must be localhost (Mailpit), so no real emails are sent during development',
    });
  }
  if (isProduction && env.MAIL_TRANSPORT === 'memory') {
    ctx.addIssue({
      code: 'custom',
      path: ['MAIL_TRANSPORT'],
      message:
        'MAIL_TRANSPORT=memory cannot be used in production (emails would never be delivered)',
    });
  }
});

/** The fully validated, typed configuration. */
export type Env = z.infer<typeof envSchema>;

/**
 * Used by ConfigModule.forRoot({ validate }). Receives the raw variables
 * (from .env and the real environment) and returns the validated values.
 * Error messages never include the variable values, so secrets are not leaked.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues
      .map(
        (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
      )
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}
