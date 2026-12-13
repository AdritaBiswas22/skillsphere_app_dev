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
  /** Network address it listens on, e.g. 127.0.0.1 for this computer only. Empty = all. */
  LISTEN_HOST: z.string().optional(),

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

  /**
   * How many proxies stand between the internet and this server. 0 = none:
   * clients connect directly (local development) and forwarded headers are
   * ignored. Behind a hosting provider this must be the exact number: too low
   * makes all clients share one rate limit, too high lets a client fake its
   * address with `X-Forwarded-For`.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),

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

  // ── Notifications ───────────────────────────────────────────────────────────

  /** Redis for background jobs (push notifications, session reminders). Empty = jobs are off. */
  REDIS_URL: z
    .string()
    .refine(
      (v) => v === '' || /^rediss?:\/\//.test(v),
      'REDIS_URL must start with redis:// or rediss://',
    )
    .optional(),
  /**
   * After the Phase 12 launch: at startup and every minute, send dispute
   * notifications that were lost (e.g. a crash right after a decision). On by
   * default; the API tests switch it off except where they test it.
   */
  NOTIFICATION_CATCH_UP: z.stringbool().default(true),
  /** Path of the Firebase service-account key (secret file). Empty = push notifications are off. */
  FIREBASE_SERVICE_ACCOUNT_FILE: z.string().optional(),

  // ── Profile pictures ────────────────────────────────────────────────────────

  /**
   * Cloudinary account for profile pictures, for servers without a lasting
   * disk. All three, or none: empty = files in apps/backend/uploads.
   */
  CLOUDINARY_CLOUD_NAME: z
    .string()
    .regex(/^[\w-]{0,64}$/, 'CLOUDINARY_CLOUD_NAME is only the cloud name')
    .optional(),
  CLOUDINARY_API_KEY: z
    .string()
    .regex(/^\d*$/, 'CLOUDINARY_API_KEY has digits only')
    .optional(),
  /** Secret that signs uploads and deletions. Never leaves the backend. */
  CLOUDINARY_API_SECRET: z.string().optional(),

  // ── Video classes ───────────────────────────────────────────────────────────

  /** LiveKit project for video classes. All three, or none: empty = video is off. */
  LIVEKIT_URL: z
    .string()
    .refine(
      (v) => v === '' || v.startsWith('wss://'),
      'LIVEKIT_URL must start with wss://',
    )
    .optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  /** Secret that signs the entry tokens. Never leaves the backend. */
  LIVEKIT_API_SECRET: z
    .string()
    .refine(
      (v) => v === '' || v.length >= 32,
      'LIVEKIT_API_SECRET is incomplete (it has at least 32 characters)',
    )
    .optional(),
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
  const groups = {
    LIVEKIT: ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET'],
    CLOUDINARY: [
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
    ],
  } as const;
  for (const [group, names] of Object.entries(groups)) {
    const missing = names.filter((name) => !env[name]);
    if (missing.length === names.length) continue;
    for (const name of missing) {
      ctx.addIssue({
        code: 'custom',
        path: [name],
        message: `is missing. Set all three ${group} values, or leave all three empty`,
      });
    }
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
