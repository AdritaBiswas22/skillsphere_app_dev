import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { API_PREFIX } from '../../app.setup.js';
import type { UserRole } from '../../generated/prisma/client.js';
import {
  AuthErrorCode,
  type AuthenticatedUser,
} from '../../modules/auth/auth.types.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { ROLES_KEY } from '../decorators/roles.decorator.js';

/** Every route under this path is for administrators, decorated or not. */
const ADMIN_PATH = `/${API_PREFIX}/admin`;

/**
 * Global guard, after JwtAuthGuard: checks @Roles(). JwtAuthGuard has already
 * rejected missing, expired and revoked tokens and inactive or unverified
 * accounts, and has set `request.user.role` from the database (not from the
 * token), so this compares against the caller's current role.
 *
 * Endpoints without @Roles() are not affected, except under /api/v1/admin:
 * there ADMIN is required even if a controller forgot the decorator.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // WebSocket handlers authenticate themselves (see ChatGateway).
    if (context.getType() !== 'http') return true;

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const targets = [context.getHandler(), context.getClass()];
    const declared = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      ROLES_KEY,
      targets,
    );
    const adminPath =
      request.path === ADMIN_PATH || request.path.startsWith(`${ADMIN_PATH}/`);
    const required: UserRole[] | undefined =
      declared ?? (adminPath ? ['ADMIN'] : undefined);
    if (!required) return true;

    // A role makes no sense on a public endpoint: refuse instead of guessing.
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      throw new InternalServerErrorException(
        'This endpoint is both public and limited to a role.',
      );
    }
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException({
        message: 'Authentication required.',
        code: AuthErrorCode.AUTH_REQUIRED,
      });
    }
    if (!required.includes(user.role)) {
      throw new ForbiddenException({
        message: 'You don’t have permission to do that.',
        code: AuthErrorCode.ROLE_NOT_ALLOWED,
      });
    }
    return true;
  }
}
