import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedUser } from '../../modules/auth/auth.types.js';

/**
 * Injects the logged-in user into a controller method:
 *   me(@CurrentUser() user: AuthenticatedUser) { ... }
 * Only works on endpoints protected by the JWT guard (i.e. not @Public()).
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser =>
    context.switchToHttp().getRequest<{ user: AuthenticatedUser }>().user,
);
