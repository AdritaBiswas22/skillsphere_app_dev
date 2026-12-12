import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '../../generated/prisma/client.js';

export const ROLES_KEY = 'skillsphere:roles';

/**
 * Only callers with one of these roles may use the endpoint (or every endpoint
 * of the controller). RolesGuard checks it after the normal authentication, so
 * the caller must also be signed in, active and verified. The role is read
 * from the database on every request, so a changed role counts at once.
 *
 * Admin controllers use @AdminController(), which applies @Roles('ADMIN').
 */
export const Roles = (...roles: [UserRole, ...UserRole[]]) =>
  SetMetadata(ROLES_KEY, roles);
