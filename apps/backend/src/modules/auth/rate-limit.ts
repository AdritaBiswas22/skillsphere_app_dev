import { type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { ThrottlerOptions } from '@nestjs/throttler';
import type { Env } from '../../config/env.validation.js';

/** Strict per-IP limit, applied per endpoint (e.g. 10 login requests a minute from one IP). */
export const AUTH_THROTTLER = 'auth';
/** Per-email limit (e.g. 5 login attempts per 15 minutes for one account), stops password guessing and email bombing. */
export const ACCOUNT_THROTTLER = 'account';

type RateLimitName = typeof AUTH_THROTTLER | typeof ACCOUNT_THROTTLER;
const RATE_LIMITS_KEY = 'skillsphere:rate-limits';

/** Turns on the strict rate limits for one endpoint, e.g. @RateLimit('auth', 'account'). */
export const RateLimit = (...names: RateLimitName[]) =>
  SetMetadata(RATE_LIMITS_KEY, names);

function isEnabled(context: ExecutionContext, name: RateLimitName): boolean {
  const names = Reflect.getMetadata(RATE_LIMITS_KEY, context.getHandler()) as
    RateLimitName[] | undefined;
  return names?.includes(name) ?? false;
}

/**
 * Identifies "the account" for the per-email limit: the normalised email in the
 * request body (falling back to the IP address). Unknown emails are limited
 * exactly like real ones, so a 429 never reveals whether an account exists.
 */
function accountTracker(req: Record<string, any>): string {
  const email: unknown = req.body?.email;
  return typeof email === 'string' && email.trim()
    ? `email:${email.trim().toLowerCase()}`
    : `ip:${String(req.ip)}`;
}

/** All rate limiters of the API. The strict ones only run on endpoints marked with @RateLimit. */
export function buildThrottlers(
  get: <K extends keyof Env>(key: K) => Env[K],
): ThrottlerOptions[] {
  return [
    {
      name: 'default',
      ttl: get('THROTTLE_TTL_MS'),
      limit: get('THROTTLE_LIMIT'),
    },
    {
      name: AUTH_THROTTLER,
      ttl: get('AUTH_THROTTLE_TTL_MS'),
      limit: get('AUTH_THROTTLE_LIMIT'),
      skipIf: (context) => !isEnabled(context, AUTH_THROTTLER),
    },
    {
      name: ACCOUNT_THROTTLER,
      ttl: get('ACCOUNT_THROTTLE_TTL_MS'),
      limit: get('ACCOUNT_THROTTLE_LIMIT'),
      skipIf: (context) => !isEnabled(context, ACCOUNT_THROTTLER),
      getTracker: accountTracker,
    },
  ];
}
