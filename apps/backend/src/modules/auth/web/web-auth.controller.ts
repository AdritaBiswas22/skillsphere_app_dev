import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { Public } from '../../../common/decorators/public.decorator.js';
import { ErrorResponseDto } from '../../../common/dto/error-response.dto.js';
import { clientInfo } from '../auth.controller.js';
import { AuthService } from '../auth.service.js';
import { AuthErrorCode } from '../auth.types.js';
import { LoginDto } from '../dto/auth-requests.dto.js';
import type { IssuedTokens } from '../session.service.js';
import { ACCOUNT_THROTTLER, AUTH_THROTTLER, RateLimit } from '../rate-limit.js';
import {
  clearRefreshCookie,
  looksLikeRefreshToken,
  readRefreshCookies,
  setRefreshCookie,
} from './refresh-cookie.js';
import { WebLoginResponseDto, WebSessionDto } from './web-auth.dto.js';
import { WebRequestGuard } from './web-request.guard.js';

/**
 * Every answer of the admin web sign-in routes, refusals included, must never
 * be stored by a browser or proxy cache. Applied as middleware (AuthModule), so
 * it also covers answers from the rate limiter and the guards.
 */
export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}

function session(tokens: IssuedTokens) {
  return {
    tokenType: tokens.tokenType,
    accessToken: tokens.accessToken,
    accessTokenExpiresIn: tokens.accessTokenExpiresIn,
    sessionExpiresAt: tokens.refreshTokenExpiresAt,
  } satisfies WebSessionDto;
}

const signInAgain = () =>
  new UnauthorizedException({
    message: 'Please sign in again.',
    code: AuthErrorCode.INVALID_REFRESH_TOKEN,
  });

/**
 * Sign-in for the admin dashboard in a browser (decision N, corrections N1-N2).
 *
 * The refresh token lives only in an HttpOnly cookie limited to these routes;
 * the access token is returned in the body and kept in the page's memory. Only
 * administrators get a session. The phone app keeps using /auth/login,
 * /auth/refresh and /auth/logout, unchanged.
 */
@ApiTags('Auth')
@ApiHeader({
  name: 'X-SkillSphere-Web',
  required: true,
  description:
    'Must be 1. The Origin header must also be an allowed dashboard address (CORS_ORIGINS).',
})
@ApiForbiddenResponse({
  type: ErrorResponseDto,
  description:
    'ORIGIN_NOT_ALLOWED or WEB_HEADER_REQUIRED (not sent by the admin dashboard)',
})
@ApiTooManyRequestsResponse({
  type: ErrorResponseDto,
  description: 'Rate limit reached (code RATE_LIMITED)',
})
@UseGuards(WebRequestGuard)
@Controller('auth/web')
export class WebAuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @RateLimit(AUTH_THROTTLER, ACCOUNT_THROTTLER)
  @ApiOperation({
    summary: 'Admin dashboard: sign in (administrators only)',
    description:
      'Same checks as /auth/login, then only administrators get a session. Sets the refresh cookie; the body holds the access token (10 minutes) and when the session ends (8 hours).',
  })
  @ApiOkResponse({ type: WebLoginResponseDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'INVALID_CREDENTIALS',
  })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WebLoginResponseDto> {
    const signedIn = await this.auth.webLogin(dto, clientInfo(req));
    setRefreshCookie(
      res,
      signedIn.refreshToken,
      signedIn.refreshTokenExpiresAt,
    );
    return { ...session(signedIn), user: signedIn.user };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @RateLimit(AUTH_THROTTLER)
  @ApiOperation({
    summary: 'Admin dashboard: new access token from the refresh cookie',
    description:
      'Rotates the cookie. A cookie used twice ends the whole session (REFRESH_TOKEN_REUSED), so the dashboard refreshes one tab at a time. Refused, and the cookie cleared, after the 8-hour end, for a suspended or unverified account, and (ROLE_NOT_ALLOWED, session ended) when the account is no longer an administrator.',
  })
  @ApiOkResponse({ type: WebSessionDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'INVALID_REFRESH_TOKEN or REFRESH_TOKEN_REUSED',
  })
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WebSessionDto> {
    try {
      const cookies = readRefreshCookies(req.headers.cookie);
      if (cookies.length !== 1 || !looksLikeRefreshToken(cookies[0])) {
        throw signInAgain();
      }
      const tokens = await this.auth.webRefresh(cookies[0], clientInfo(req));
      setRefreshCookie(res, tokens.refreshToken, tokens.refreshTokenExpiresAt);
      return session(tokens);
    } catch (error) {
      clearRefreshCookie(res);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit(AUTH_THROTTLER)
  @ApiOperation({
    summary: 'Admin dashboard: sign out',
    description:
      'Ends the session of the refresh cookie on the server and clears the cookie. Its access tokens stop working at once. Also answers 204 without a cookie.',
  })
  @ApiNoContentResponse({ description: 'Signed out' })
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    // With a planted duplicate, end every session presented: harmless for
    // the planted one, and the real one surely ends.
    for (const raw of readRefreshCookies(req.headers.cookie)) {
      if (looksLikeRefreshToken(raw)) await this.auth.logout(raw);
    }
    clearRefreshCookie(res);
  }
}
