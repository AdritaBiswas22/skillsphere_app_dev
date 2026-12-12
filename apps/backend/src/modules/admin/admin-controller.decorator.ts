import { applyDecorators, Controller } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { Roles } from '../../common/decorators/roles.decorator.js';

/**
 * Use this instead of @Controller() for every admin controller:
 *
 *   @AdminController('disputes')   // -> /api/v1/admin/disputes, ADMIN only
 *
 * It puts the controller under /admin and requires the ADMIN role for all of
 * its endpoints. Don't override the role on a single endpoint, and never mark
 * an admin endpoint @Public(): RolesGuard refuses that combination.
 */
export const AdminController = (path = '') =>
  applyDecorators(
    Controller(path ? `admin/${path}` : 'admin'),
    Roles('ADMIN'),
    ApiTags('Admin'),
    ApiBearerAuth(),
    ApiUnauthorizedResponse({
      type: ErrorResponseDto,
      description: 'Missing, invalid or expired access token',
    }),
    ApiForbiddenResponse({
      type: ErrorResponseDto,
      description: 'ROLE_NOT_ALLOWED: the account is not an administrator',
    }),
  );
