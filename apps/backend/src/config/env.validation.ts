import { z } from 'zod';

/**
 * Every environment variable the backend understands, with its rules and
 * default value. If a value is missing or invalid the app refuses to start
 * and prints a readable list of problems (see `validateEnv`).
 */
export const envSchema = z.object({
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
