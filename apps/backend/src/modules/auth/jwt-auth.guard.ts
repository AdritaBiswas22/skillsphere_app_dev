import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator.js';
import { AccessTokenService } from './access-token.service.js';
import { AuthErrorCode, type AuthenticatedUser } from './auth.types.js';
import { SessionService } from './session.service.js';

/**
 * Global guard: every endpoint needs a valid access token unless marked @Public().
 *  1. Read "Authorization: Bearer <token>".
 *  2. Verify the JWT signature, issuer, audience and expiry.
 *  3. Check the session is still active and the account active + verified, so
 *     logout, logout-all, password reset and suspension take effect at once.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly accessTokens: AccessTokenService,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException({
        message:
          'Authentication required. Send "Authorization: Bearer <access token>".',
        code: AuthErrorCode.AUTH_REQUIRED,
      });
    }

    const payload = await this.accessTokens.verify(token);
    const user = await this.sessions.findActiveSessionUser(
      payload.sub,
      payload.sid,
    );
    if (!user) {
      throw new UnauthorizedException({
        message: 'This session has ended. Please log in again.',
        code: AuthErrorCode.SESSION_REVOKED,
      });
    }

    request.user = { id: user.id, role: user.role, sessionId: payload.sid };
    return true;
  }
}
