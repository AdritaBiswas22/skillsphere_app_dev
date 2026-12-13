import type { UserRole } from '../../generated/prisma/client.js';

/**
 * How long sessions last (decision N2, approved 2026-12-11).
 *
 * Students: unchanged - the configured access-token lifetime
 * (JWT_ACCESS_TTL_SECONDS) and a refresh token that slides with every refresh
 * (REFRESH_TOKEN_TTL_DAYS).
 *
 * Administrators, on every route (admin web sign-in and the phone app's
 * /auth/login and /auth/refresh alike):
 * - access tokens for at most 10 minutes;
 * - a fixed end 8 hours after the session started (its first refresh token),
 *   however often it is refreshed. Applying it to every route means a refresh
 *   token can't be taken to another route to escape the limit.
 */
export const ADMIN_ACCESS_TTL_SECONDS = 600;
export const ADMIN_SESSION_MAX_MS = 8 * 60 * 60 * 1000;

/** When an administrator's session ends, whatever happens in between. */
export const adminSessionEnd = (startedAt: Date): Date =>
  new Date(startedAt.getTime() + ADMIN_SESSION_MAX_MS);

export interface SessionLifetimeInput {
  role: UserRole;
  now: Date;
  /** When the session (refresh-token family) began: its first token. */
  sessionStartedAt: Date;
  /** The configured access-token lifetime (JWT_ACCESS_TTL_SECONDS). */
  accessTtlSeconds: number;
  /** The configured refresh-token lifetime (REFRESH_TOKEN_TTL_DAYS), in ms. */
  refreshTtlMs: number;
}

export interface SessionLifetimes {
  accessTtlSeconds: number;
  refreshExpiresAt: Date;
}

/**
 * The lifetimes of the tokens issued now. For an administrator whose session
 * has already reached its end this is never called: the caller refuses first.
 */
export function sessionLifetimes(
  input: SessionLifetimeInput,
): SessionLifetimes {
  const sliding = new Date(input.now.getTime() + input.refreshTtlMs);
  if (input.role !== 'ADMIN') {
    return {
      accessTtlSeconds: input.accessTtlSeconds,
      refreshExpiresAt: sliding,
    };
  }
  const end = adminSessionEnd(input.sessionStartedAt);
  const refreshExpiresAt = end < sliding ? end : sliding;
  // Never stricter settings for students than for admins, and no access token
  // that outlives the session (at least 1 second, as JWT lifetimes need).
  const secondsLeft = Math.floor(
    (refreshExpiresAt.getTime() - input.now.getTime()) / 1000,
  );
  return {
    accessTtlSeconds: Math.max(
      1,
      Math.min(ADMIN_ACCESS_TTL_SECONDS, input.accessTtlSeconds, secondsLeft),
    ),
    refreshExpiresAt,
  };
}
