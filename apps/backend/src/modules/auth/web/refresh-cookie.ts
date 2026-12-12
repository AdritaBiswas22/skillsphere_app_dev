import type { CookieOptions, Response } from 'express';
import { API_PREFIX } from '../../../app.setup.js';

/**
 * The admin dashboard's refresh-token cookie (decision N1).
 *
 * - `__Secure-` prefix: browsers only accept it with `Secure` from a secure
 *   origin (HTTPS, or http://localhost during development).
 * - `HttpOnly`: page scripts can't read it, so injected script can't steal it.
 * - `SameSite=Strict`: never sent with requests started by another site.
 * - `Path=/api/v1/auth/web`: sent only to the three admin web sign-in routes,
 *   not to the rest of the API.
 * - No `Domain`: only the API's own host receives it.
 */
export const ADMIN_REFRESH_COOKIE = '__Secure-skillsphere_admin_refresh';
export const ADMIN_REFRESH_COOKIE_PATH = `/${API_PREFIX}/auth/web`;

const COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: ADMIN_REFRESH_COOKIE_PATH,
};

/** What our refresh tokens look like (generateSecureToken: base64url). */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * Every value of our cookie in a `Cookie` header. More than one means another
 * cookie with the same name was planted (for example from a subdomain); the
 * caller refuses that instead of guessing which one is real.
 */
export function readRefreshCookies(header: string | undefined): string[] {
  if (!header) return [];
  const values: string[] = [];
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== ADMIN_REFRESH_COOKIE) continue;
    values.push(part.slice(separator + 1).trim());
  }
  return values;
}

/** True if the value could be one of our refresh tokens (no lookup for junk). */
export const looksLikeRefreshToken = (value: string): boolean =>
  TOKEN_SHAPE.test(value);

/** Sets the cookie so the browser keeps it exactly until the session's refresh token expires. */
export function setRefreshCookie(
  res: Response,
  token: string,
  expiresAt: Date,
  now = Date.now(),
): void {
  res.cookie(ADMIN_REFRESH_COOKIE, token, {
    ...COOKIE_OPTIONS,
    maxAge: Math.max(0, expiresAt.getTime() - now),
  });
}

/** Tells the browser to delete the cookie (same name, path and attributes). */
export function clearRefreshCookie(res: Response): void {
  res.clearCookie(ADMIN_REFRESH_COOKIE, COOKIE_OPTIONS);
}
