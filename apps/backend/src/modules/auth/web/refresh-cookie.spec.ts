import type { Response } from 'express';
import { generateSecureToken } from '../../../common/security/tokens.js';
import {
  ADMIN_REFRESH_COOKIE,
  ADMIN_REFRESH_COOKIE_PATH,
  clearRefreshCookie,
  looksLikeRefreshToken,
  readRefreshCookies,
  setRefreshCookie,
} from './refresh-cookie.js';

describe('admin refresh cookie (decision N1)', () => {
  it('has the approved name and path', () => {
    expect(ADMIN_REFRESH_COOKIE).toBe('__Secure-skillsphere_admin_refresh');
    expect(ADMIN_REFRESH_COOKIE_PATH).toBe('/api/v1/auth/web');
  });

  describe('readRefreshCookies', () => {
    it('finds nothing without a cookie header or without our cookie', () => {
      expect(readRefreshCookies(undefined)).toEqual([]);
      expect(readRefreshCookies('')).toEqual([]);
      expect(readRefreshCookies('theme=dark; lang=bn')).toEqual([]);
      // Names must match exactly.
      expect(
        readRefreshCookies(
          'skillsphere_admin_refresh=a; __Secure-skillsphere_admin_refresh_x=b',
        ),
      ).toEqual([]);
    });

    it('reads our cookie among others', () => {
      expect(
        readRefreshCookies(
          `theme=dark; ${ADMIN_REFRESH_COOKIE}=abc_DEF-123; x`,
        ),
      ).toEqual(['abc_DEF-123']);
    });

    it('returns every copy, so a planted duplicate can be refused', () => {
      expect(
        readRefreshCookies(
          `${ADMIN_REFRESH_COOKIE}=one;${ADMIN_REFRESH_COOKIE}=two`,
        ),
      ).toEqual(['one', 'two']);
    });
  });

  it('accepts only values shaped like our tokens', () => {
    expect(looksLikeRefreshToken(generateSecureToken())).toBe(true);
    expect(looksLikeRefreshToken('')).toBe(false);
    expect(looksLikeRefreshToken('short')).toBe(false);
    expect(looksLikeRefreshToken(`${generateSecureToken()}%20x`)).toBe(false);
    expect(looksLikeRefreshToken('a'.repeat(129))).toBe(false);
  });

  it('sets the cookie HttpOnly, Secure, SameSite=Strict, on the web path, without a domain, until the session expires', () => {
    const cookie = vi.fn();
    const now = Date.UTC(2026, 11, 11, 10);
    setRefreshCookie(
      { cookie } as unknown as Response,
      'token-value',
      new Date(now + 8 * 3_600_000),
      now,
    );
    expect(cookie).toHaveBeenCalledWith(ADMIN_REFRESH_COOKIE, 'token-value', {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/api/v1/auth/web',
      maxAge: 8 * 3_600_000,
    });
    expect(cookie.mock.calls[0][2]).not.toHaveProperty('domain');
  });

  it('never sets a negative lifetime', () => {
    const cookie = vi.fn();
    setRefreshCookie(
      { cookie } as unknown as Response,
      'token-value',
      new Date(1_000),
      5_000,
    );
    expect(cookie.mock.calls[0][2]).toMatchObject({ maxAge: 0 });
  });

  it('clears the cookie with the same attributes', () => {
    const clearCookie = vi.fn();
    clearRefreshCookie({ clearCookie } as unknown as Response);
    expect(clearCookie).toHaveBeenCalledWith(ADMIN_REFRESH_COOKIE, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/api/v1/auth/web',
    });
  });
});
