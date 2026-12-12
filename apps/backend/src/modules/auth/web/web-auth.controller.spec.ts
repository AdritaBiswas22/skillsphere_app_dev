import { UnauthorizedException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import type { Request, Response } from 'express';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator.js';
import { generateSecureToken } from '../../../common/security/tokens.js';
import type { AuthService } from '../auth.service.js';
import { ADMIN_REFRESH_COOKIE } from './refresh-cookie.js';
import { noStore, WebAuthController } from './web-auth.controller.js';
import { WebRequestGuard } from './web-request.guard.js';

const RATE_LIMITS_KEY = 'skillsphere:rate-limits';

function fakeResponse() {
  return {
    cookie: vi.fn(),
    clearCookie: vi.fn(),
    setHeader: vi.fn(),
  };
}

function fakeRequest(cookie?: string): Request {
  return {
    headers: cookie === undefined ? {} : { cookie },
    get: () => undefined,
    ip: '127.0.0.1',
  } as unknown as Request;
}

const tokens = (refreshToken = generateSecureToken()) => ({
  tokenType: 'Bearer' as const,
  accessToken: 'access',
  accessTokenExpiresIn: 600,
  refreshToken,
  refreshTokenExpiresAt: new Date(Date.now() + 3_600_000),
});

describe('WebAuthController', () => {
  const handlers = ['login', 'refresh', 'logout'] as const;

  it('puts the Origin/header guard on every route', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, WebAuthController)).toEqual([
      WebRequestGuard,
    ]);
  });

  it.each(handlers)(
    '%s is public (the cookie or password is the credential)',
    (name) => {
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, WebAuthController.prototype[name]),
      ).toBe(true);
    },
  );

  it('rate-limits every route, login also per email', () => {
    const limits = (name: (typeof handlers)[number]) =>
      Reflect.getMetadata(RATE_LIMITS_KEY, WebAuthController.prototype[name]);
    expect(limits('login')).toEqual(['auth', 'account']);
    expect(limits('refresh')).toEqual(['auth']);
    expect(limits('logout')).toEqual(['auth']);
  });

  it('marks answers as not cacheable', () => {
    const res = fakeResponse();
    const next = vi.fn();
    noStore({} as Request, res as unknown as Response, next);
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(next).toHaveBeenCalled();
  });

  describe('login', () => {
    it('returns the access token and session end, and the refresh token only as a cookie', async () => {
      const issued = { ...tokens(), user: { id: 'u1' } };
      const auth = { webLogin: vi.fn().mockResolvedValue(issued) };
      const res = fakeResponse();
      const body = await new WebAuthController(
        auth as unknown as AuthService,
      ).login(
        { email: 'a@b.example', password: 'x' },
        fakeRequest(),
        res as unknown as Response,
      );
      expect(body).toEqual({
        tokenType: 'Bearer',
        accessToken: 'access',
        accessTokenExpiresIn: 600,
        sessionExpiresAt: issued.refreshTokenExpiresAt,
        user: { id: 'u1' },
      });
      expect(JSON.stringify(body)).not.toContain(issued.refreshToken);
      expect(res.cookie).toHaveBeenCalledWith(
        ADMIN_REFRESH_COOKIE,
        issued.refreshToken,
        expect.objectContaining({ httpOnly: true }),
      );
    });
  });

  describe('refresh', () => {
    const setup = () => {
      const auth = { webRefresh: vi.fn().mockResolvedValue(tokens()) };
      const controller = new WebAuthController(auth as unknown as AuthService);
      const res = fakeResponse();
      return { auth, controller, res };
    };

    it('rotates the one cookie it receives', async () => {
      const { auth, controller, res } = setup();
      const raw = generateSecureToken();
      const body = await controller.refresh(
        fakeRequest(`theme=dark; ${ADMIN_REFRESH_COOKIE}=${raw}`),
        res as unknown as Response,
      );
      expect(auth.webRefresh).toHaveBeenCalledWith(raw, expect.any(Object));
      expect(body).not.toHaveProperty('refreshToken');
      expect(res.cookie).toHaveBeenCalledTimes(1);
      expect(res.clearCookie).not.toHaveBeenCalled();
    });

    it.each([
      ['no cookie', undefined],
      ['a malformed cookie', `${ADMIN_REFRESH_COOKIE}=not a token`],
      [
        'two cookies with our name',
        `${ADMIN_REFRESH_COOKIE}=${generateSecureToken()}; ${ADMIN_REFRESH_COOKIE}=${generateSecureToken()}`,
      ],
    ])(
      'refuses %s without touching any session, and clears the cookie',
      async (_, cookie) => {
        const { auth, controller, res } = setup();
        await expect(
          controller.refresh(fakeRequest(cookie), res as unknown as Response),
        ).rejects.toMatchObject({
          response: { code: 'INVALID_REFRESH_TOKEN' },
        });
        expect(auth.webRefresh).not.toHaveBeenCalled();
        expect(res.clearCookie).toHaveBeenCalledTimes(1);
        expect(res.cookie).not.toHaveBeenCalled();
      },
    );

    it('clears the cookie when the session refuses the refresh', async () => {
      const { auth, controller, res } = setup();
      auth.webRefresh.mockRejectedValue(
        new UnauthorizedException({ code: 'REFRESH_TOKEN_REUSED' }),
      );
      await expect(
        controller.refresh(
          fakeRequest(`${ADMIN_REFRESH_COOKIE}=${generateSecureToken()}`),
          res as unknown as Response,
        ),
      ).rejects.toMatchObject({ response: { code: 'REFRESH_TOKEN_REUSED' } });
      expect(res.clearCookie).toHaveBeenCalledTimes(1);
    });
  });

  describe('logout', () => {
    it('ends every session presented and clears the cookie', async () => {
      const auth = { logout: vi.fn().mockResolvedValue(undefined) };
      const res = fakeResponse();
      const [one, two] = [generateSecureToken(), generateSecureToken()];
      await new WebAuthController(auth as unknown as AuthService).logout(
        fakeRequest(
          `${ADMIN_REFRESH_COOKIE}=${one}; ${ADMIN_REFRESH_COOKIE}=${two}; ${ADMIN_REFRESH_COOKIE}=junk value`,
        ),
        res as unknown as Response,
      );
      expect(auth.logout.mock.calls).toEqual([[one], [two]]);
      expect(res.clearCookie).toHaveBeenCalledTimes(1);
    });

    it('also answers without a cookie', async () => {
      const auth = { logout: vi.fn() };
      const res = fakeResponse();
      await new WebAuthController(auth as unknown as AuthService).logout(
        fakeRequest(),
        res as unknown as Response,
      );
      expect(auth.logout).not.toHaveBeenCalled();
      expect(res.clearCookie).toHaveBeenCalledTimes(1);
    });
  });
});
